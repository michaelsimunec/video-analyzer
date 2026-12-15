// Starts the real MCP server over stdio, as a client like Claude Code would, and checks the
// handshake, the tool list and one read-only query. No network, no key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, it } from "node:test";

const server = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "..", "src", "mcp.ts")], {
  env: { ...process.env, VIDEO_DIGEST_DATA: join(mkdtempSync(join(tmpdir(), "video-digest-mcp-")), "data"), GEMINI_API_KEY: "" },
  stdio: ["pipe", "pipe", "ignore"],
});
const replies = new Map<number, (msg: Record<string, unknown>) => void>();
createInterface({ input: server.stdout }).on("line", (line) => {
  const msg = JSON.parse(line) as { id?: number };
  if (msg.id !== undefined) replies.get(msg.id)?.(msg);
});

let nextId = 1;
/** Sends one JSON-RPC request and waits for its answer. */
function request(method: string, params: object = {}): Promise<Record<string, any>> {
  const id = nextId++;
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return new Promise((resolve) => replies.set(id, resolve));
}

after(() => server.kill());

describe("MCP server", () => {
  it("completes the handshake and lists the four tools", async () => {
    const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init["result"].serverInfo.name, "video-digest");
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

    const list = await request("tools/list");
    const names = list["result"].tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ["video_digest", "video_get", "video_query", "video_sample_creator"]);
  });

  it("answers a read-only query and refuses a write", async () => {
    const ok = await request("tools/call", { name: "video_query", arguments: { sql: "select count(*) as n from videos" } });
    assert.deepEqual(JSON.parse(ok["result"].content[0].text), [{ n: 0 }]);

    const refused = await request("tools/call", { name: "video_query", arguments: { sql: "drop table videos" } });
    assert.equal(refused["result"].isError, true);
  });
});
