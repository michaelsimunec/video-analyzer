// The whole pipeline on a generated video: ffmpeg makes an 8 second vertical clip with one hard
// cut, and the run goes through frames, measures, a fake Gemini and the database. Needs ffmpeg
// (skipped without it); no network, no key, no Whisper (the clip is silent).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { fakeGemini } from "./fake-gemini.ts";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// Point the data folder at a temporary one before the modules read their settings.
const work = mkdtempSync(join(tmpdir(), "video-analyzer-test-"));
process.env["VIDEO_ANALYZER_DATA"] = join(work, "data");
process.env["VIDEO_ANALYZER_VISION"] = join(work, "no-vision-helper");
// An empty key (rather than none) also stops a real .env from filling one in.
process.env["GEMINI_API_KEY"] = "";
const { digest } = await import("../src/digest.ts");
const db = await import("../src/db.ts");

const clip = join(work, "clip.mp4");

describe("digest, end to end", { skip: !hasFfmpeg && "ffmpeg not installed" }, () => {
  before(() => {
    // 4 s of bright grey, then 4 s of dark grey: one hard cut at 4 s.
    execFileSync("ffmpeg", [
      "-y", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=0xC8C8C8:s=360x640:d=4:r=30",
      "-f", "lavfi", "-i", "color=c=0x202020:s=360x640:d=4:r=30",
      "-filter_complex", "concat=n=2:v=1", "-pix_fmt", "yuv420p", clip,
    ]);
  });

  it("keeps a local file private: measured and stored, never sent to the model", async () => {
    const fake = fakeGemini([]);
    const r = await digest(clip, { geminiClient: fake.client, study: "test-run" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.analysed, "private");
    assert.equal(fake.uploads, 0);

    const row = db.get(r.id!)!;
    assert.equal(row.cuts, 1);
    assert.equal(row.aspect, "vertical");
    assert.equal(row.duration_bucket, "under_15s");
    assert.ok(existsSync(String(row.sheet)), "contact sheet saved");
    assert.deepEqual(db.query("select video_id from study_videos where study = 'test-run'").map((x) => x["video_id"]), [r.id]);
  });

  it("analyses it when asked, grounds the model in the measured cut, and clamps its times", async () => {
    const fake = fakeGemini([{ summary: "Two flat shots.", layout: { primary: "other" }, cta: { at_s: 99 } }]);
    const r = await digest(clip, { geminiClient: fake.client, analyseLocal: true });
    assert.equal(r.analysed, "yes");
    // The cut is at 4 s; the measure reports a change from the frame its window starts on, so up to 0.2 s early.
    const cutAt = Number(/at seconds: c([\d.]+)/.exec(fake.prompts[0]!)?.[1]);
    assert.ok(cutAt >= 3.8 && cutAt <= 4, `cut measured at ${cutAt}`);
    assert.match(fake.prompts[0]!, /First spoken word at: no speech\n/);

    const record = JSON.parse(readFileSync(r.record!, "utf8"));
    assert.equal(record.analysis.cta.at_s, 8, "a time past the end is pulled back to the end");
    assert.equal(record.layout, "other");
  });

  it("answers from the dataset the second time", async () => {
    const fake = fakeGemini([]);
    const r = await digest(clip, { geminiClient: fake.client, analyseLocal: true });
    assert.equal(r.cached, true);
    assert.equal(fake.uploads, 0);
  });

  it("keeps the stored analysis when a redo skips the model", async () => {
    const r = await digest(clip, { force: true, skipGemini: true });
    assert.equal(r.analysed, "yes");
    assert.equal(JSON.parse(String(db.get(r.id!)!.analysis)).summary, "Two flat shots.");
  });

  it("refuses anything but a read in the query tool", () => {
    assert.throws(() => db.query("delete from videos"), /Only SELECT/);
    // The read-only connection stops writes even when they hide behind a SELECT check.
    assert.throws(() => db.query("with x as (select 1) delete from videos"));
  });

  it("reports a missing file as a failed digest, not a crash", async () => {
    const r = await digest(join(work, "missing.mp4"));
    assert.equal(r.ok, false);
    assert.match(r.error!, /No such file/);
  });
});

describe("digestMany", { skip: !hasFfmpeg && "ffmpeg not installed" }, () => {
  it("digests a repeated input once and answers in the order asked", async () => {
    const { digestMany } = await import("../src/digest.ts");
    const missing = join(work, "also-missing.mp4");
    const r = await digestMany([clip, missing, clip]);
    assert.deepEqual(r.map((x) => x.input), [clip, missing]);
    assert.equal(r[0]!.ok, true);
    assert.equal(r[1]!.ok, false);
  });
});
