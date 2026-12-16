# video-analyzer

[![tests](https://github.com/michaelsimunec/video-analyzer/actions/workflows/tests.yml/badge.svg)](https://github.com/michaelsimunec/video-analyzer/actions/workflows/tests.yml) [![Node 22.18+](https://img.shields.io/badge/node-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![MCP server](https://img.shields.io/badge/MCP-server-6b4eff)](https://modelcontextprotocol.io)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

An MCP server and command line tool that watches short social videos and records what happens in each one: the hook, the cuts, the text on screen, the pacing, the transcript, and a structured analysis from Gemini. Every video becomes one row in a local SQLite file, so an agent (or a person) can compare formats with data instead of guesses.

![Contact sheet made by video-analyzer from a 10 second launch clip](examples/launch-sheet.jpg)

<sub>The contact sheet for <code>examples/launch.mp4</code>: four frames from the hook, then the frame just after the cut to the wide shot. The footage and the launch audio are NASA's (public domain, NASA image and video library, KSC-20260213-MH-AJN01).</sub>

**[What you get](#what-you-get-for-one-video)** · **[Why it exists](#why-it-exists)** · **[How it works](#how-it-works)** · **[Setup](#setup)** · **[Use it](#use-it)** · **[What I measured](#what-i-measured)**

## What you get for one video

These are real values from [`examples/launch-record.json`](examples/launch-record.json), the record for the 10 second clip above.

| Measure | Value | Where it comes from |
|---|---|---|
| Length and shape | 10 s, vertical | ffprobe |
| Hard cuts found by ffmpeg | one, at 5.5 s | scene detection (`cut_times_s`) |
| Overlays and text popping in | 2 overlays, 1 text pop | the grid measure in `src/logic/visual.ts` |
| First visual change | 2.7 s | the grid measure |
| First words, and when | "Go Falcon, Go Dragon, and Godspeed Crew 12.", at 0 s | whisper.cpp |
| Speaking rate, dead air | 48 words a minute, 0 s | the transcript and ffmpeg's silence filter |
| Loudness | -14.2 LUFS | ffmpeg |
| Layout (Gemini) | `b_roll_voiceover` | the analysis schema |

<details>
<summary><b>Part of Gemini's analysis of the same clip</b></summary>

```json
{
  "hook": {
    "spoken": "Go Falcon, Go Dragon, and Godspeed Crew 12.",
    "visual": "Close-up of a SpaceX rocket igniting and lifting off from the tower at night amid heavy plumes of fire and smoke.",
    "time_to_point_s": 0
  },
  "structure": [
    { "start_s": 0, "label": "hook", "description": "Close-up perspective of the rocket lifting off past the tower amidst ignition flames and launch callout audio." },
    { "start_s": 5.3, "label": "result", "description": "Cut to a wide tracking view of the rocket climbing into the night sky with a blazing engine plume." }
  ],
  "weaknesses": [
    "Ends abruptly mid-ascent after 10 seconds",
    "Lacks speech captions for the launch control communications"
  ]
}
```

The full record, with every measure and the whole analysis, is in [`examples/launch-record.json`](examples/launch-record.json).

</details>

## Why it exists

This was built to support research on which short video formats work in a niche. When done manually, that means watching dozens of videos and writing notes that cannot be counted or compared later. Asking a model to "watch this video" on its own was not reliable either, since it would guess at timings and miss edits.

Because of this, the tool measures everything it can from the file itself (cuts, overlays, text, silence, loudness, faces) and only then asks the model to label the video, with the measured timeline given to it as the record to label against. From there, every result goes into one table that can be queried with plain SQL.

## How it works

For each video link or file:

```mermaid
---
config:
  flowchart:
    wrappingWidth: 180
---
flowchart LR
    A(["Link or file"]) ==> B["Fetch: yt-dlp"]
    B ==> C["Frames: ffmpeg"]
    B ==> D["Transcript: whisper.cpp"]
    B ==> E["Measures: grid, ffmpeg, Vision"]
    C & D & E ==> F{{"Analysis: Gemini"}}
    F ==> G[("SQLite + record.json")]

    classDef key stroke:#0969da,stroke-width:3px
    classDef out fill:#1a7f37,stroke:#1a7f37,color:#ffffff
    class F key
    class G out
```

1. Fetch. `yt-dlp` downloads the video at up to 720p with its views, likes, comments, caption and date (YouTube, Shorts, TikTok, X, and Instagram Reels when a cookies file is given). Local files are copied in and named by a hash of their bytes.
2. Frames. `ffmpeg` finds scene cuts and saves frames from the hook (0 to 3 seconds), just after each cut, and on an interval, plus one contact sheet image.
3. Transcript. `whisper.cpp` transcribes the audio locally.
4. Measures. A small greyscale stream of the video is read as a grid to find cuts, overlays and text popping in (`src/logic/visual.ts`), which catches the edits that full frame cut detection misses. `ffmpeg` also gives silences, loudness and first frame brightness. On a Mac, an optional helper (`vision/`) reads on-screen text and faces with Apple's Vision framework, which gives caption timing, text in the app's button area, face time and punch-ins.
5. Analysis. Gemini watches the video and fills in a fixed JSON schema (`src/logic/analysis.ts`): hook, layout, format, structure, proof, call to action, editing, audio and more. It is given the measured timeline and told to label against it, and any time it returns is kept inside the video's length.
6. Store. Everything goes into `data/videos.db` and `data/videos/<id>/record.json`.

The code is split so that everything that decides something is a pure function in `src/logic/` (no files, no network), and the steps that call `ffmpeg`, Whisper, Gemini or SQLite are thin wrappers around them in `src/`. That is what makes most of it testable without any of those tools installed.

```
src/
  mcp.ts         the MCP server (stdio) and its four tools
  cli.ts         the same pipeline from the shell
  digest.ts      the pipeline for one video
  fetch.ts       yt-dlp download and profile listing
  frames.ts      ffprobe, scene cuts, frames and the contact sheet
  transcribe.ts  whisper.cpp
  measure.ts     raw readings for the measures, and the optional vision helper
  gemini.ts      upload, retries, fallback model, clean up
  db.ts          SQLite store (node:sqlite), read-only query connection
  config.ts      settings and shared helpers
  logic/         pure functions: frame picking, metadata, transcript, measures,
                 visual changes, on-screen text and faces, the analysis schema, the record
vision/          optional macOS helper (Swift, Apple Vision)
test/            node:test suites
examples/        a sample clip, its contact sheet and its record
```

## Setup

Requirements: Node 22.18 or newer (it runs the TypeScript directly, and uses the built-in `node:sqlite`, whose experimental warning the scripts hide with `--no-warnings`), `ffmpeg`, `yt-dlp` and `whisper-cpp`. On a Mac:

```bash
brew install ffmpeg yt-dlp whisper-cpp
npm ci
```

Download a Whisper model into `models/` (about 570 MB), or point `WHISPER_MODEL` at one you already have:

```bash
mkdir -p models
curl -L -o models/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

Copy `.env.example` to `.env` and add a Gemini API key. Without a key, everything except the analysis still runs (the Whisper model is still needed for videos with sound).

Optional, on a Mac: `sh vision/build.sh` builds the text and face helper (needs the Xcode command line tools). Without it, the vision measures are left empty.

## Use it

As an MCP server, for example in Claude Code:

```bash
claude mcp add video-analyzer -- node --no-warnings /path/to/video-analyzer/src/mcp.ts
```

The tools:

| Tool | What it does |
|---|---|
| `video_analyze` | one to 25 links or file paths, with an optional `study` label to group a batch |
| `video_sample_creator` | a creator's recent or top videos from a profile link, and optionally analyzes them |
| `video_query` | read-only SQL over everything analyzed so far |
| `video_get` | one full record |

From the shell:

```bash
npm run analyze -- analyze <url|file>... [--study name] [--force] [--no-gemini] [--analyse-local]
npm run analyze -- sample <profile-url> [--count 10] [--sort recent|views] [--max-age-days 365] [--analyze] [--study name]
npm run analyze -- query "select format, count(*), avg(views) from videos group by format"
npm run analyze -- show <id>
```

To try it on the included clip with no Gemini key (the Whisper model is needed, since the clip has sound):

```bash
npm run analyze -- analyze examples/launch.mp4
```

It writes a record like `examples/launch-record.json` (that one was made with the vision helper built and a Gemini key, with `--analyse-local`, so it includes the full analysis).

## What I measured

- The tool has analyzed 627 videos on my own machine since October 2026, 107 of them with the full Gemini analysis.
- The local steps (frames, transcript, measures and on-screen text) take about 3.6 seconds for the 10 second example clip on an Apple silicon Mac. With Gemini, a short video takes about a minute, most of it upload and processing.
- The visual change measure was tuned by eye against ten Shorts and TikToks, and its rules are pinned by synthetic tests (a still shot finds nothing, a slide counts as an overlay, someone walking through the shot is not an edit). It reports a change up to 0.2 seconds before it happens, because its window starts on the frame before the jump.
- It has a known weak spot, which the example clip shows: the hard cut from the close-up to the wide shot at 5.5 seconds is logged as an overlay at 5.3, not a cut. The close-up is full of moving smoke, so most of the frame is never steady before the jump, and the measure only counts cells that were. ffmpeg's scene detection does catch that cut (`cut_times_s` in the record), but the record's `cuts` column takes the visual measure's count, so it shows 0. A cut out of a busy, moving shot can be undercounted this way, and the two detectors disagreeing is the sign to look at the frames. Gemini's analysis in the same record labels it correctly, as a cut to the wide shot at 5.3 seconds.

## Tests

```bash
npm test
npm run typecheck
```

41 tests, using Node's built-in test runner. They cover the pure logic, Gemini's retries and fallback with a fake client (no key, no network), a full run on a video that `ffmpeg` generates during the test (skipped if `ffmpeg` is missing), and the MCP server itself, started over stdio the way a client would.

## Notes

- Local files are never sent to Gemini unless `analyse_local` (or `--analyse-local`) is set.
- Gemini's free tier may use what it is sent to improve Google's products, so only public videos should go to it on that tier.
- The upload on Gemini's side is deleted after each analysis, whether it worked or not.
- YouTube sometimes refuses downloads with a "confirm you're not a bot" check, depending on the network; the analysis then fails for that video with yt-dlp's message, and the rest of the batch carries on.
- Cookies, when given, are only ever sent to Instagram links. Instagram's terms do not allow automated collection, so keep any use to small research volumes.
- The query tool opens the database read-only, so an agent can explore the data but cannot change it.

## Licence

MIT
