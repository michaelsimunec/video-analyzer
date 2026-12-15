// The pure logic: frame picking, metadata, transcript, measures and the stored record.
// No network, no ffmpeg, no model. All names and numbers are made up.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clampAnalysisTimes, measuredContext, ANALYSIS_SCHEMA } from "../src/logic/analysis.ts";
import { dedupeCuts, pickMoments } from "../src/logic/frames.ts";
import { buildMeasures, durationBucket, parseLoudness, parseSilence } from "../src/logic/measures.ts";
import { aspectOf, chooseSample, listedVideos, metaFromInfo, parseProbe, tiktokDate } from "../src/logic/metadata.ts";
import { buildRecord, RECORD_COLUMNS } from "../src/logic/record.ts";
import { hookSpoken, parseWhisperJson, speakingRate } from "../src/logic/transcript.ts";

/** A TikTok-style id that encodes the given posting time in its top 32 bits. */
const tiktokId = (iso: string) => String((BigInt(Date.parse(iso) / 1000) << 32n) + 12345n);

describe("frames", () => {
  it("counts a fade once and ignores the first half second", () => {
    assert.deepEqual(dedupeCuts([0.06, 0.1, 0.27, 3.86, 3.9, 5.23]), [3.86, 5.23]);
  });

  it("takes the hook, the frame after each cut, and fills a still video on an interval", () => {
    const m = pickMoments(13, [3.86, 5.23]);
    assert.deepEqual(m.filter((x) => x.reason === "hook").map((x) => x.atS), [0.2, 1, 2, 3]);
    assert.deepEqual(m.filter((x) => x.reason === "cut").map((x) => x.atS), [4.01, 5.38]);
    assert.ok(pickMoments(120, []).some((x) => x.reason === "interval"));
  });

  it("never takes more than the cap, however many cuts", () => {
    const cuts = Array.from({ length: 200 }, (_, i) => i * 3 + 4);
    assert.ok(pickMoments(600, cuts).length <= 36);
  });
});

describe("metadata", () => {
  it("reads yt-dlp's metadata", () => {
    const m = metaFromInfo(
      { id: "abc", extractor_key: "Youtube", uploader: "Example Kitchen", view_count: 52690, upload_date: "20260901", timestamp: 1788220800 },
      "https://www.youtube.com/shorts/abc",
    );
    assert.equal(m.id, "youtube_abc");
    assert.equal(m.platform, "youtube");
    assert.equal(m.creator, "Example Kitchen");
    assert.equal(m.views, 52690);
    assert.equal(m.posted_at, "2026-09-01T00:00:00.000Z");
    assert.equal(m.likes, null);
  });

  it("reads a TikTok's posting date from its id", () => {
    assert.equal(tiktokDate(`https://www.tiktok.com/@example/video/${tiktokId("2026-03-14T12:00:00Z")}`), "20260314");
    assert.equal(tiktokDate("https://www.youtube.com/watch?v=abc"), null);
  });

  it("walks nested listings, turns bare ids into links, and drops old posts", () => {
    const listed = listedVideos({
      entries: [
        { _type: "playlist", entries: [{ url: "aaaaaaaaaaa", view_count: 5, upload_date: "20260901" }] },
        { url: `https://www.tiktok.com/@example/video/${tiktokId("2024-01-01T00:00:00Z")}`, view_count: 8_200_000 },
      ],
    });
    assert.equal(listed[0]?.url, "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    assert.equal(listed[1]?.upload_date, "20240101");
    const picked = chooseSample(listed, 5, "views", 365, new Date("2026-10-21T00:00:00Z"));
    assert.deepEqual(picked.map((p) => p.views), [5]);
  });

  it("reads ffprobe output and names the aspect", () => {
    const p = parseProbe({ format: { duration: "12.5" }, streams: [{ codec_type: "video", width: 1080, height: 1920 }, { codec_type: "audio" }] });
    assert.deepEqual(p, { durationS: 12.5, width: 1080, height: 1920, hasAudio: true });
    assert.equal(aspectOf(1080, 1920), "vertical");
    assert.equal(aspectOf(1920, 1080), "horizontal");
    assert.equal(aspectOf(1000, 1050), "square");
  });
});

describe("transcript", () => {
  it("reads whisper's json without its markers", () => {
    const s = parseWhisperJson({ transcription: [{ offsets: { from: 0, to: 1000 }, text: " Hi." }, { offsets: { from: 1000, to: 2000 }, text: " [Music]" }] });
    assert.deepEqual(s, [{ startS: 0, endS: 1, text: "Hi." }]);
    assert.equal(hookSpoken(s), "Hi.");
  });

  it("measures the speaking rate in ten second windows", () => {
    const r = speakingRate(
      [
        { startS: 0, endS: 5, text: "one two three four five six seven eight nine ten" },
        { startS: 12, endS: 15, text: "a b c d e" },
      ],
      20,
    );
    assert.deepEqual(r, { mean: 45, sd: 15 });
  });
});

describe("measures", () => {
  it("reads silences, including one still open at the end", () => {
    assert.deepEqual(parseSilence("silence_start: 0\nsilence_end: 0.8 | silence_duration: 0.8\nsilence_start: 9.5\n", 10), [
      { start: 0, end: 0.8 },
      { start: 9.5, end: 10 },
    ]);
  });

  it("reads loudness and bins lengths", () => {
    assert.equal(parseLoudness("  I:   -23.1 LUFS"), -23.1);
    assert.equal(parseLoudness(""), null);
    assert.deepEqual([10, 29, 59, 75, 180, 200].map(durationBucket), ["under_15s", "15_30s", "45_60s", "60_90s", "90_180s", "over_180s"]);
  });

  it("builds the measures from raw readings", () => {
    const m = buildMeasures({
      durationS: 10,
      hasAudio: true,
      segments: [{ startS: 0.4, endS: 2, text: "watch this trick" }],
      visual: { cuts: 1, overlays: 0, text_pops: 1, per_min: 12, longest_static_s: 5, first_change_s: 2.1, events: [{ at: 2.1, kind: "text" }, { at: 5, kind: "cut" }] },
      silenceText: "silence_start: 8\nsilence_end: 10",
      loudnessText: "    I:   -14.0 LUFS",
      firstFrameText: "lavfi.signalstats.YAVG=12.4",
      views: 1000,
      likes: 50,
      comments: 5,
      followers: 2000,
    });
    assert.equal(m.visual?.events, "t2.1 c5");
    assert.equal(m.audio.first_word_s, 0.4);
    assert.equal(m.audio.dead_air_s, 2);
    assert.equal(m.audio.silence_share, 0.2);
    assert.equal(m.audio.loudness_lufs, -14);
    assert.deepEqual(m.first_frame, { brightness: 12, dark: true });
    assert.equal(m.hook_word_count, 3);
    assert.equal(m.engagement.likes_per_view, 0.05);
    assert.equal(m.vision, null);
  });
});

describe("analysis", () => {
  it("keeps the model's times inside the video and leaves -1 alone", () => {
    const a = clampAnalysisTimes({ cta: { at_s: 75 }, story: { payoff_at_s: -1, rehooks: [{ at_s: 12.34 }] }, people: { face_share_pct: 90 } }, 60);
    assert.deepEqual(a, { cta: { at_s: 60 }, story: { payoff_at_s: -1, rehooks: [{ at_s: 12.3 }] }, people: { face_share_pct: 90 } });
  });

  it("gives the model the measured timeline", () => {
    const text = measuredContext(10, null, [{ startS: 0.5, endS: 2, text: "Hello there" }]);
    assert.match(text, /Duration: 10 s/);
    assert.match(text, /\[0\.5\] Hello there/);
  });

  it("asks for every field it defines", () => {
    const schema = ANALYSIS_SCHEMA as { properties: Record<string, unknown>; required: string[] };
    assert.deepEqual(schema.required, Object.keys(schema.properties));
  });
});

describe("record", () => {
  it("fills every column of the table, and nothing else", () => {
    const row = buildRecord({
      meta: metaFromInfo({ id: "x", extractor_key: "TikTok", view_count: 100 }, "https://www.tiktok.com/@example/video/1"),
      probe: { durationS: 30, width: 1080, height: 1920, hasAudio: false },
      cuts: [3, 9, 15],
      segments: [],
      measures: null,
      analysis: { layout: { primary: "face_to_camera" }, hook: { type: "question" } },
      model: "test-model",
      analysed: "yes",
      error: null,
      sheet: null,
      dir: "/tmp/x",
      digestedAt: "2026-12-15T00:00:00.000Z",
    });
    assert.deepEqual(Object.keys(row).sort(), Object.keys(RECORD_COLUMNS).sort());
    assert.equal(row.cuts_per_min, 6);
    assert.equal(row.aspect, "vertical");
    assert.equal(row.layout, "face_to_camera");
  });
});
