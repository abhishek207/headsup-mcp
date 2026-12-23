import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DATA } from "./paths.mjs";
import { writeJson } from "./storage.mjs";

const DIR = join(DATA, "requests");
const SESSION = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[\w-]{1,128}$/i;
export const validSession = (id) => typeof id === "string" && SESSION.test(id);
function transcriptSize(path) {
  const stat = path && statSync(path, { throwIfNoEntry: false });
  return stat?.isFile() ? stat.size : null;
}
const TTL = 12 * 60 * 60 * 1000;

function files() {
  try { return readdirSync(DIR).filter((file) => file.endsWith(".json")); } catch { return []; }
}

function remove(file) {
  try { rmSync(file, { force: true }); } catch {}
}

// need is already sanitized by say.mjs. Never pass tool_input here.
export function openRequest({ app, session, project = null, title = null, kind, tool = null, need, transcript = null, callId = null }) {
  if (!validSession(session)) return null;
  transcript = typeof transcript === "string" && isAbsolute(transcript) ? transcript : null;
  const id = `${session}.${randomUUID()}`;
  const file = join(DIR, `${id}.json`);
  const row = { v: 1, id, t: new Date().toISOString(), app, session, project, title, kind, tool, need,
    transcript, callId: typeof callId === "string" && /^[\w-]{1,128}$/.test(callId) ? callId : null, status: "waiting" };
  try { row.offset = transcriptSize(transcript); } catch { row.offset = null; }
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
  if (/^[\w-]{1,128}\.[0-9a-f-]{36}$/.test(idOrSession)) remove(join(DIR, `${idOrSession}.json`));
  else if (SESSION.test(idOrSession)) {
    for (const file of files()) if (file.startsWith(`${idOrSession}.`)) remove(join(DIR, file));
  }
}

// A call or housekeeping row can be flushed after the hook. Look for an answer,
// a completed turn (for permissions), or the result of an unambiguous tool call.
function advanced(row, since) {
  if (!row.transcript) return false;
  try {
    const size = transcriptSize(row.transcript);
    if (size === null) return row.offset > 0;
    const start = row.offset > size ? 0 : row.offset ?? 0;
    if (size <= start) return false;
    const buffer = Buffer.alloc(Math.min(size - start, 1024 * 1024));
    const fd = openSync(row.transcript, "r");
    let bytes;
    try { bytes = readSync(fd, buffer, 0, buffer.length, start); } finally { closeSync(fd); }
    const lines = buffer.toString("utf8", 0, bytes).split("\n");
    const calls = new Set(row.callId ? [row.callId] : []);
    const match = (id, name) => {
      if (!row.callId && id && row.tool && (name === row.tool || (row.tool === "Bash" && name === "exec_command"))) calls.add(id);
    };
    const done = (id, after) => {
      const current = calls.size === 1 && calls.has(id) && after;
      calls.delete(id);
      return current;
    };
    for (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || entry.isMeta || entry.isSidechain) continue;
      const after = Date.parse(entry.timestamp) >= since;
      const p = entry.payload;
      const closed = row.kind !== "text" && ["task_complete", "turn_aborted"].includes(p?.type);
      if (after && entry.type === "event_msg" && (closed || ["task_started", "user_message"].includes(p?.type))) return true;
      if (entry.type === "response_item") {
        const output = ["function_call_output", "custom_tool_call_output"].includes(p?.type);
        if (output && done(p.call_id, after)) return true;
        if (!output) match(p?.call_id, p?.name);
      }
      const content = entry.message?.content;
      if (entry.type === "user" && after && typeof content === "string") return true;
      if (!Array.isArray(content)) continue;
      if (entry.type === "user" && after && content.some((p) => p?.type === "text") && !content.some((p) => p?.type === "tool_result")) return true;
      for (const part of content) {
        if (part?.type === "tool_use") match(part.id, part.name);
        if (part?.type === "tool_result" && done(part.tool_use_id, after)) return true;
      }
    }
  } catch { /* Retry on the next read. */ }
  return false;
}

export function listWaiting() {
  const waiting = [];
  for (const file of files()) {
    try {
      const row = JSON.parse(readFileSync(join(DIR, file), "utf8"));
      const t = Date.parse(row?.t);
      if (row?.v !== 1 || row.status !== "waiting" || !Number.isFinite(t)) continue;
      if (Date.now() - t >= TTL || advanced(row, t)) remove(join(DIR, file));
      else waiting.push(row);
    } catch {}
  }
  return waiting.sort((a, b) => b.t.localeCompare(a.t));
}
