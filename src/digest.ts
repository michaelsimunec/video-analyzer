// The pipeline for one video: fetch, frames, transcript, measures, analysis, store.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { geminiKey, log } from "./config.ts";
import * as db from "./db.ts";
import { fetchSource } from "./fetch.ts";
import { extractFrames } from "./frames.ts";
import { analyseVideo, type GeminiClient } from "./gemini.ts";
import { analysisContext, clampAnalysisTimes, measuredContext, type Analysis } from "./logic/analysis.ts";
import { soundOf } from "./logic/metadata.ts";
import { buildMeasures } from "./logic/measures.ts";
import { buildRecord, type Analysed, type VideoRecord } from "./logic/record.ts";
import type { Segment } from "./logic/transcript.ts";
import { collectReadings } from "./measure.ts";
import { transcribe } from "./transcribe.ts";

export interface DigestOptions {
  /** A label that groups this batch for later queries. */
  study?: string;
  /** Redo a video already in the dataset. */
  force?: boolean;
  /** Skip the model: download, frames, measures and transcript only. */
  skipGemini?: boolean;
  /** Send a local file to Gemini too. Off by default, so private files stay on the machine. */
  analyseLocal?: boolean;
  /** A stand-in Gemini client, for tests. */
  geminiClient?: GeminiClient;
}

/** The short answer returned per video; the full record is in record.json and the database. */
export interface DigestSummary {
  input: string;
  ok: boolean;
  id?: string;
  cached?: boolean;
  error?: string;
  creator?: string | null;
  views?: number | null;
  duration_s?: number | null;
  layout?: string | null;
  hook_type?: string | null;
  hook?: string | null;
  cuts_per_min?: number | null;
  sheet?: string | null;
  record?: string | null;
  analysed?: Analysed;
}

function summarise(input: string, row: VideoRecord, extra: Partial<DigestSummary> = {}): DigestSummary {
  const analysis = row.analysis ? (JSON.parse(String(row.analysis)) as Analysis) : null;
  const s = (v: string | number | null) => (v === null ? null : String(v));
  const n = (v: string | number | null) => (v === null ? null : Number(v));
  return {
    input,
    ok: true,
    id: String(row.id),
    creator: s(row.creator),
    views: n(row.views),
    duration_s: n(row.duration_s),
    layout: s(row.layout),
    hook_type: s(row.hook_type),
    // The model's quote of the hook beats Whisper's, which can mishear names.
    hook: analysis?.hook?.spoken || analysis?.hook?.on_screen_text || s(row.hook_spoken),
    cuts_per_min: n(row.cuts_per_min),
    sheet: s(row.sheet),
    record: row.dir ? join(String(row.dir), "record.json") : null,
    analysed: (row.analysed as Analysed | null) ?? "no",
    ...extra,
  };
}

export async function digest(input: string, opts: DigestOptions = {}): Promise<DigestSummary> {
  try {
    log(`fetching ${input}`);
    const src = await fetchSource(input);
    const id = src.meta.id;
    const isLocal = src.meta.platform === "local";
    const apiKey = geminiKey();
    const wantGemini = !opts.skipGemini && (apiKey !== null || opts.geminiClient !== undefined) && (!isLocal || Boolean(opts.analyseLocal));

    // Already digested: answer from the dataset unless asked to redo it, or it still lacks an analysis we can add now.
    const existing = db.get(id);
    if (existing && !opts.force && (existing.analysis || !wantGemini)) {
      if (opts.study) db.tag(opts.study, id);
      return summarise(input, existing, { cached: true });
    }

    log(`${id}: frames and cuts`);
    const frames = await extractFrames(src.videoPath, src.dir);
    const durationS = src.meta.duration_s ?? frames.probe.durationS;

    log(`${id}: transcript`);
    const segments: Segment[] = frames.probe.hasAudio ? await transcribe(src.videoPath, src.dir) : [];

    log(`${id}: measures`);
    const readings = await collectReadings(src.videoPath, durationS, frames.probe.hasAudio, src.dir);
    const measures = buildMeasures({
      durationS,
      hasAudio: frames.probe.hasAudio,
      segments,
      ...readings,
      views: src.meta.views,
      likes: src.meta.likes,
      comments: src.meta.comments,
      followers: src.meta.followers,
      vertical: frames.probe.height > frames.probe.width,
      sound: src.info ? soundOf(src.info) : { name: null, original: null },
    });

    // A redo (force) keeps the stored analysis unless Gemini answers with a new one, so a run with
    // the model skipped, or a failed call, never wipes out an analysis already paid for. The kept
    // analysis was made against the earlier measures; a failed call is noted in the record's error.
    let analysis: Analysis | null = existing?.analysis ? (JSON.parse(String(existing.analysis)) as Analysis) : null;
    let model: string | null = analysis ? ((existing?.model as string | null) ?? null) : null;
    let error: string | null = null;
    if (wantGemini) {
      log(`${id}: Gemini`);
      try {
        const context = `${analysisContext(src.meta)}\n\n${measuredContext(durationS, measures, segments)}`;
        const result = await analyseVideo(src.videoPath, context, {
          apiKey: apiKey ?? "",
          fps: durationS > 0 && durationS <= 120 ? 2 : 1,
          client: opts.geminiClient,
        });
        analysis = clampAnalysisTimes(result.analysis, durationS);
        model = result.model;
      } catch (e) {
        // A failed analysis still keeps everything measured; the record says why.
        error = `Gemini: ${(e as Error).message}`;
        log(`${id}: ${error}`);
      }
    }
    const analysed: Analysed = analysis ? "yes" : error ? "failed" : isLocal && !opts.analyseLocal ? "private" : "no";

    const row = buildRecord({
      meta: src.meta,
      probe: frames.probe,
      cuts: frames.cuts,
      segments,
      measures,
      analysis,
      model,
      analysed,
      error,
      sheet: frames.sheet,
      dir: src.dir,
      digestedAt: new Date().toISOString(),
    });
    db.upsert(row);
    if (opts.study) db.tag(opts.study, id);

    // record.json holds everything, including what the flat row leaves out (segments, frame list).
    writeFileSync(
      join(src.dir, "record.json"),
      JSON.stringify({ ...row, analysis, measures, transcript_segments: segments, cut_times_s: frames.cuts, frames: frames.frames }, null, 2),
    );
    return summarise(input, row, error ? { error } : {});
  } catch (e) {
    const message = (e as Error).message;
    log(`failed ${input}: ${message}`);
    return { input, ok: false, error: message };
  }
}

/**
 * Digests a batch two at a time, which keeps Whisper and Gemini's rate limits comfortable.
 * Repeated inputs are digested once, so two workers do not write into the same video folder
 * (two different links to one video can still collide; send one link per video).
 */
export async function digestMany(inputs: string[], opts: DigestOptions = {}, concurrency = 2): Promise<DigestSummary[]> {
  const unique = [...new Set(inputs)];
  const results = new Map<string, DigestSummary>();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const input = unique[next++]!;
      results.set(input, await digest(input, opts));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  return unique.map((input) => results.get(input)!);
}
