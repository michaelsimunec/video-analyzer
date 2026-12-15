// A stand-in for the Gemini client: records what it was asked and answers from a script, so the
// retry, fallback and clean-up rules can be tested with no key and no network.
import type { GeminiClient } from "../src/gemini.ts";

export interface FakeGemini {
  client: GeminiClient;
  models: string[];
  uploads: number;
  deleted: number;
  prompts: string[];
}

/** Each call to generateContent takes the next answer: an object to return, or an Error to throw. */
export function fakeGemini(answers: (object | Error)[]): FakeGemini {
  const fake: FakeGemini = { client: undefined as never, models: [], uploads: 0, deleted: 0, prompts: [] };
  const files = {
    upload: async () => {
      fake.uploads++;
      return { name: `files/${fake.uploads}`, uri: "https://example.invalid/file", mimeType: "video/mp4", state: "ACTIVE" };
    },
    get: async () => ({ state: "ACTIVE" }),
    delete: async () => {
      fake.deleted++;
    },
  };
  const models = {
    generateContent: async (req: { model: string; contents: { parts: { text?: string }[] }[] }) => {
      fake.models.push(req.model);
      fake.prompts.push(req.contents[0]!.parts.map((p) => p.text ?? "").join(""));
      const next = answers.shift();
      if (!next) throw new Error("fake Gemini ran out of answers");
      if (next instanceof Error) throw next;
      return { text: JSON.stringify(next), usageMetadata: { totalTokenCount: 1234 } };
    },
  };
  fake.client = { files, models } as unknown as GeminiClient;
  return fake;
}
