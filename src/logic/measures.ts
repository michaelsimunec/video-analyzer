// Numbers measured from the file itself (not guessed by a model). Pure functions, no I/O.
import { hookSpoken, speakingRate, type Segment } from "./transcript.ts";
import { readVision, type VisionFrame, type VisionMeasures } from "./vision.ts";
import type { VisualChanges } from "./visual.ts";

/** Bumped whenever the shape of a record changes, so old and new records can be told apart. */
export const SCHEMA_VERSION = 4;

export interface Measures {
  schema_version: number;
  duration_bucket: string | null;
  /** Null when the visual stream could not be read. Events are written compactly, e.g. "c3.2 o5.1 t7.4". */
  visual: (Omit<VisualChanges, "events"> & { events: string }) | null;
  audio: {
    has_audio: boolean;
    first_word_s: number | null;
    dead_air_s: number | null;
    longest_silence_s: number | null;
    silence_share: number | null;
    loudness_lufs: number | null;
    words_per_min: number | null;
    speaking_rate_sd: number | null;
  };
  first_frame: { brightness: number | null; dark: boolean | null };
  hook_word_count: number;
  /** On-screen text and faces; null when the optional vision helper is not installed. */
  vision: VisionMeasures | null;
  /** The sound the platform names for the post. */
  sound: { name: string | null; original: boolean | null };
  engagement: { likes_per_view: number | null; comments_per_view: number | null; followers: number | null };
}

/** The raw readings the pipeline collects with ffmpeg, Whisper and the vision helper. */
export interface MeasureInput {
  durationS: number;
  hasAudio: boolean;
  segments: Segment[];
  visual: VisualChanges | null;
  /** ffmpeg silencedetect output. */
  silenceText: string | null;
  /** ffmpeg ebur128 summary line. */
  loudnessText: string | null;
  /** ffmpeg signalstats output for the first frame. */
  firstFrameText: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  followers: number | null;
  vision?: VisionFrame[] | null;
  vertical?: boolean;
  sound?: { name: string | null; original: boolean | null };
}

/** Length bins that match the ones social media benchmark reports use, so numbers compare. */
export function durationBucket(s: number | null): string | null {
  if (!s || s <= 0) return null;
  if (s < 15) return "under_15s";
  if (s < 30) return "15_30s";
  if (s < 45) return "30_45s";
  if (s < 60) return "45_60s";
  if (s < 90) return "60_90s";
  if (s <= 180) return "90_180s";
  return "over_180s";
}

/** ffmpeg silencedetect lines to the silent stretches. A silence still open at the end runs to the end. */
export function parseSilence(text: string, durationS: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let open: number | null = null;
  for (const line of text.split("\n")) {
    const start = /silence_start: (-?[\d.]+)/.exec(line);
    if (start) open = Math.max(0, Number(start[1]));
    const end = /silence_end: ([\d.]+)/.exec(line);
    if (end && open !== null) {
      out.push({ start: open, end: Number(end[1]) });
      open = null;
    }
  }
  if (open !== null && durationS > open) out.push({ start: open, end: durationS });
  return out;
}

/** The integrated loudness from ebur128's summary ("I: -14.2 LUFS"). */
export function parseLoudness(text: string): number | null {
  const m = /I:\s+(-?[\d.]+)\s+LUFS/.exec(text);
  return m ? Number(m[1]) : null;
}

/** signalstats' average brightness of the first frame, 0 to 255. */
export function parseBrightness(text: string): number | null {
  const m = /YAVG=([\d.]+)/.exec(text);
  return m ? Math.round(Number(m[1])) : null;
}

/** Turns the raw readings into the measures stored with each video. */
export function buildMeasures(m: MeasureInput): Measures {
  const audioMeasured = m.hasAudio && m.silenceText !== null;
  const silences = audioMeasured ? parseSilence(m.silenceText!, m.durationS) : [];
  const dead = silences.reduce((a, s) => a + (s.end - s.start), 0);
  const longest = silences.reduce((a, s) => Math.max(a, s.end - s.start), 0);
  const rate = speakingRate(m.segments, m.durationS);
  const brightness = m.firstFrameText !== null ? parseBrightness(m.firstFrameText) : null;
  const perView = (x: number | null) => (x !== null && m.views ? Math.round((x / m.views) * 100000) / 100000 : null);
  const r1 = (x: number) => Math.round(x * 10) / 10;

  return {
    schema_version: SCHEMA_VERSION,
    duration_bucket: durationBucket(m.durationS),
    visual: m.visual ? { ...m.visual, events: m.visual.events.map((e) => `${e.kind[0]}${e.at}`).join(" ") } : null,
    audio: {
      has_audio: m.hasAudio,
      first_word_s: m.segments[0] ? r1(m.segments[0].startS) : null,
      dead_air_s: audioMeasured ? r1(dead) : null,
      longest_silence_s: audioMeasured ? r1(longest) : null,
      silence_share: audioMeasured && m.durationS > 0 ? Math.round((dead / m.durationS) * 100) / 100 : null,
      loudness_lufs: m.loudnessText !== null ? parseLoudness(m.loudnessText) : null,
      words_per_min: rate.mean,
      speaking_rate_sd: rate.sd,
    },
    first_frame: { brightness, dark: brightness === null ? null : brightness < 25 },
    hook_word_count: hookSpoken(m.segments).split(/\s+/).filter(Boolean).length,
    // Every measured visual change counts as a cut for the punch-in test, so a clip changing
    // inside a frame is not read as a zoom.
    vision: m.vision?.length
      ? readVision(m.vision, m.durationS, (m.visual?.events ?? []).map((e) => e.at), m.vertical ?? true)
      : null,
    sound: m.sound ?? { name: null, original: null },
    engagement: { likes_per_view: perView(m.likes), comments_per_view: perView(m.comments), followers: m.followers },
  };
}
