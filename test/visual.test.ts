// The visual change measure on synthetic frames: what must count as an edit and what must not.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VISUAL_FPS, VISUAL_H, VISUAL_W, visualChanges } from "../src/logic/visual.ts";

/** `seconds` of greyscale frames, painted by a function of (time in seconds, x, y). */
function clip(seconds: number, paint: (t: number, x: number, y: number) => number): Uint8Array {
  const n = Math.round(seconds * VISUAL_FPS);
  const size = VISUAL_W * VISUAL_H;
  const out = new Uint8Array(n * size);
  for (let f = 0; f < n; f++)
    for (let y = 0; y < VISUAL_H; y++) for (let x = 0; x < VISUAL_W; x++) out[f * size + y * VISUAL_W + x] = paint(f / VISUAL_FPS, x, y);
  return out;
}

describe("visualChanges", () => {
  it("finds nothing in a still shot", () => {
    const r = visualChanges(clip(10, () => 90));
    assert.deepEqual(r.events, []);
    assert.equal(r.longest_static_s, 10);
    assert.equal(r.first_change_s, null);
  });

  it("counts a slide popping in over the top third as an overlay, and its exit too", () => {
    const r = visualChanges(clip(12, (t, _x, y) => (t >= 3 && t < 8 && y < 24 ? 230 : 60)));
    assert.equal(r.overlays, 2);
    assert.equal(r.cuts, 0);
    assert.ok(r.events[0]!.at > 2.5 && r.events[0]!.at < 3.3);
  });

  it("counts a hard cut once", () => {
    const r = visualChanges(clip(10, (t, x) => (t < 5 ? 40 + x : 200 - x)));
    assert.equal(r.cuts, 1);
    assert.equal(r.overlays + r.text_pops, 0);
  });

  it("does not count someone walking across the shot", () => {
    // A dark block 8 px wide drifting left to right at 6 px a second.
    const r = visualChanges(clip(10, (t, x) => (x >= t * 6 - 4 && x < t * 6 + 4 ? 20 : 180)));
    assert.deepEqual(r.events, []);
  });

  it("reads a line of text appearing as a text pop", () => {
    const r = visualChanges(clip(10, (t, _x, y) => (t >= 4 && y >= 40 && y < 48 ? 250 : 70)));
    assert.equal(r.text_pops, 1);
    assert.equal(r.per_min, 6);
  });
});
