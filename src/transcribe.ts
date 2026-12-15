// Transcribing the audio locally with whisper.cpp, so speech never leaves the machine for this step.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run, WHISPER_MODEL } from "./config.ts";
import { parseWhisperJson, type Segment } from "./logic/transcript.ts";

export async function transcribe(videoPath: string, dir: string): Promise<Segment[]> {
  if (!existsSync(WHISPER_MODEL)) throw new Error(`Whisper model missing at ${WHISPER_MODEL} (see README, Setup)`);

  // whisper.cpp wants 16 kHz mono WAV; the WAV is deleted once read.
  const wav = join(dir, "audio.wav");
  const outBase = join(dir, "transcript");
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", videoPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
  try {
    await run("whisper-cli", ["-m", WHISPER_MODEL, "-f", wav, "-l", "auto", "-oj", "-of", outBase, "-np"]);
  } finally {
    rmSync(wav, { force: true });
  }
  return parseWhisperJson(JSON.parse(readFileSync(`${outBase}.json`, "utf8")));
}
