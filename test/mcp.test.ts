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
  env: { ...process.env, VIDEO_ANALYZER_DATA: join(mkdtempSync(join(tmpdir(), "video-analyzer-mcp-")), "data"), GEMINI_API_KEY: "" },
  stdio: ["pipe", "pipe", "ignore"],
});
type Pending = { resolve: (msg: Record<string, any>) => void; reject: (e: Error) => void };
const pending = new Map<number, Pending>();
createInterface({ input: server.stdout }).on("line", (line) => {
  let msg: { id?: number };
  try {
    msg = JSON.parse(line) as { id?: number };
  } catch {
    return; // stdout is reserved for the protocol, but a stray line should fail a request, not the run
  }
  if (msg.id !== undefined) pending.get(msg.id)?.resolve(msg);
});
// If the server dies, fail every waiting request at once instead of hanging.
server.on("exit", (code) => {
  for (const p of pending.values()) p.reject(new Error(`MCP server exited with code ${code}`));
});

let nextId = 1;
/** Sends one JSON-RPC request and waits for its answer, for at most ten seconds. */
function request(method: string, params: object = {}): Promise<Record<string, any>> {
  const id = nextId++;
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${method} within 10 s`)), 10_000);
    pending.set(id, {
      resolve: (msg) => (clearTimeout(timer), resolve(msg)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    });
  });
}

after(() => {
  server.stdin.end();
  server.kill();
});

describe("MCP server", () => {
  it("completes the handshake and lists the four tools", async () => {
    const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init["result"].serverInfo.name, "video-analyzer");
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

    const list = await request("tools/list");
    const names = list["result"].tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ["video_analyze", "video_get", "video_query", "video_sample_creator"]);
  });

  it("answers a read-only query and refuses a write", async () => {
    const ok = await request("tools/call", { name: "video_query", arguments: { sql: "select count(*) as n from videos" } });
    assert.deepEqual(JSON.parse(ok["result"].content[0].text), [{ n: 0 }]);

    const refused = await request("tools/call", { name: "video_query", arguments: { sql: "drop table videos" } });
    assert.equal(refused["result"].isError, true);
  });
});
