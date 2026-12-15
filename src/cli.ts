// The command line: the same pipeline as the MCP server, for scripts and quick checks.
import { parseArgs } from "node:util";
import * as db from "./db.ts";
import { digestMany } from "./digest.ts";
import { sampleCreator } from "./fetch.ts";

const usage = `video-analyzer

  analyze <url|file>... [--study name] [--force] [--no-gemini] [--analyse-local]
  sample <profile-url> [--count 10] [--sort recent|views] [--max-age-days 365] [--analyze] [--study name]
  query "<SELECT ...>"
  show <id>`;

// A misspelled flag gets the usage, not a stack trace.
const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        study: { type: "string" },
        force: { type: "boolean", default: false },
        "no-gemini": { type: "boolean", default: false },
        "analyse-local": { type: "boolean", default: false },
        count: { type: "string", default: "10" },
        sort: { type: "string", default: "recent" },
        analyze: { type: "boolean", default: false },
        "max-age-days": { type: "string", default: "365" },
      },
    });
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${usage}`);
    process.exit(1);
  }
})();
const { positionals, values } = parsed;

const [command, ...args] = positionals;
const opts = { study: values.study, force: values.force, skipGemini: values["no-gemini"], analyseLocal: values["analyse-local"] };
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

/** Prints a short message and the usage, and exits, instead of a stack trace. */
function fail(message: string): never {
  console.error(`${message}\n\n${usage}`);
  process.exit(1);
}

/** A whole number of at least 1 from a flag, or a clear error. */
function positive(name: string, value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) fail(`--${name} must be a whole number of at least 1`);
  return n;
}

try {
  switch (command) {
    case "analyze":
      if (!args.length) fail("analyze needs at least one link or file");
      print(await digestMany(args, opts));
      break;
    case "sample": {
      if (!args[0]) fail("sample needs a profile, channel or playlist link");
      if (values.sort !== "recent" && values.sort !== "views") fail("--sort must be recent or views");
      const listed = await sampleCreator(args[0], positive("count", values.count), values.sort, positive("max-age-days", values["max-age-days"]));
      print(values.analyze ? await digestMany(listed.map((l) => l.url), opts) : listed);
      break;
    }
    case "query":
      if (!args.length) fail("query needs a SELECT statement");
      print(db.query(args.join(" ")));
      break;
    case "show":
      if (!args[0]) fail("show needs a video id");
      print(db.get(args[0]) ?? `No video ${args[0]}`);
      break;
    default:
      console.log(usage);
  }
} catch (e) {
  // Expected failures (a bad query, yt-dlp refusing a link) get one line, not a stack trace.
  console.error(`video-analyzer: ${(e as Error).message}`);
  process.exit(1);
}
