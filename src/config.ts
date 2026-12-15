// Settings, paths and the small helpers every step shares.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Keys live in .env at the repo root (git-ignored). See .env.example.
const envFile = join(ROOT, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;

/** Where the SQLite file and each video's folder go. */
export const DATA_DIR = env["VIDEO_ANALYZER_DATA"] ?? join(ROOT, "data");
export const WHISPER_MODEL = env["WHISPER_MODEL"] ?? join(ROOT, "models", "ggml-large-v3-turbo-q5_0.bin");
export const GEMINI_MODEL = env["GEMINI_MODEL"] ?? "gemini-3.8-flash";
/** Tried once when the main model is still busy after its retries. */
export const GEMINI_FALLBACK_MODEL = env["GEMINI_FALLBACK_MODEL"] ?? "gemini-3.6-flash";
/** The optional macOS helper that reads on-screen text and faces (see vision/). */
export const VISION_HELPER = env["VIDEO_ANALYZER_VISION"] ?? join(ROOT, "vision", "video-vision");
/** A Netscape cookies file for platforms that need a signed-in session (Instagram). */
export const COOKIES_FILE = env["YTDLP_COOKIES_FILE"] ?? null;
/** ffmpeg scene score (0 to 1) that counts as a cut. */
export const SCENE_THRESHOLD = Number(env["VIDEO_ANALYZER_SCENE_THRESHOLD"] ?? 0.3);

export function geminiKey(): string | null {
  return env["GEMINI_API_KEY"] || null;
}

export function ensureDir(path: string): string {
  mkdirSync(path, { recursive: true });
  return path;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * Runs a command and collects its output. Arguments are passed as a list, never through a
 * shell, so a URL or file name cannot inject a command. Throws on a non-zero exit unless
 * allowFail is set (ffmpeg's analysis filters report through stderr and exit oddly).
 */
export function run(cmd: string, args: string[], opts: { allowFail?: boolean } = {}): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      const result = { stdout, stderr, code: code ?? 1 };
      if (result.code !== 0 && !opts.allowFail) {
        const tail = stderr.trim().split("\n").slice(-5).join(" | ");
        reject(new Error(`${cmd} exited ${result.code}: ${tail}`));
      } else {
        resolvePromise(result);
      }
    });
  });
}

/** Logs to stderr, so the MCP server's stdout stays clean for the protocol. */
export function log(msg: string): void {
  process.stderr.write(`[video-analyzer] ${msg}\n`);
}
