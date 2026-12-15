// Which moments of a video to keep as still frames. Pure functions, no I/O.

export type MomentReason = "hook" | "cut" | "interval";

export interface Moment {
  atS: number;
  reason: MomentReason;
}

/** At most this many frames per video, so the contact sheet stays readable. */
export const MAX_FRAMES = 36;

/** The opening seconds that count as the hook. */
export const HOOK_SECONDS = 3;

/**
 * Cleans the raw scene-change times ffmpeg reports. A fade or a flash fires on several frames in
 * a row, so changes less than half a second apart count once, and nothing in the first half
 * second counts (that is the video starting, not an edit).
 */
export function dedupeCuts(times: number[]): number[] {
  const cuts: number[] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    if (!Number.isFinite(t) || t < 0.5) continue;
    const last = cuts.at(-1);
    if (last !== undefined && t - last < 0.5) continue;
    cuts.push(t);
  }
  return cuts;
}

/**
 * Picks the moments worth looking at: four frames in the hook, one just after each cut, and a
 * steady interval to fill a video that barely cuts. Never more than `max` in total.
 */
export function pickMoments(durationS: number, cuts: number[], max = MAX_FRAMES): Moment[] {
  const moments: Moment[] = [];

  // The hook: the first frame (slightly in, to skip a black frame), then each second to 3 s.
  for (const t of [0.2, 1, 2, 3]) if (t < durationS) moments.push({ atS: t, reason: "hook" });

  // Just after each cut, so the frame shows the new shot rather than the transition.
  let cutMoments = cuts.filter((t) => t > HOOK_SECONDS + 0.2).map((t) => Math.min(t + 0.15, durationS - 0.05));
  const room = max - moments.length;
  if (cutMoments.length > room) {
    // Too many cuts: sample them evenly across the video.
    const step = cutMoments.length / room;
    cutMoments = Array.from({ length: room }, (_, i) => cutMoments[Math.floor(i * step)]!);
  }
  for (const t of cutMoments) moments.push({ atS: t, reason: "cut" });

  // Fill the gaps on an interval, skipping any spot already close to a picked frame.
  const interval = Math.max(5, durationS / Math.max(1, max - moments.length));
  for (let t = 5; t < durationS && moments.length < max; t += interval) {
    if (!moments.some((m) => Math.abs(m.atS - t) < interval / 2)) moments.push({ atS: t, reason: "interval" });
  }

  return moments.sort((a, b) => a.atS - b.atS).map((m) => ({ ...m, atS: Math.round(m.atS * 100) / 100 }));
}
