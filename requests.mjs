import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DATA } from "./paths.mjs";

const DIR = join(DATA, "requests");
const SESSION = /^[\w-]{1,128}$/;
const TTL = 12 * 60 * 60 * 1000;

function files() {
  try { return readdirSync(DIR).filter((file) => file.endsWith(".json")); } catch { return []; }
}

function remove(file) {
  try { rmSync(file, { force: true }); } catch {}
}

function retire(file) {
  remove(file);
  remove(`${file}.reminded`);
}

export function claimReminder(id) {
  if (!/^[\w-]{1,128}\.[0-9a-f-]{36}$/.test(id)) return false;
  const file = join(DIR, `${id}.json`);
  try {
    writeFileSync(`${file}.reminded`, "", { flag: "wx", mode: 0o600 });
    if (statSync(file, { throwIfNoEntry: false })) return true;
    remove(`${file}.reminded`);
  } catch {}
  return false;
}

// need is already sanitized by say.mjs. Never pass tool_input here.
export function openRequest({ app, session, project = null, title = null, kind, tool = null, need, transcript = null }) {
  if (typeof session !== "string" || !SESSION.test(session)) return null;
  const id = `${session}.${randomUUID()}`;
  const file = join(DIR, `${id}.json`);
  const row = { v: 1, id, t: new Date().toISOString(), app, session, project, title, kind, tool, need,
    transcript: typeof transcript === "string" && isAbsolute(transcript) ? transcript : null, status: "waiting" };
  try {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(row), { mode: 0o600, flag: "wx" });
    renameSync(`${file}.tmp`, file);
    return row;
  } catch {
    remove(`${file}.tmp`);
    return null;
  }
}

export function closeRequest(idOrSession) {
  if (typeof idOrSession !== "string") return;
  if (/^[\w-]{1,128}\.[0-9a-f-]{36}$/.test(idOrSession)) retire(join(DIR, `${idOrSession}.json`));
  else if (SESSION.test(idOrSession)) {
    for (const file of files()) if (file.startsWith(`${idOrSession}.`)) retire(join(DIR, file));
  }
}

// A call or housekeeping row can be flushed after the hook. Look for an answer,
// a completed turn (for permissions), or the result of an unambiguous tool call.
function advanced(row, since) {
  if (!row.transcript) return false;
  try {
    const stat = statSync(row.transcript, { throwIfNoEntry: false });
    if (!stat || !stat.isFile()) return true;
    if (stat.mtimeMs <= since) return false;
    const tail = Buffer.alloc(Math.min(stat.size, 64 * 1024));
    const start = stat.size - tail.length;
    const fd = openSync(row.transcript, "r");
    let bytes;
    try { bytes = readSync(fd, tail, 0, tail.length, start); } finally { closeSync(fd); }
    const lines = tail.toString("utf8", 0, bytes).split("\n");
    if (start) lines.shift();
    const calls = new Set();
    for (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || entry.isMeta || entry.isSidechain) continue;
      const after = Date.parse(entry.timestamp) > since;
      const p = entry.payload;
      const closed = row.tool && ["task_complete", "turn_aborted"].includes(p?.type);
      if (after && entry.type === "event_msg" && (closed || ["task_started", "user_message"].includes(p?.type))) return true;
      if (entry.type === "response_item") {
        const output = ["function_call_output", "custom_tool_call_output"].includes(p?.type);
        if (p?.call_id && (p.name === row.tool || (row.tool === "Bash" && p.name === "exec_command"))) calls.add(p.call_id);
        if (output && calls.size === 1 && calls.has(p.call_id) && after) return true;
        if (output) calls.delete(p.call_id);
      }
      const content = entry.message?.content;
      if (entry.type === "user" && after && typeof content === "string") return true;
      if (!Array.isArray(content)) continue;
      if (entry.type === "user" && after && content.some((p) => p?.type === "text") && !content.some((p) => p?.type === "tool_result")) return true;
      for (const part of content) {
        if (part?.type === "tool_use" && part.name === row.tool) calls.add(part.id);
        if (part?.type !== "tool_result") continue;
        if (after && calls.size === 1 && calls.has(part.tool_use_id)) return true;
        calls.delete(part.tool_use_id);
      }
    }
  } catch (e) {
    return e.code === "ENOENT";
  }
  return false;
}

export function listWaiting({ reminders = false } = {}) {
  const waiting = [];
  for (const file of files()) {
    try {
      const row = JSON.parse(readFileSync(join(DIR, file), "utf8"));
      const t = Date.parse(row?.t);
      if (row?.v !== 1 || row.status !== "waiting" || !Number.isFinite(t)) continue;
      if (Date.now() - t >= TTL || advanced(row, t)) retire(join(DIR, file));
      else if (!reminders || !statSync(join(DIR, `${file}.reminded`), { throwIfNoEntry: false })) waiting.push(row);
    } catch {}
  }
  return waiting.sort((a, b) => b.t.localeCompare(a.t));
}
