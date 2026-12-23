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

// Keep at most one batch in memory. An oversized line may be skipped, but later lines still count.
function* transcriptLines(fd, size, offset) {
  let start = Math.max(0, offset - 128 * 1024);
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

function advanced(row, since) {
  if (!row.transcript) return false;
  let fd;
  try {
    const size = transcriptSize(row.transcript);
    if (size === null) return row.offset != null;
    const offset = row.offset > size ? 0 : row.offset ?? 0;
    if (size <= offset) return false;
    fd = openSync(row.transcript, "r");
    const pending = new Set();
    let call = row.callId;
    const match = (id, name, before) => {
      if (call || typeof id !== "string" || !row.tool || (name !== row.tool && !(row.tool === "Bash" && name === "exec_command"))) return;
      if (!before) call = id;
      else {
        pending.add(id);
        if (pending.size > 64) pending.delete(pending.values().next().value);
      }
    };
    const done = (id, after) => {
      pending.delete(id);
      return after && id && id === call;
    };
    for (const [line, end] of transcriptLines(fd, size, offset)) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || entry.isMeta || entry.isSidechain) continue;
      const before = end <= offset;
      if (!before && !call) call = [...pending].at(-1);
      const after = !before && Date.parse(entry.timestamp) >= since;
      const p = entry.payload;
      const closed = row.kind !== "text" && ["task_complete", "turn_aborted"].includes(p?.type);
      if (after && entry.type === "event_msg" && (closed || ["task_started", "user_message"].includes(p?.type))) return true;
      if (entry.type === "response_item") {
        const output = ["function_call_output", "custom_tool_call_output"].includes(p?.type);
        if (output && done(p.call_id, after)) return true;
        if (!output) match(p?.call_id, p?.name, before);
      }
      const content = entry.message?.content;
      if (entry.type === "user" && after && typeof content === "string") return true;
      if (!Array.isArray(content)) continue;
      if (entry.type === "user" && after && content.some((p) => p?.type === "text") && !content.some((p) => p?.type === "tool_result")) return true;
      for (const part of content) {
        if (part?.type === "tool_use") match(part.id, part.name, before);
        if (part?.type === "tool_result" && done(part.tool_use_id, after)) return true;
      }
    }
  } catch (e) { return e.code === "ENOENT" && row.offset != null; }
  finally { if (fd !== undefined) closeSync(fd); }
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
