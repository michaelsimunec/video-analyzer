// The MCP server: four tools any MCP client (Claude Code, Claude Desktop, Cursor) can call.
// It talks over stdio only and opens no network port.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as db from "./db.ts";
import { digestMany } from "./digest.ts";
import { sampleCreator } from "./fetch.ts";

const server = new McpServer({ name: "video-analyzer", version: "1.0.0" });

const asText = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

// Options shared by the two tools that digest videos.
const digestOptions = {
  study: z.string().optional().describe("Label that groups this batch for later queries, e.g. 'cooking-shorts-2026-12'."),
  force: z.boolean().optional().describe("Redo videos already in the dataset."),
  skip_gemini: z.boolean().optional().describe("Only download, frames, cuts, measures and local transcript."),
};

server.registerTool(
  "video_analyze",
  {
    description:
      "Watch one or more videos (YouTube, Shorts, TikTok, Instagram Reels, X, or a local file path) and record what happens: " +
      "metrics, cuts and visual changes per minute, a local transcript, and a Gemini analysis of hook, layout, captions, structure, proof and call to action. " +
      "Returns a short summary per video with a contact sheet image path (read it to see the frames) and a record.json path with everything. " +
      "Local files are not sent to Gemini unless analyse_local is true. Takes about a minute per short video.",
    inputSchema: {
      inputs: z.array(z.string()).min(1).max(25).describe("URLs or local file paths."),
      ...digestOptions,
      analyse_local: z.boolean().optional().describe("Send a local file to Gemini too; off by default so private files stay on this machine."),
    },
  },
  async ({ inputs, study, force, skip_gemini, analyse_local }) =>
    asText(await digestMany(inputs, { study, force, skipGemini: skip_gemini, analyseLocal: analyse_local })),
);

server.registerTool(
  "video_sample_creator",
  {
    description:
      "List a creator's videos from a profile, channel or playlist URL (e.g. https://www.youtube.com/@name/shorts, " +
      "https://www.tiktok.com/@name), most recent or top by views among recent ones. Set digest to true to also digest them.",
    inputSchema: {
      profile_url: z.string(),
      count: z.number().int().min(1).max(50).default(10),
      sort: z.enum(["recent", "views"]).default("recent"),
      max_age_days: z.number().int().min(1).default(365).describe("Skip videos older than this when their date is known."),
      digest: z.boolean().default(false),
      ...digestOptions,
    },
  },
  async ({ profile_url, count, sort, max_age_days, digest, study, force, skip_gemini }) => {
    const listed = await sampleCreator(profile_url, count, sort, max_age_days);
    if (!digest) return asText(listed);
    return asText(await digestMany(listed.map((l) => l.url), { study, force, skipGemini: skip_gemini }));
  },
);

server.registerTool(
  "video_query",
  {
    description: `Run a read-only SQL query (SQLite) over every video analyzered so far.\n${db.SCHEMA_NOTE}`,
    inputSchema: { sql: z.string(), limit: z.number().int().min(1).max(1000).default(200) },
  },
  async ({ sql, limit }) => asText(db.query(sql, limit)),
);

server.registerTool(
  "video_get",
  {
    description: "Return the full stored record for one video id, including the measures and the Gemini analysis.",
    inputSchema: { id: z.string() },
  },
  async ({ id }) => {
    const row = db.get(id);
    if (!row) return asText(`No video ${id}`);
    const parse = (v: string | number | null) => (v ? JSON.parse(String(v)) : null);
    return asText({ ...row, measures: parse(row.measures), analysis: parse(row.analysis) });
  },
);

await server.connect(new StdioServerTransport());
