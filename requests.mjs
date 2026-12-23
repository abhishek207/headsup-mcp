import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  for (const suffix of ["", ".due", ".reminded"]) try { rmSync(file + suffix, { force: true }); } catch {}
}

const requestId = /^[\w-]{1,128}\.[0-9a-f-]{36}$/;
export function reminderMark(id, mark, status = "") {
  if (!requestId.test(id)) return false;
  const file = join(DIR, `${id}.json`);
  if (!existsSync(file) || (mark === "due" && existsSync(file + ".reminded"))) return false;
  try { writeFileSync(file + "." + mark, status, { flag: "wx", mode: 0o600 }); return true; } catch { return false; }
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
  if (requestId.test(idOrSession)) remove(join(DIR, `${idOrSession}.json`));
  else if (SESSION.test(idOrSession)) {
    for (const file of files()) if (file.startsWith(`${idOrSession}.`)) remove(join(DIR, file));
  }
}

// Keep at most one batch in memory. An oversized line may be skipped, but later lines still count.
function* transcriptLines(fd, size, offset, card) {
  let start = Math.max(0, offset - (card ? 0 : 128 * 1024));
  const buffer = Buffer.allocUnsafe(Math.min(size - start, 2 * 1024 * 1024));
  let skip = start > 0 && readSync(fd, buffer, 0, 1, start - 1) && buffer[0] !== 10;
  while (start < size) {
    const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - start), start);
    if (!n) break;
    const end = buffer.lastIndexOf(10, n - 1) + 1;
    if (end || start + n === size) {
      const chunk = buffer.subarray(0, end || n);
      for (let i = skip ? (chunk.indexOf(10) + 1 || chunk.length) : 0; i < chunk.length;) {
        const j = chunk.indexOf(10, i);
        const stop = j < 0 ? chunk.length : j;
        yield [chunk.toString("utf8", i, stop), start + stop];
        i = stop + 1;
      }
    }
    skip = !end;
    start += end || n;
  }
}

export function advanced(row, since) {
  if (!row.transcript) return false;
  let fd;
  const watchTurn = !row.card || !row.callId;
  try {
    const size = transcriptSize(row.transcript);
    if (size === null) return row.offset != null;
    if (row.card && row.offset > size) return true;
    const offset = row.offset > size ? 0 : row.offset ?? 0;
    if (size <= offset) return false;
    if (row.card && size - offset > 2 * 1024 * 1024) return true;
    fd = openSync(row.transcript, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return false;
    for (const [line, end] of transcriptLines(fd, size, offset, row.card)) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || entry.isMeta || entry.isSidechain || end <= offset || (!row.card && Date.parse(entry.timestamp) < since)) continue;
      const p = entry.payload;
      const closed = p?.type === "turn_aborted" || (!row.card && row.kind !== "text" && p?.type === "task_complete");
      if (watchTurn && entry.type === "event_msg" && (closed || ["task_started", "user_message"].includes(p?.type))) return true;
      if (row.callId && entry.type === "response_item" && p?.call_id === row.callId && /^(function|custom_tool)_call_output$/.test(p.type)) return true;
      if (entry.type !== "user") continue;
      const content = entry.message?.content;
      if (typeof content === "string" && watchTurn) return true;
      if (!Array.isArray(content)) continue;
      const results = content.filter((part) => part?.type === "tool_result");
      if (row.callId && results.some((part) => part.tool_use_id === row.callId)) return true;
      if (watchTurn && !results.length && content.some((part) => part?.type === "text")) return true;
    }
  } catch (e) { return e.code === "ENOENT" && row.offset != null; }
  finally { if (fd !== undefined) closeSync(fd); }
  return false;
}

export function listWaiting({ reminders = false } = {}) {
  const waiting = [];
  for (const file of files()) {
    try {
      const row = JSON.parse(readFileSync(join(DIR, file), "utf8"));
      const t = Date.parse(row?.t);
      if (row?.v !== 1 || row.status !== "waiting" || !Number.isFinite(t)) continue;
      if (Date.now() - t >= TTL || advanced(row, t)) remove(join(DIR, file));
      else if (!reminders) waiting.push(row);
      else if (!existsSync(join(DIR, file + ".reminded"))) waiting.push({ ...row, alarm: readFileSync(join(DIR, file + ".due"), "utf8") });
    } catch {}
  }
  return waiting.sort((a, b) => b.t.localeCompare(a.t));
}
