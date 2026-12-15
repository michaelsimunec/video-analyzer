// The local dataset: one SQLite file (Node's built-in node:sqlite), a row per video, plus study labels.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { DATA_DIR, ensureDir } from "./config.ts";
import { RECORD_COLUMNS, type VideoRecord } from "./logic/record.ts";

const dbPath = () => join(ensureDir(DATA_DIR), "videos.db");

// One shared connection for writes and lookups; query() opens its own read-only one each time.
let db: DatabaseSync | null = null;

/** Opens the database on first use and creates the tables if they are missing. */
function open(): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(dbPath());
  const columns = Object.entries(RECORD_COLUMNS).map(([name, type]) => `${name} ${type}`).join(",\n  ");
  db.exec(`
    CREATE TABLE IF NOT EXISTS videos (
      ${columns}
    );
    -- A study is a label for a research batch, so one video can belong to several.
    CREATE TABLE IF NOT EXISTS study_videos (
      study TEXT NOT NULL,
      video_id TEXT NOT NULL,
      PRIMARY KEY (study, video_id)
    );
  `);
  return db;
}

/** Inserts a record, or replaces every field of the one with the same id. */
export function upsert(row: VideoRecord): void {
  const cols = Object.keys(RECORD_COLUMNS) as (keyof VideoRecord)[];
  const sql = `INSERT INTO videos (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})
    ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== "id").map((c) => `${c}=excluded.${c}`).join(",")}`;
  open().prepare(sql).run(...cols.map((c) => row[c] ?? null));
}

export function tag(study: string, videoId: string): void {
  open().prepare("INSERT OR IGNORE INTO study_videos (study, video_id) VALUES (?, ?)").run(study, videoId);
}

export function get(id: string): VideoRecord | undefined {
  return open().prepare("SELECT * FROM videos WHERE id = ?").get(id) as VideoRecord | undefined;
}

/**
 * Runs a query on a separate read-only connection, so an agent can explore the dataset freely
 * and cannot change it, whatever SQL it sends. The SELECT check only gives a clearer error.
 */
export function query(sql: string, limit = 200): Record<string, unknown>[] {
  if (!/^\s*(select|with)\b/i.test(sql)) throw new Error("Only SELECT or WITH queries are allowed");
  open(); // make sure the tables exist before reading
  const ro = new DatabaseSync(dbPath(), { readOnly: true });
  try {
    // Stop reading at the limit, so a broad query never loads the whole table.
    const rows: Record<string, unknown>[] = [];
    for (const row of ro.prepare(sql).iterate()) {
      if (rows.length >= limit) break;
      rows.push(row as Record<string, unknown>);
    }
    return rows;
  } finally {
    ro.close();
  }
}

/** Closes the connection (used by tests that switch data folders). */
export function close(): void {
  db?.close();
  db = null;
}

/** A short description of the tables, given to agents with the query tool. */
export const SCHEMA_NOTE = `Table videos, one row per video: ${Object.keys(RECORD_COLUMNS).join(", ")}.
upload_date is YYYYMMDD. measures and analysis are JSON text: use json_extract, e.g. json_extract(analysis,'$.hook.on_screen_text').
sheet is the path of a contact sheet image. Table study_videos: study, video_id (joins a research batch to its videos).`;
