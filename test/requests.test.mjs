import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { closeRequest, listWaiting, openRequest } from "../requests.mjs";

const session = "sample";
const open = (fields) => openRequest({ app: "claude-code", session, kind: "permission", tool: "Bash", need: "May I run the checks?", ...fields });
const at = (ms) => new Date(ms).toISOString();
const save = (path, rows, timestamp) => {
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  utimesSync(path, timestamp / 1000, timestamp / 1000);
};

test("a growing Claude transcript only closes a permission after clear progress", () => {
  const path = join(DATA, "claude.jsonl");
  const row = open({ transcript: path, callId: "shell" });
  const t = Date.parse(row.t);
  const tool = (id, name) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name }] } });
  const result = (id) => ({ type: "user", timestamp: at(t + 1000), message: { content: [{ type: "tool_result", tool_use_id: id }] } });
  const before = [tool("shell", "Bash"), tool("edit", "Edit"), result("edit"), { type: "progress", timestamp: at(t + 2000) }];
  save(path, before, t + 2000);
  assert.deepEqual(listWaiting().map((r) => r.id), [row.id]);
  save(path, [...before, result("shell")], t + 3000);
  assert.deepEqual(listWaiting(), []);
});

test("Codex task completion closes approval but leaves a Stop question waiting", () => {
  const path = join(DATA, "codex.jsonl");
  const permission = open({ app: "codex", tool: null, transcript: path });
  const question = open({ app: "codex", session: "another", kind: "text", tool: null, transcript: path });
  const t = Date.parse(question.t);
  const complete = { type: "event_msg", timestamp: at(t + 1000), payload: { type: "task_complete" } };
  save(path, [complete], t + 1000);
  assert.deepEqual(listWaiting().map((r) => r.id), [question.id]);
  const next = { type: "event_msg", timestamp: at(t + 2000), payload: { type: "task_started" } };
  save(path, [complete, next], t + 2000);
  assert.deepEqual(listWaiting(), []);
  assert.ok(permission);
});

test("request listing tolerates a missing transcript, expired rows and stale temp files", () => {
  const missing = open({ transcript: join(DATA, "missing.jsonl") });
  const empty = join(DATA, "empty.jsonl");
  writeFileSync(empty, "");
  const gone = open({ transcript: empty });
  rmSync(empty);
  const expired = open({ transcript: null });
  const file = (id) => join(DATA, "requests", `${id}.json`);
  writeFileSync(file(expired.id), JSON.stringify({ ...expired, t: at(Date.now() - 13 * 3600_000) }));
  writeFileSync(join(DATA, "requests", "abandoned.json.tmp"), "{");
  writeFileSync(join(DATA, "requests", "broken.json"), "{");
  assert.deepEqual(listWaiting().map((row) => row.id), [missing.id]);
  for (const row of [expired, gone]) assert.throws(() => readFileSync(file(row.id)), { code: "ENOENT" });
  assert.equal(open({ session: "CON" }), null);
  closeRequest(session);
});


test("request follows the native call ID through a large result", () => {
  const path = join(DATA, "append.jsonl");
  const tool = (id) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash" }] } });
  const result = (id, content = "") => ({ type: "user", timestamp: at(Date.now() + 1000), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
  const append = (...entries) => appendFileSync(path, entries.map((row) => JSON.stringify(row)).join("\n") + "\n");
  save(path, [tool("abandoned"), tool("earlier"), tool("current"), tool("answered"), result("answered")], Date.now() - 1000);
  const row = open({ transcript: path, callId: "current" });
  append(result("earlier"));
  assert.deepEqual(listWaiting().map((r) => r.id), [row.id]);
  append(result("current", "x".repeat(1_100_000)));
  utimesSync(path, 1, 1);
  assert.deepEqual(listWaiting(), []);
});

test("request follows a line split at the opening offset and reads past oversized records", () => {
  const path = join(DATA, "split.jsonl");
  const progress = JSON.stringify({ type: "progress", text: "x".repeat(3_000_000) });
  writeFileSync(path, progress.slice(0, 1000));
  const row = open({ transcript: path, kind: "text", tool: null });
  appendFileSync(path, progress.slice(1000) + "\n");
  appendFileSync(path, JSON.stringify({ type: "progress" }) + "\n");
  assert.deepEqual(listWaiting().map((r) => r.id), [row.id]);
  appendFileSync(path, JSON.stringify({ type: "user", timestamp: at(Date.now() + 1000), message: { content: "Yes." } }) + "\n");
  assert.deepEqual(listWaiting(), []);
  const call = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "split", name: "Bash" }] } });
  writeFileSync(path, call.slice(0, -2));
  open({ transcript: path, callId: "split" });
  appendFileSync(path, call.slice(-2) + "\n" + JSON.stringify({
    type: "user", timestamp: at(Date.now() + 1000), message: { content: [{ type: "tool_result", tool_use_id: "split" }] },
  }) + "\n");
  assert.deepEqual(listWaiting(), []);
});
