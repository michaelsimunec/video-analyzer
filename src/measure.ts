// Collecting the raw readings for the measures: a tiny greyscale stream for visual changes,
// silences, loudness and first-frame brightness from ffmpeg, and (on a Mac with the helper
// built) on-screen text and faces.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, log, run, VISION_HELPER } from "./config.ts";
import { visionFps, type VisionFrame } from "./logic/vision.ts";
import { visualChanges, VISUAL_FPS, VISUAL_H, VISUAL_W, type VisualChanges } from "./logic/visual.ts";

/** Everything buildMeasures needs from the file, apart from the transcript and metadata. */
export interface Readings {
  visual: VisualChanges | null;
  silenceText: string | null;
  loudnessText: string | null;
  firstFrameText: string | null;
  vision: VisionFrame[] | null;
}

/** The video as raw greyscale frames at VISUAL_W x VISUAL_H, straight from ffmpeg's stdout. */
function greyStream(videoPath: string, fps: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", [
      "-v", "error", "-i", videoPath,
      "-vf", `fps=${fps},scale=${VISUAL_W}:${VISUAL_H}:flags=area,format=gray`,
      "-f", "rawvideo", "-",
    ]);
    const chunks: Buffer[] = [];
    ff.stdout.on("data", (d: Buffer) => chunks.push(d));
    ff.on("error", reject);
    ff.on("close", () => resolve(new Uint8Array(Buffer.concat(chunks))));
  });
}

/** Saves frames named by their time in milliseconds and runs the vision helper on them. */
async function readVisionFrames(videoPath: string, durationS: number, dir: string): Promise<VisionFrame[] | null> {
  if (!existsSync(VISION_HELPER)) return null; // optional: macOS only, built from vision/
  const framesDir = join(dir, "vision-frames");
  rmSync(framesDir, { recursive: true, force: true });
  ensureDir(framesDir);
  try {
    const fps = visionFps(durationS);
    await run("ffmpeg", ["-v", "error", "-i", videoPath, "-vf", `fps=${fps},scale=720:-2`, "-q:v", "3", join(framesDir, "r_%06d.jpg")]);
    const stepMs = Math.round(1000 / fps);
    readdirSync(framesDir)
      .filter((f) => f.startsWith("r_"))
      .sort()
      .forEach((f, i) => renameSync(join(framesDir, f), join(framesDir, `v_${i * stepMs}.jpg`)));
    const { stdout } = await run(VISION_HELPER, [framesDir]);
    return JSON.parse(stdout) as VisionFrame[];
  } catch (e) {
    log(`vision helper failed, continuing without it: ${(e as Error).message}`);
    return null;
  } finally {
    rmSync(framesDir, { recursive: true, force: true });
  }
}

export async function collectReadings(videoPath: string, durationS: number, hasAudio: boolean, dir: string): Promise<Readings> {
  // Long videos are read at a lower rate to keep the stream small.
  const fps = durationS > 180 ? 2 : VISUAL_FPS;
  const ffmpegReport = (filter: string[]) => run("ffmpeg", ["-hide_banner", "-i", videoPath, ...filter, "-f", "null", "-"], { allowFail: true });

  const [grey, silence, loudness, first, vision] = await Promise.all([
    greyStream(videoPath, fps),
    hasAudio ? ffmpegReport(["-af", "silencedetect=n=-35dB:d=0.4"]) : null,
    hasAudio ? ffmpegReport(["-af", "ebur128"]) : null,
    ffmpegReport(["-vf", "select=eq(n\\,0),signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-frames:v", "1"]),
    readVisionFrames(videoPath, durationS, dir),
  ]);

  return {
    visual: grey.length ? visualChanges(grey, fps) : null,
    silenceText: silence ? silence.stderr.split("\n").filter((l) => l.includes("silence_")).join("\n") : null,
    // ebur128 prints a running log; the integrated loudness is the last "I:" line.
    loudnessText: loudness ? (loudness.stderr.split("\n").filter((l) => /^\s+I:/.test(l)).pop() ?? "") : null,
    firstFrameText: first.stderr.split("\n").find((l) => l.includes("YAVG")) ?? "",
    vision,
  };
}
