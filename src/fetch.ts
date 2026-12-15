// Getting the video: download a link with yt-dlp, or copy a local file, into the video's folder.
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, readdirSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { COOKIES_FILE, DATA_DIR, ensureDir, run } from "./config.ts";
import { chooseSample, isHttpUrl, isInstagram, listedVideos, metaFromInfo, type ListedVideo, type SourceMeta } from "./logic/metadata.ts";

export interface Source {
  meta: SourceMeta;
  /** yt-dlp's full info, kept for the sound name; null for local files. */
  info: Record<string, unknown> | null;
  dir: string;
  videoPath: string;
}

/** 720p is plenty to read frames and text, and keeps downloads small. */
const FORMAT = "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/b";

/** Instagram needs a signed-in session; cookies are only ever sent to Instagram links. */
function cookieArgs(url: string): string[] {
  return COOKIES_FILE && isInstagram(url) ? ["--cookies", COOKIES_FILE] : [];
}

export function fetchSource(input: string): Promise<Source> {
  return isHttpUrl(input) ? fetchUrl(input) : fetchLocal(input);
}

async function fetchUrl(url: string): Promise<Source> {
  // Read the metadata first; its id names the folder, so a video is downloaded only once.
  const { stdout } = await run("yt-dlp", ["-J", "--no-warnings", "--no-playlist", ...cookieArgs(url), url]);
  const info = JSON.parse(stdout) as Record<string, unknown>;
  const meta = metaFromInfo(info, url);
  const dir = ensureDir(join(DATA_DIR, "videos", meta.id));
  const videoPath = join(dir, "video.mp4");

  if (!existsSync(videoPath)) {
    await run("yt-dlp", [
      "--no-warnings", "--no-progress", "--no-playlist", ...cookieArgs(url),
      "-f", FORMAT, "--merge-output-format", "mp4",
      "-o", join(dir, "video.%(ext)s"), url,
    ]);
    // Some sources ignore the merge format; repackage whatever landed as mp4.
    if (!existsSync(videoPath)) {
      // Only a finished single file counts: "video.webm", not a format fragment ("video.f137.mp4")
      // or a leftover from a crashed run ("video.mp4.part", "video.partial.mp4").
      const landed = readdirSync(dir).find((f) => /^video\.[a-z0-9]+$/i.test(f) && !/\.(part|ytdl)$/i.test(f));
      if (!landed) throw new Error(`yt-dlp downloaded nothing for ${url}`);
      await convertTo(join(dir, landed), videoPath, ["-c", "copy"]);
    }
  }
  return { meta, info, dir, videoPath };
}

/** Runs ffmpeg into a temporary file and renames it at the end, so a crash never leaves a half-written video.mp4 that later runs would trust. */
async function convertTo(input: string, output: string, codecArgs: string[]): Promise<void> {
  const partial = output.replace(/\.mp4$/, ".partial.mp4");
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", input, ...codecArgs, partial]);
  renameSync(partial, output);
}

/** A hash of the file's bytes, read in chunks so a large video is never loaded into memory at once. */
function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha1");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

async function fetchLocal(path: string): Promise<Source> {
  if (!existsSync(path)) throw new Error(`No such file: ${path}`);
  // A local file is named by a hash of its bytes, so the same file is never digested twice.
  const hash = (await hashFile(path)).slice(0, 12);
  const id = `local_${hash}`;
  const dir = ensureDir(join(DATA_DIR, "videos", id));
  const videoPath = join(dir, "video.mp4");
  if (!existsSync(videoPath)) {
    if (path.toLowerCase().endsWith(".mp4")) copyFileSync(path, videoPath);
    else await convertTo(path, videoPath, ["-c:v", "libx264", "-c:a", "aac"]);
  }
  const meta: SourceMeta = {
    id, platform: "local", url: null, creator: null, creator_handle: null, title: basename(path), caption: null,
    upload_date: null, duration_s: null, views: null, likes: null, comments: null, shares: null, followers: null, posted_at: null,
  };
  return { meta, info: null, dir, videoPath };
}

/** Lists a creator's videos from a profile, channel or playlist link without downloading them. */
export async function sampleCreator(
  profileUrl: string,
  count: number,
  sort: "recent" | "views",
  maxAgeDays = 365,
): Promise<ListedVideo[]> {
  // Read more than needed: sorting by views needs a wider pool, and old posts get dropped.
  const scan = sort === "views" ? Math.max(count * 4, 40) : count * 2;
  const { stdout } = await run("yt-dlp", [
    "-J", "--flat-playlist", "--no-warnings", "--playlist-end", String(scan), ...cookieArgs(profileUrl), profileUrl,
  ]);
  return chooseSample(listedVideos(JSON.parse(stdout)), count, sort, maxAgeDays, new Date());
}
