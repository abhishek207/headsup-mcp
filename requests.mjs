import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DATA } from "./paths.mjs";
import { writeJson } from "./storage.mjs";

const DIR = join(DATA, "requests");
const SESSION = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[\w-]{1,128}$/i;
export const validSession = (id) => typeof id === "string" && SESSION.test(id);
const transcriptStat = (path) => path && statSync(path, { throwIfNoEntry: false });
const TTL = 12 * 60 * 60 * 1000;

function files() {
  try { return readdirSync(DIR).filter((file) => file.endsWith(".json")); } catch { return []; }
}

function remove(file) {
  for (const suffix of ["", ".due", ".reminded"]) try { rmSync(file + suffix, { force: true }); } catch {}
}

export function reminderMark(id, mark, status = "") {
  if (!requestId.test(id)) return false;
  const file = join(DIR, `${id}.json`);
  if (!existsSync(file) || (mark === "due" && existsSync(file + ".reminded"))) return false;
  try { writeFileSync(file + "." + mark, status, { flag: "wx", mode: 0o600 }); return true; } catch { return false; }
}

const requestId = /^[\w-]{1,128}\.[0-9a-f-]{36}$/;
const callKey = /^[\w.-]{1,160}$/;
const transcriptPath = (path) => typeof path === "string" && isAbsolute(path) ? path : null;

function rows(path, start, size) {
  const b = Buffer.alloc(size - start);
  const fd = openSync(path, "r");
  try {
    const lines = b.toString("utf8", 0, readSync(fd, b, 0, b.length, start)).split("\n");
    return lines.flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  } finally { closeSync(fd); }
}

function toolEvents(entry) {
  if (!entry || entry.isMeta) return [];
  const p = entry.payload;
  if (entry.type === "response_item" && p?.call_id) {
    if (/^(function|custom_tool)_call_output$/.test(p.type)) return [{ result: p.call_id }];
    if (!/^(function|custom_tool)_call$/.test(p.type)) return [];
    let input = p.input;
    try { input ??= JSON.parse(p.arguments); } catch {}
    return [{ id: p.call_id, name: p.name, input }];
  }
  const content = entry.message?.content;
  return Array.isArray(content) ? content.map((p) => p?.type === "tool_result" ? { result: p.tool_use_id } : p) : [];
}

const sameTool = (name, tool) => name === tool || (name === "exec_command" && tool === "Bash");

export function matchCall(input) {
  const path = transcriptPath(input.transcript_path);
  const id = input.tool_use_id ?? input.call_id;
  try {
    const stat = transcriptStat(path);
    if (!stat?.isFile() || !stat.size) return null;
    const { size, ino } = stat;
    const pending = new Set();
    for (const entry of rows(path, Math.max(0, size - 1024 * 1024), size)) for (const part of toolEvents(entry)) {
      if (part?.result) pending.delete(part.result);
      if (typeof part?.id === "string" && callKey.test(part.id) && (!id || id === part.id)
        && sameTool(part.name, input.tool_name) && isDeepStrictEqual(part.input, input.tool_input)) pending.add(part.id);
    }
    if (pending.size === 1) return { callId: [...pending][0], offset: size, inode: ino };
  } catch {}
  return null;
}

// need is already sanitized by say.mjs. Never pass tool_input here.
export function openRequest({ app, session, project = null, title = null, kind, tool = null, need, transcript = null, callId = null, offset, inode }) {
  if (!validSession(session)) return null;
  transcript = transcriptPath(transcript);
  const id = `${session}.${randomUUID()}`;
  const file = join(DIR, `${id}.json`);
  const row = { v: 1, id, t: new Date().toISOString(), app, session, project, title, kind, tool, need,
    transcript, callId: typeof callId === "string" && callKey.test(callId) ? callId : null, status: "waiting", inode };
  try { row.offset = offset ?? transcriptStat(transcript)?.size ?? null; } catch { row.offset = null; }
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
  if (requestId.test(idOrSession)) remove(join(DIR, `${idOrSession}.json`));
  else if (SESSION.test(idOrSession)) {
    for (const file of files()) if (file.startsWith(`${idOrSession}.`)) remove(join(DIR, file));
  }
}

// A call or housekeeping row can be flushed after the hook. Look for an answer,
// a completed turn (for permissions), or the result of an unambiguous tool call.
export function advanced(row, since = Date.parse(row.t)) {
  if (!row.transcript) return false;
  try {
    const stat = transcriptStat(row.transcript);
    if (!stat?.isFile()) return row.offset != null;
    const { size } = stat;
    if (row.inode != null && (stat.ino !== row.inode || size < row.offset)) return true;
    const start = row.offset > size ? 0 : row.offset ?? 0;
    if (size === start) return false;
    if (size - start > 1024 * 1024 && row.callId) return true;
    const calls = new Set(row.callId ? [row.callId] : []);
    for (const entry of rows(row.transcript, start, Math.min(size, start + 1024 * 1024))) {
      if (!entry || entry.isMeta) continue;
      const after = Date.parse(entry.timestamp) >= since;
      const p = entry.payload;
      const closed = row.kind !== "text" && ["task_complete", "turn_aborted"].includes(p?.type);
      if (after && entry.type === "event_msg" && (closed || ["task_started", "user_message"].includes(p?.type))) return true;
      const content = entry.message?.content;
      if (!entry.isSidechain && after && entry.type === "user" && (typeof content === "string"
        || Array.isArray(content) && content.some((p) => p?.type === "text") && !content.some((p) => p?.type === "tool_result"))) return true;
      for (const part of toolEvents(entry)) {
        if (!row.callId && part?.id && sameTool(part.name, row.tool)) calls.add(part.id);
        if (!part?.result) continue;
        if (calls.size === 1 && calls.has(part.result) && (row.callId || after)) return true;
        calls.delete(part.result);
      }
    }
  } catch { return Boolean(row.callId); }
  return false;
}

export function listWaiting({ reminders = false } = {}) {
  const active = [];
  for (const name of files()) try {
    const file = join(DIR, name);
    const row = JSON.parse(readFileSync(file, "utf8"));
    const t = Date.parse(row?.t);
    if (row?.v !== 1 || row.status !== "waiting" || !Number.isFinite(t)) continue;
    if (Date.now() - t >= TTL || advanced(row, t)) remove(file);
    else if (!reminders) active.push(row);
    else if (!existsSync(file + ".reminded")) active.push({ ...row, alarm: readFileSync(file + ".due", "utf8") });
  } catch {}
  return active.sort((a, b) => b.t.localeCompare(a.t));
}
