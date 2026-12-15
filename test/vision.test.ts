// Reading on-screen text and faces: captions, titles, screen text, the safe zone, faces,
// punch-ins, and the post's sound. Frames are synthetic; names are made up.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { soundOf } from "../src/logic/metadata.ts";
import { readVision, visionFps, type VisionFrame } from "../src/logic/vision.ts";

const box = (s: string, y: number, h = 0.04, x = 0.2, w = 0.6) => ({ s, c: 0.9, x, y, w, h });

/** Frames every half second, each built by `at(t)`. */
function video(seconds: number, at: (t: number) => Partial<VisionFrame>): VisionFrame[] {
  const out: VisionFrame[] = [];
  for (let t = 0; t < seconds; t += 0.5) out.push({ t, text: [], faces: [], ...at(t) });
  return out;
}

describe("readVision", () => {
  it("finds the caption band, a title that stays, and the words a second", () => {
    const words = ["you", "can", "now", "cook", "this", "in", "five", "minutes", "with", "one", "pan", "today"];
    const frames = video(12, (t) => ({ text: [box("ONE PAN DINNER", 0.1, 0.05), box(words[Math.floor(t)]!, 0.62, 0.04)] }));
    const r = readVision(frames, 12);
    assert.equal(r.text.caption_y, 0.6);
    assert.equal(r.text.captions, true);
    assert.equal(r.text.lines.find((l) => l.text === "ONE PAN DINNER")?.kind, "title");
    assert.equal(r.text.lines.filter((l) => l.kind === "caption").length, 12);
    assert.ok(Math.abs(r.text.words_per_s! - 15 / 12) < 0.05);
    assert.match(r.text.first_frame_text, /ONE PAN DINNER/);
  });

  it("calls text in frames packed with small text screen content and leaves it out", () => {
    const ui = Array.from({ length: 12 }, (_, i) => box(`menu item ${i}`, 0.2 + i * 0.03, 0.015));
    const r = readVision(video(10, () => ({ text: [...ui, box("Settings panel", 0.15, 0.03)] })), 10);
    assert.equal(r.text.screen_text_share, 1);
    assert.deepEqual(r.text.lines, []);
    assert.equal(r.text.words_per_s, 0);
  });

  it("flags text where the app's buttons sit", () => {
    const r = readVision(video(6, () => ({ text: [box("COMMENT RECIPE", 0.85, 0.05), box("Top line", 0.2, 0.05, 0.2, 0.5)] })), 6);
    assert.equal(r.text.safe_zone_hits, 1);
    assert.equal(r.text.safe_zone_share, 0.5);
    assert.deepEqual(r.text.safe_zone_examples, ["COMMENT RECIPE"]);
  });

  it("measures faces, facing the camera, and a punch-in with no cut", () => {
    const frames = video(10, (t) => ({
      faces: t < 2 ? [] : [{ x: 0.35, y: 0.3, w: t >= 6 ? 0.4 : 0.3, h: t >= 6 ? 0.4 : 0.3, yaw: t < 8 ? 2 : 40, pitch: 0 }],
    }));
    const r = readVision(frames, 10);
    assert.equal(r.faces.first_face_s, 2);
    assert.equal(r.faces.share, 0.8);
    assert.equal(r.faces.facing_camera_share, 0.75);
    assert.equal(r.faces.punch_ins, 1);
    // The same growth right at a cut is a new shot, not a zoom.
    assert.equal(readVision(frames, 10, [6]).faces.punch_ins, 0);
  });

  it("reads frames densely for short videos and caps long ones", () => {
    assert.equal(visionFps(45), 2);
    assert.equal(visionFps(150), 1);
    assert.equal(visionFps(1800), 0.1);
  });
});

describe("soundOf", () => {
  it("tells the creator's own sound from a named track", () => {
    assert.deepEqual(soundOf({ track: "original sound - examplechef", artist: "examplechef", uploader: "examplechef" }), {
      name: "original sound - examplechef - examplechef",
      original: true,
    });
    assert.deepEqual(soundOf({ track: "Made Up Song", artist: "Some Band", uploader: "someone" }), { name: "Made Up Song - Some Band", original: false });
    assert.deepEqual(soundOf({ title: "x" }), { name: null, original: null });
  });
});
