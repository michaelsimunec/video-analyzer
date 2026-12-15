// Probing the file, finding cuts, and saving still frames plus one contact sheet, with ffmpeg.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, run, SCENE_THRESHOLD } from "./config.ts";
import { dedupeCuts, pickMoments, type MomentReason } from "./logic/frames.ts";
import { parseProbe, type Probe } from "./logic/metadata.ts";

export interface Frames {
  probe: Probe;
  cuts: number[];
  frames: { file: string; atS: number; reason: MomentReason }[];
  /** One image with every frame in a grid, or null if none could be saved. */
  sheet: string | null;
}

export async function probe(videoPath: string): Promise<Probe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", videoPath]);
  return parseProbe(JSON.parse(stdout));
}

/** Full-frame scene changes from ffmpeg's scene score. */
async function detectCuts(videoPath: string): Promise<number[]> {
  const { stderr } = await run(
    "ffmpeg",
    ["-hide_banner", "-i", videoPath, "-vf", `select='gt(scene,${SCENE_THRESHOLD})',showinfo`, "-an", "-f", "null", "-"],
    { allowFail: true },
  );
  return dedupeCuts([...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])));
}

export async function extractFrames(videoPath: string, dir: string): Promise<Frames> {
  const info = await probe(videoPath);
  const cuts = await detectCuts(videoPath);

  // Start from an empty folder so frames from an earlier run never mix in.
  const framesDir = join(dir, "frames");
  rmSync(framesDir, { recursive: true, force: true });
  ensureDir(framesDir);

  const frames: Frames["frames"] = [];
  for (const m of pickMoments(info.durationS, cuts)) {
    // Numbered by saved frame, so the contact sheet's input sequence has no gaps.
    const file = join(framesDir, `f_${String(frames.length).padStart(3, "0")}.jpg`);
    await run(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-ss", m.atS.toFixed(2), "-i", videoPath, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", file],
      { allowFail: true },
    );
    if (existsSync(file)) frames.push({ file, ...m });
  }

  // One contact sheet, up to six frames a row, so a reader (or an agent) takes in the whole video at once.
  // A short video gets one row only as wide as its frames; a dark border keeps any unused slot quiet.
  let sheet: string | null = null;
  if (frames.length > 0) {
    const cols = Math.min(6, frames.length);
    const rows = Math.ceil(frames.length / cols);
    const out = join(dir, "sheet.jpg");
    await run(
      "ffmpeg",
      [
        "-y", "-loglevel", "error", "-start_number", "0", "-i", join(framesDir, "f_%03d.jpg"),
        "-frames:v", "1", "-vf", `scale=200:-2,tile=${cols}x${rows}:padding=4:color=0x111111`, "-q:v", "4", out,
      ],
      { allowFail: true },
    );
    if (existsSync(out)) sheet = out;
  }

  return { probe: info, cuts, frames, sheet };
}
