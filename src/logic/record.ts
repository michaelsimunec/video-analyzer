// The flat record stored for each video: one row in SQLite, easy to query and group by.
// Pure functions, no I/O.
import type { Analysis } from "./analysis.ts";
import { aspectOf, type Probe, type SourceMeta } from "./metadata.ts";
import { durationBucket, SCHEMA_VERSION, type Measures } from "./measures.ts";
import { hookSpoken, type Segment } from "./transcript.ts";

/** Whether the model analysed the video: "private" means a local file that was kept local. */
export type Analysed = "yes" | "no" | "private" | "failed";

/** Every column of the videos table with its SQLite type. The order is the table's order. */
export const RECORD_COLUMNS = {
  id: "TEXT PRIMARY KEY",
  platform: "TEXT",
  url: "TEXT",
  creator: "TEXT",
  creator_handle: "TEXT",
  title: "TEXT",
  caption: "TEXT",
  upload_date: "TEXT",
  posted_at: "TEXT",
  duration_s: "REAL",
  duration_bucket: "TEXT",
  views: "INTEGER",
  likes: "INTEGER",
  comments: "INTEGER",
  shares: "INTEGER",
  followers: "INTEGER",
  width: "INTEGER",
  height: "INTEGER",
  aspect: "TEXT",
  cuts: "INTEGER",
  cuts_per_min: "REAL",
  overlays: "INTEGER",
  text_pops: "INTEGER",
  visual_changes_per_min: "REAL",
  longest_static_s: "REAL",
  first_change_s: "REAL",
  hook_spoken: "TEXT",
  transcript: "TEXT",
  words_per_min: "REAL",
  first_word_s: "REAL",
  dead_air_s: "REAL",
  loudness_lufs: "REAL",
  sound_name: "TEXT",
  sound_original: "INTEGER",
  face_share: "REAL",
  punch_ins: "INTEGER",
  text_words_per_s: "REAL",
  safe_zone_share: "REAL",
  layout: "TEXT",
  hook_type: "TEXT",
  cta_type: "TEXT",
  target_viewer: "TEXT",
  format: "TEXT",
  production_style: "TEXT",
  emotion: "TEXT",
  measures: "TEXT",
  analysis: "TEXT",
  model: "TEXT",
  analysed: "TEXT",
  error: "TEXT",
  schema_version: "INTEGER",
  sheet: "TEXT",
  dir: "TEXT",
  digested_at: "TEXT",
} as const;

export type VideoRecord = Record<keyof typeof RECORD_COLUMNS, string | number | null>;

export interface RecordParts {
  meta: SourceMeta;
  probe: Probe;
  /** Cuts from ffmpeg's scene detection, used when the visual measure is missing. */
  cuts: number[];
  segments: Segment[];
  measures: Measures | null;
  analysis: Analysis | null;
  model: string | null;
  analysed: Analysed;
  error: string | null;
  sheet: string | null;
  dir: string;
  digestedAt: string;
}

/** Flattens everything known about one video into its record. Nested data is kept as JSON text. */
export function buildRecord(p: RecordParts): VideoRecord {
  const durationS = p.meta.duration_s ?? p.probe.durationS;
  const minutes = durationS > 0 ? durationS / 60 : null;
  const transcript = p.segments.map((s) => s.text).join(" ");
  const words = transcript ? transcript.split(/\s+/).length : 0;
  const m = p.measures;
  const visual = m?.visual ?? null;
  const vision = m?.vision ?? null;
  // The visual measure catches more edits than scene detection, so it wins when present.
  const cuts = visual ? visual.cuts : p.cuts.length;

  return {
    ...p.meta,
    duration_s: durationS || null,
    duration_bucket: durationBucket(durationS),
    width: p.probe.width || null,
    height: p.probe.height || null,
    aspect: aspectOf(p.probe.width, p.probe.height),
    cuts,
    cuts_per_min: minutes ? Math.round((cuts / minutes) * 10) / 10 : null,
    overlays: visual?.overlays ?? null,
    text_pops: visual?.text_pops ?? null,
    visual_changes_per_min: visual?.per_min ?? null,
    longest_static_s: visual?.longest_static_s ?? null,
    first_change_s: visual?.first_change_s ?? null,
    hook_spoken: hookSpoken(p.segments),
    transcript,
    words_per_min: minutes && words ? Math.round(words / minutes) : null,
    first_word_s: m?.audio.first_word_s ?? null,
    dead_air_s: m?.audio.dead_air_s ?? null,
    loudness_lufs: m?.audio.loudness_lufs ?? null,
    sound_name: m?.sound.name ?? null,
    sound_original: m?.sound.original == null ? null : m.sound.original ? 1 : 0,
    face_share: vision?.faces.share ?? null,
    punch_ins: vision?.faces.punch_ins ?? null,
    text_words_per_s: vision?.text.words_per_s ?? null,
    safe_zone_share: vision?.text.safe_zone_share ?? null,
    layout: p.analysis?.layout?.primary ?? null,
    hook_type: p.analysis?.hook?.type ?? null,
    cta_type: p.analysis?.cta?.type ?? null,
    target_viewer: p.analysis?.target_viewer ?? null,
    format: p.analysis?.format ?? null,
    production_style: p.analysis?.production_style ?? null,
    emotion: p.analysis?.emotion?.primary ?? null,
    measures: m ? JSON.stringify(m) : null,
    analysis: p.analysis ? JSON.stringify(p.analysis) : null,
    model: p.model,
    analysed: p.analysed,
    error: p.error,
    schema_version: SCHEMA_VERSION,
    sheet: p.sheet,
    dir: p.dir,
    digested_at: p.digestedAt,
  };
}
