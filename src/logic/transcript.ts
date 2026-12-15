// Reading whisper.cpp's transcript. Pure functions, no I/O.
import { HOOK_SECONDS } from "./frames.ts";

export interface Segment {
  startS: number;
  endS: number;
  text: string;
}

/** whisper-cli's `-oj` output to segments, without the [Music] and (silence) markers it writes. */
export function parseWhisperJson(json: unknown): Segment[] {
  const list =
    (json as { transcription?: { offsets?: { from?: number; to?: number }; text?: string }[] })?.transcription ?? [];
  return list
    .map((s) => ({
      startS: (s.offsets?.from ?? 0) / 1000,
      endS: (s.offsets?.to ?? 0) / 1000,
      text: String(s.text ?? "").trim(),
    }))
    .filter((s) => s.text && !/^\[.*\]$|^\(.*\)$/.test(s.text));
}

/** The words spoken in the hook (the first three seconds). */
export function hookSpoken(segments: Segment[]): string {
  return segments
    .filter((s) => s.startS < HOOK_SECONDS)
    .map((s) => s.text)
    .join(" ");
}

/**
 * Words a minute, averaged over ten-second windows that have speech, and how much that rate
 * moves between windows (a flat delivery has a low spread).
 */
export function speakingRate(segments: Segment[], durationS: number): { mean: number | null; sd: number | null } {
  if (!segments.length || durationS <= 0) return { mean: null, sd: null };

  const windows = new Map<number, number>();
  for (const s of segments) {
    const k = Math.floor(s.startS / 10);
    windows.set(k, (windows.get(k) ?? 0) + s.text.split(/\s+/).filter(Boolean).length);
  }
  // The last window may be shorter than ten seconds, so divide by its real length.
  const rates = [...windows.entries()].map(([k, words]) => (words / Math.max(1, Math.min(10, durationS - k * 10))) * 60);
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  const sd = Math.sqrt(rates.reduce((a, b) => a + (b - mean) ** 2, 0) / rates.length);
  return { mean: Math.round(mean), sd: rates.length > 1 ? Math.round(sd) : null };
}
