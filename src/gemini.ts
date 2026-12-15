// Asking Gemini to watch the video and fill in the analysis schema.
import { createPartFromUri, FileState, GoogleGenAI } from "@google/genai";
import { GEMINI_FALLBACK_MODEL, GEMINI_MODEL, log } from "./config.ts";
import { ANALYSIS_PROMPT, ANALYSIS_SCHEMA, type Analysis } from "./logic/analysis.ts";

export interface GeminiResult {
  analysis: Analysis;
  model: string;
  tokens: number | null;
}

/** The slice of the Gemini client this file uses, so tests can pass a fake one. */
export type GeminiClient = Pick<GoogleGenAI, "files" | "models">;

/** Gemini answers 503 and 429 at busy times: worth a retry or another model, not a failure. */
export function isBusy(e: unknown): boolean {
  return /\b(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand)\b/i.test(e instanceof Error ? e.message : String(e));
}

/** Runs fn, retrying a busy answer after each delay in turn; any other error is thrown at once. */
export async function withRetry<T>(fn: () => Promise<T>, delays = [10_000, 30_000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= delays.length || !isBusy(e)) throw e;
      log(`Gemini busy, retrying in ${delays[i]! / 1000} s`);
      await new Promise((r) => setTimeout(r, delays[i]));
    }
  }
}

export interface AnalyseOptions {
  apiKey: string;
  /** Frames a second Gemini samples; short videos get 2 for finer timing. */
  fps: number;
  client?: GeminiClient;
  retryDelays?: number[];
}

/** One analysis with one model: upload, wait until processed, ask, and always delete the upload. */
async function analyseWith(client: GeminiClient, model: string, videoPath: string, context: string, opts: AnalyseOptions): Promise<GeminiResult> {
  // Upload the local copy rather than passing a link, so every platform goes through one path.
  let file = await client.files.upload({ file: videoPath, config: { mimeType: "video/mp4" } });
  try {
    const started = Date.now();
    while (file.state === FileState.PROCESSING) {
      if (Date.now() - started > 5 * 60_000) throw new Error("Gemini file processing timed out");
      await new Promise((r) => setTimeout(r, 3000));
      file = await client.files.get({ name: file.name! });
    }
    if (file.state === FileState.FAILED) throw new Error("Gemini could not process the video");

    const response = await withRetry(
      () =>
        client.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { ...createPartFromUri(file.uri!, file.mimeType!), videoMetadata: { fps: opts.fps } },
                { text: `${ANALYSIS_PROMPT}\n\nContext from the post:\n${context}` },
              ],
            },
          ],
          // Structured output: Gemini must answer in the schema's exact shape.
          config: { responseMimeType: "application/json", responseJsonSchema: ANALYSIS_SCHEMA },
        }),
      opts.retryDelays,
    );
    if (!response.text) throw new Error("Gemini returned no text");
    return { analysis: JSON.parse(response.text) as Analysis, model, tokens: response.usageMetadata?.totalTokenCount ?? null };
  } finally {
    await client.files.delete({ name: file.name! }).catch((e: Error) => log(`could not delete the Gemini upload: ${e.message}`));
  }
}

/** Analyses with the main model, and tries the fallback model once if the main one stays busy. */
export async function analyseVideo(videoPath: string, context: string, opts: AnalyseOptions): Promise<GeminiResult> {
  const client = opts.client ?? new GoogleGenAI({ apiKey: opts.apiKey });
  try {
    return await analyseWith(client, GEMINI_MODEL, videoPath, context, opts);
  } catch (e) {
    if (!isBusy(e)) throw e;
    log(`Gemini still busy, trying ${GEMINI_FALLBACK_MODEL}`);
    return analyseWith(client, GEMINI_FALLBACK_MODEL, videoPath, context, opts);
  }
}
