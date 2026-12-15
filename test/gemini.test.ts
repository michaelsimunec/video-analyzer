// Retries, the fallback model, and always deleting the upload. Uses a fake client.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyseVideo, isBusy, withRetry } from "../src/gemini.ts";
import { fakeGemini } from "./fake-gemini.ts";

const busy = () => new Error("503 UNAVAILABLE: high demand");
const opts = (client: unknown) => ({ apiKey: "", fps: 2, client: client as never, retryDelays: [0, 0] });

describe("withRetry", () => {
  it("retries a busy answer and gives up on any other error at once", async () => {
    let calls = 0;
    assert.equal(await withRetry(async () => (++calls < 3 ? Promise.reject(busy()) : "done"), [0, 0]), "done");
    assert.equal(calls, 3);

    calls = 0;
    await assert.rejects(withRetry(async () => { calls++; throw new Error("400 bad request"); }, [0, 0]), /400/);
    assert.equal(calls, 1);
  });

  it("knows busy from wrong", () => {
    assert.ok(isBusy(new Error("429 RESOURCE_EXHAUSTED")));
    assert.ok(!isBusy(new Error("invalid schema")));
  });
});

describe("analyseVideo", () => {
  it("returns the analysis, sends the prompt with the context, and deletes the upload", async () => {
    const fake = fakeGemini([{ summary: "A one pan dinner in three steps." }]);
    const r = await analyseVideo("video.mp4", "Title: Dinner", opts(fake.client));
    assert.equal(r.analysis.summary, "A one pan dinner in three steps.");
    assert.equal(r.tokens, 1234);
    assert.match(fake.prompts[0]!, /Context from the post:\nTitle: Dinner/);
    assert.equal(fake.deleted, fake.uploads);
  });

  it("tries the fallback model once when the main one stays busy", async () => {
    const fake = fakeGemini([busy(), busy(), busy(), { summary: "ok" }]);
    const r = await analyseVideo("video.mp4", "", opts(fake.client));
    assert.equal(new Set(fake.models).size, 2);
    assert.equal(r.model, fake.models.at(-1));
    assert.equal(fake.deleted, 2);
  });

  it("does not fall back on a real error, and still deletes the upload", async () => {
    const fake = fakeGemini([new Error("400 invalid argument")]);
    await assert.rejects(analyseVideo("video.mp4", "", opts(fake.client)), /400/);
    assert.equal(fake.models.length, 1);
    assert.equal(fake.deleted, 1);
  });
});
