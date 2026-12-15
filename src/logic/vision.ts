// Reading on-screen text and faces from frames. Pure functions, no I/O.
//
// The frames are read by the optional macOS helper in vision/ (Apple's Vision framework), which
// prints one entry per frame. Boxes are 0 to 1 from the top left; yaw and pitch are degrees.

export interface VisionFrame {
  t: number;
  text: { s: string; c: number; x: number; y: number; w: number; h: number }[];
  faces: { x: number; y: number; w: number; h: number; yaw?: number | null; pitch?: number | null }[];
}

export type TextKind = "caption" | "title" | "overlay" | "screen";

export interface TextLine {
  text: string;
  start: number;
  end: number;
  kind: TextKind;
  y: number;
  h: number;
}

export interface VisionMeasures {
  frames: number;
  text: {
    first_text_s: number | null;
    first_frame_text: string;
    lines: TextLine[];
    captions: boolean;
    caption_y: number | null;
    words_per_s: number | null;
    screen_text_share: number;
    safe_zone_hits: number;
    /** Share of caption, title and overlay lines that sit where the app's buttons go. */
    safe_zone_share: number | null;
    safe_zone_examples: string[];
  };
  faces: {
    share: number;
    first_face_s: number | null;
    max_count: number;
    median_size: number | null;
    median_center: { x: number; y: number } | null;
    facing_camera_share: number | null;
    punch_ins: number;
  };
}

/** Text smaller than this share of the frame's height is screen content (an app, a page). */
const SMALL_TEXT = 0.022;

/** How often to read frames: densely for short videos, capped for long ones. */
export function visionFps(durationS: number): number {
  if (durationS <= 90) return 2;
  if (durationS <= 180) return 1;
  return Math.max(0.05, Math.round((180 / Math.max(durationS, 1)) * 100) / 100);
}

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)]! : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Tracks lines of text across frames and sorts them by kind:
 * - small text, or text in frames packed with text, is screen content (a UI in a recording);
 * - short lines that flash by in one band are captions;
 * - text that stays three seconds or more in the top third is a title;
 * - anything else is overlay text.
 * The safe zone check flags text in the bottom fifth or right eighth of a vertical video, where
 * the apps put their buttons. Faces give share of time on screen, facing the camera, and punch-ins
 * (the face growing with no cut, a digital zoom).
 */
export function readVision(frames: VisionFrame[], durationS: number, cuts: number[] = [], vertical = true): VisionMeasures {
  const step = frames.length > 1 ? Math.max(0.05, (frames.at(-1)!.t - frames[0]!.t) / (frames.length - 1)) : 1;

  // 1. Follow each line of text from the frame it appears in to the frame it leaves.
  type Track = { key: string; text: string; start: number; end: number; ys: number[]; hs: number[]; xs: number[]; ws: number[]; dense: number };
  const open = new Map<string, Track>();
  const done: Track[] = [];
  let screenFrames = 0;
  for (const f of frames) {
    const seen = new Set<string>();
    const dense = f.text.filter((b) => b.h < SMALL_TEXT).length >= 8 || f.text.length >= 10;
    if (dense) screenFrames++;
    for (const b of f.text) {
      if (b.c < 0.4) continue; // low confidence reads are noise
      const key = normalise(b.s);
      if (!key) continue;
      seen.add(key);
      const track = open.get(key);
      if (track && f.t - track.end <= step * 1.6) {
        track.end = f.t;
        track.ys.push(b.y);
        track.hs.push(b.h);
        track.xs.push(b.x);
        track.ws.push(b.w);
        if (dense) track.dense++;
      } else {
        if (track) done.push(track);
        open.set(key, { key, text: b.s, start: f.t, end: f.t, ys: [b.y], hs: [b.h], xs: [b.x], ws: [b.w], dense: dense ? 1 : 0 });
      }
    }
    // Close lines that were not seen in this frame and have been gone too long.
    for (const [k, track] of open) {
      if (seen.has(k) || f.t - track.end <= step * 1.6) continue;
      done.push(track);
      open.delete(k);
    }
  }
  done.push(...open.values());

  // 2. The caption band: the height where short, short-lived lines cluster, if enough of them do.
  const flashes = done.filter((o) => median(o.hs) >= SMALL_TEXT && o.end - o.start <= 2 && o.key.split(" ").length <= 5);
  const bands = new Map<number, number>();
  for (const o of flashes) {
    const k = Math.round(median(o.ys) * 10);
    bands.set(k, (bands.get(k) ?? 0) + 1);
  }
  const top = [...bands.entries()].sort((a, b) => b[1] - a[1])[0];
  const captionBand = top && top[1] >= Math.max(4, durationS / 10) ? top[0] / 10 : null;

  // 3. Classify each tracked line.
  const lines = done
    .map((o) => {
      const y = median(o.ys);
      const h = median(o.hs);
      const inBand = captionBand !== null && Math.abs(y - captionBand) <= 0.08;
      const kind: TextKind =
        h < SMALL_TEXT || (o.dense / o.ys.length >= 0.5 && !inBand)
          ? "screen"
          : inBand && o.end - o.start <= 2.5
            ? "caption"
            : o.end - o.start >= 3 && y < 0.34
              ? "title"
              : "overlay";
      return {
        text: o.text,
        start: Math.round(o.start * 10) / 10,
        end: Math.round((o.end + step) * 10) / 10,
        kind,
        y: r2(y),
        h: Math.round(h * 1000) / 1000,
        x: median(o.xs),
        w: median(o.ws),
      };
    })
    .sort((a, b) => a.start - b.start);

  const shown = lines.filter((l) => l.kind !== "screen");
  const words = shown.reduce((a, l) => a + l.text.split(/\s+/).filter(Boolean).length, 0);
  const unsafe = shown.filter((l) => vertical && (l.y + l.h > 0.8 || l.x + l.w > 0.875));
  const first = frames[0];
  const firstText = first ? first.text.filter((b) => b.h >= SMALL_TEXT && b.c >= 0.4).map((b) => b.s).join(" | ") : "";

  // 4. Faces: the biggest face in each frame.
  const biggest = frames.map((f) => {
    const faces = f.faces.filter((x) => x.w >= 0.05);
    const b = faces.sort((a, c) => c.w * c.h - a.w * a.h)[0];
    return { t: f.t, count: faces.length, face: b };
  });
  const withFace = biggest.filter((x) => x.face).map((x) => ({ t: x.t, face: x.face! }));
  const posed = withFace.filter((x) => x.face.yaw != null && x.face.pitch != null);

  // A punch-in is the face growing by a quarter or more in place, with no cut nearby.
  let punchIns = 0;
  for (let i = 1; i < biggest.length; i++) {
    const a = biggest[i - 1]!.face;
    const b = biggest[i]!.face;
    if (!a || !b) continue;
    const t = biggest[i]!.t;
    const grew = (b.w * b.h) / (a.w * a.h);
    const moved = Math.hypot(b.x + b.w / 2 - (a.x + a.w / 2), b.y + b.h / 2 - (a.y + a.h / 2));
    if (grew >= 1.25 && moved < 0.15 && !cuts.some((c) => Math.abs(c - t) <= step + 0.3)) punchIns++;
  }

  return {
    frames: frames.length,
    text: {
      first_text_s: shown[0]?.start ?? null,
      first_frame_text: firstText,
      lines: shown.slice(0, 80).map(({ text, start, end, kind, y, h }) => ({ text, start, end, kind, y, h })),
      captions: lines.some((l) => l.kind === "caption"),
      caption_y: captionBand,
      words_per_s: durationS > 0 ? r2(words / durationS) : null,
      screen_text_share: frames.length ? r2(screenFrames / frames.length) : 0,
      safe_zone_hits: unsafe.length,
      safe_zone_share: shown.length ? r2(unsafe.length / shown.length) : null,
      safe_zone_examples: unsafe.slice(0, 5).map((l) => l.text),
    },
    faces: {
      share: frames.length ? r2(withFace.length / frames.length) : 0,
      first_face_s: withFace[0]?.t ?? null,
      max_count: Math.max(0, ...biggest.map((x) => x.count)),
      median_size: withFace.length ? r2(median(withFace.map((x) => x.face.w * x.face.h))) : null,
      median_center: withFace.length
        ? {
            x: r2(median(withFace.map((x) => x.face.x + x.face.w / 2))),
            y: r2(median(withFace.map((x) => x.face.y + x.face.h / 2))),
          }
        : null,
      // Head pose, not gaze: within 15 degrees of straight on counts as facing the camera.
      facing_camera_share: posed.length
        ? r2(posed.filter((x) => Math.abs(x.face.yaw!) <= 15 && Math.abs(x.face.pitch!) <= 15).length / posed.length)
        : null,
      punch_ins: punchIns,
    },
  };
}
