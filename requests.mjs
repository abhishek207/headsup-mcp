import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DATA } from "./paths.mjs";
import { writeJson } from "./storage.mjs";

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
    writeJson(file, row);
    return row;
  } catch {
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

function waitingFile(file) {
  try {
    const row = JSON.parse(readFileSync(file, "utf8"));
    const t = Date.parse(row?.t);
    if (row?.v !== 1 || row.status !== "waiting" || !Number.isFinite(t)) return null;
    if (Date.now() - t < TTL && !advanced(row, t)) return row;
    retire(file);
  } catch {}
  return null;
}

export function isWaiting(id) {
  return /^[\w-]{1,128}\.[0-9a-f-]{36}$/.test(id) && waitingFile(join(DIR, `${id}.json`))?.id === id;
}

export function listWaiting({ reminders = false } = {}) {
  return files().map((file) => join(DIR, file))
    .filter((file) => !reminders || !existsSync(`${file}.reminded`))
    .map(waitingFile).filter(Boolean).sort((a, b) => b.t.localeCompare(a.t));
}
