// The visual change measure. Pure functions, no I/O.
//
// Full-frame cut detection misses the edits short-form video leans on: a slide or text bar
// popping in over a static shot, or a clip changing inside a frame. So the video is read as a
// tiny greyscale stream (W x H at FPS) and split into a grid of cells. A change only counts as a
// "step": a region that was steady, jumps within 0.3 s, and is steady again after. Someone
// walking through the shot changes cells gradually, so it is not a step.
//
// Steps are then sorted: most of the frame at once is a cut, one or two grid rows is text, a
// block is an overlay. Cells where thin steps repeat more than 12 times a minute are the caption
// band, and are left out (captions are measured separately by the optional vision step).

export const VISUAL_W = 36;
export const VISUAL_H = 64;
export const VISUAL_FPS = 10;

const GRID_X = 6;
const GRID_Y = 8;
/** Grey-level difference (0 to 255) that counts as a jump for one cell. */
const STEP = 14;

export type VisualEventKind = "cut" | "overlay" | "text";

export interface VisualChanges {
  cuts: number;
  overlays: number;
  text_pops: number;
  per_min: number;
  longest_static_s: number;
  first_change_s: number | null;
  events: { at: number; kind: VisualEventKind }[];
}

export function visualChanges(raw: Uint8Array, fps = VISUAL_FPS, w = VISUAL_W, h = VISUAL_H): VisualChanges {
  const n = GRID_X * GRID_Y;
  const cellW = w / GRID_X;
  const cellH = h / GRID_Y;

  // 1. Average each frame's pixels into grid cells.
  const frames: Float32Array[] = [];
  for (let o = 0; o + w * h <= raw.length; o += w * h) {
    const cells = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        cells[Math.floor(y / cellH) * GRID_X + Math.floor(x / cellW)]! += raw[o + y * w + x]!;
      }
    }
    for (let i = 0; i < n; i++) cells[i]! /= cellW * cellH;
    frames.push(cells);
  }

  const secs = frames.length / fps;
  if (frames.length < 8) {
    return { cuts: 0, overlays: 0, text_pops: 0, per_min: 0, longest_static_s: round1(secs), first_change_s: null, events: [] };
  }
  const diff = (a: Float32Array, b: Float32Array, i: number) => Math.abs(a[i]! - b[i]!);

  // 2. Cells that change on most frames (a live screen recording, moving water) are not edits.
  const churn = new Float32Array(n);
  for (let t = 1; t < frames.length; t++) {
    for (let i = 0; i < n; i++) if (diff(frames[t]!, frames[t - 1]!, i) > STEP) churn[i]!++;
  }
  const busy = new Set([...churn.keys()].filter((i) => churn[i]! / secs > 1.2));

  // 3. Find steps: steady before, a jump, steady after.
  const steps: { t: number; cells: number[]; jumped: number }[] = [];
  for (let t = 3; t < frames.length - 4; t++) {
    const pre = frames[t - 3]!, before = frames[t - 1]!, after = frames[t + 2]!, post = frames[t + 4]!;
    const cells: number[] = [];
    let jumped = 0;
    for (let i = 0; i < n; i++) {
      const jump = diff(after, before, i) > STEP;
      if (jump) jumped++;
      if (!busy.has(i) && jump && diff(before, pre, i) < STEP / 2 && diff(post, after, i) < STEP / 2) cells.push(i);
    }
    steps.push({ t, cells, jumped });
  }

  const isThin = (cells: number[]) => cells.length > 0 && cells.length <= 8 && new Set(cells.map((i) => Math.floor(i / GRID_X))).size <= 2;
  const isCut = (s: { cells: number[]; jumped: number }) => s.jumped / n >= 0.55 && s.cells.length / n >= 0.3;

  // 4. The caption band: cells where thin steps keep repeating. One change shows as a step on
  //    two or three neighbouring frames, so each cell counts it once per half second.
  const rate = new Float32Array(n);
  const lastStep = new Float32Array(n).fill(-1);
  for (const s of steps) {
    if (isCut(s) || !isThin(s.cells)) continue;
    for (const i of s.cells) {
      if (lastStep[i]! >= 0 && s.t - lastStep[i]! < fps / 2) continue;
      rate[i]!++;
      lastStep[i] = s.t;
    }
  }
  const captionBand = new Set([...rate.keys()].filter((i) => (rate[i]! / secs) * 60 > 12));

  // 5. Label each step, at most one event per half second.
  const events: VisualChanges["events"] = [];
  let last = -1;
  for (const s of steps) {
    const at = round1(s.t / fps);
    const cut = isCut(s);
    if (!cut && isThin(s.cells) && s.cells.every((i) => captionBand.has(i))) continue;
    if (at - last < 0.5) continue;
    if (cut) events.push({ at, kind: "cut" });
    else if (s.cells.length >= 3) events.push({ at, kind: isThin(s.cells) ? "text" : "overlay" });
    else continue;
    last = at;
  }

  // 6. Summaries: counts, changes a minute, and the longest stretch with no change.
  const times = [0, ...events.map((e) => e.at), secs];
  let longest = 0;
  for (let i = 1; i < times.length; i++) longest = Math.max(longest, times[i]! - times[i - 1]!);
  const count = (k: VisualEventKind) => events.filter((e) => e.kind === k).length;
  return {
    cuts: count("cut"),
    overlays: count("overlay"),
    text_pops: count("text"),
    per_min: secs > 0 ? Math.round((events.length / secs) * 600) / 10 : 0,
    longest_static_s: round1(longest),
    first_change_s: events[0]?.at ?? null,
    events,
  };
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
