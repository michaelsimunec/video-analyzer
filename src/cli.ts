// The command line: the same pipeline as the MCP server, for scripts and quick checks.
import { parseArgs } from "node:util";
import * as db from "./db.ts";
import { digestMany } from "./digest.ts";
import { sampleCreator } from "./fetch.ts";

const usage = `video-digest

  digest <url|file>... [--study name] [--force] [--no-gemini] [--analyse-local]
  sample <profile-url> [--count 10] [--sort recent|views] [--max-age-days 365] [--digest] [--study name]
  query "<SELECT ...>"
  show <id>`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    study: { type: "string" },
    force: { type: "boolean", default: false },
    "no-gemini": { type: "boolean", default: false },
    "analyse-local": { type: "boolean", default: false },
    count: { type: "string", default: "10" },
    sort: { type: "string", default: "recent" },
    digest: { type: "boolean", default: false },
    "max-age-days": { type: "string", default: "365" },
  },
});

const [command, ...args] = positionals;
const opts = { study: values.study, force: values.force, skipGemini: values["no-gemini"], analyseLocal: values["analyse-local"] };
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

switch (command) {
  case "digest":
    if (!args.length) throw new Error(usage);
    print(await digestMany(args, opts));
    break;
  case "sample": {
    const sort = values.sort === "views" ? "views" : "recent";
    const listed = await sampleCreator(args[0] ?? "", Number(values.count), sort, Number(values["max-age-days"]));
    print(values.digest ? await digestMany(listed.map((l) => l.url), opts) : listed);
    break;
  }
  case "query":
    print(db.query(args.join(" ")));
    break;
  case "show":
    print(db.get(args[0] ?? "") ?? `No video ${args[0]}`);
    break;
  default:
    console.log(usage);
}
