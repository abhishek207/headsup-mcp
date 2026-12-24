#!/usr/bin/env node
// Automatic alerts and request history. Playback runs in a detached child.

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
let LOG;
const PENDING_TTL = 60 * 1000;
const DAY = 24 * 3600 * 1000;

const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT ?? "unknown";
const args = process.argv.slice(2);
const app = entrypoint === "t3-code" ? "t3" : args.includes("claude-code") ? "claude-code" : args.includes("codex") ? "codex" : "other";

// One line per hook decision, for troubleshooting. Trimmed when it passes ~200 KB.
function log(msg) {
  try {
    if (statSync(LOG, { throwIfNoEntry: false })?.size > 200_000) writeFileSync(LOG, readFileSync(LOG, "utf8").slice(-50_000), { mode: 0o600 });
    appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`, { mode: 0o600 });
  } catch {
    // logging must never break a hook
  }
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
if (!input || typeof input !== "object") process.exit(0);

function storageError(e) {
  if (!["EACCES", "EBUSY", "EDQUOT", "EIO", "ENOENT", "ENOSPC", "ENOTDIR", "EPERM", "EROFS"].includes(e.code)) throw e;
  if (LOG) log(`storage unavailable (${e.code})`);
}

const event = input.hook_event_name;
const playing = args.includes("--play");
if (!playing && !["UserPromptSubmit", "Notification", "PermissionRequest", "Stop", "SessionEnd"].includes(event)) process.exit(0);
const requests = await import("./requests.mjs").catch(storageError);
if (!requests) process.exit(0);
const { closeRequest, openRequest, validSession } = requests;
const { withFileLock, writeJson } = await import("./storage.mjs");
const { DATA } = await import("./paths.mjs");
const TURNS = join(DATA, "turns.json");
LOG = join(DATA, "hook.log");
const sessionId = validSession(input.session_id) ? input.session_id : null;
const session = sessionId ?? "unknown";
const tag = `${event} session=${session.slice(0, 8)} entry=${entrypoint} attended=${process.env.CLAUDE_CODE_SESSION_ATTENDED ?? "-"}`;
const headless = /^sdk/.test(entrypoint) || process.env.CLAUDE_CODE_SESSION_ATTENDED === "0";
if (headless && process.env.HEADS_UP_ALLOW_HEADLESS !== "1") {
  log(`${tag} ignored: background session`);
  process.exit(0);
}
if (["UserPromptSubmit", "SessionEnd"].includes(event)) closeRequest(sessionId);
if (event === "SessionEnd") process.exit(0);
if (event === "UserPromptSubmit") {
  writeTurns((turns) => { turns[session] = new Date().toISOString(); });
  log(`${tag} turn started`);
  process.exit(0);
}
const { alert, loadConfig, loadHistory, projectFor, resolveChoices, sessionKey, sessionTitle } = await import("./core.mjs");
const { cleanTitle, permissionWords, stopWords } = await import("./say.mjs");
const { cleanMessage, voiceInfo } = await import("./speech.mjs");
const cwd = typeof input.cwd === "string" ? input.cwd : null;
function request(kind, tool, need) {
  if (!sessionId) return;
  const title = input.session_title ?? loadHistory().find((row) => row?.session === sessionId && row.thread)?.thread;
  // A request without a call id can't be seen to finish, so the next one in its session replaces it.
  for (const row of requests.listWaiting()) if (row.session === sessionId && !row.callId) closeRequest(row.id);
  return openRequest({ app, session: sessionId, project: projectFor(cwd),
    title: cleanTitle(title) || null,
    kind, tool, need: cleanMessage(need, 360), transcript: input.transcript_path, callId: input.tool_use_id ?? input.call_id });
}

// Detached child: read any saved permission, run the guardrails and play.
if (playing) {
  const { id, options, pending, cwd, sessionId, requestId } = input;
  const saved = pending?.live && await unstash(sessionId, pending.message);
  const r = alert(id, {
    ...options,
    app: input.app ?? "other",
    ...(saved && { need: saved.need, why: saved.why }),
    project: projectFor(cwd),
    title: sessionTitle(process.env, sessionId ?? process.env.CLAUDE_CODE_SESSION_ID),
    meta: { entrypoint, ...(sessionId && { session: sessionId }) },
  });
  if (r.played && sessionId && ["approval", "input"].includes(id) && loadConfig().remind.enabled) {
    const tool = typeof pending?.message === "string" && pending.message.match(/permission to use ([\w.-]+)/)?.[1]?.replace(/\.+$/, "");
    const rows = requests.listWaiting().filter((row) => row.session === sessionId && (requestId ? row.id === requestId
      : options.source === "hook:Notification" && row.kind !== "text" && (!tool || row.tool === tool)));
    if (rows.length === 1 && rows[0].offset != null && (rows[0].kind === "text" || rows[0].kind === "question" && rows[0].callId)) {
      const { startReminder } = await import("./remind.mjs");
      if (requests.reminderMark(rows[0].id, "due", id)) startReminder();
    }
  }
  if (r.done) await r.done;
  process.exit(0);
}

let c;
try { c = loadConfig(); } catch (e) { storageError(e); process.exit(0); }
// Whether this alert speaks in the local voice, which can say richer lines. Voices can differ
// by alert and project.
const liveLocal = (id) => c.live.enabled && voiceInfo(resolveChoices(c, { alert: id, project: projectFor(cwd) }).voice.value, c)?.provider === "local";

function readTurns() {
  try {
    return JSON.parse(readFileSync(TURNS, "utf8"));
  } catch {
    return {};
  }
}

function writeTurns(change) {
  try {
    withFileLock(`${TURNS}.lock`, () => {
      const turns = Object.assign(Object.create(null), readTurns());
      change(turns);
      writeJson(TURNS, Object.fromEntries(Object.entries(turns).filter(([, t]) => Date.now() - Date.parse(t) < DAY)));
    });
  } catch (e) { storageError(e); }
}

// What a Claude Code permission prompt is about: PermissionRequest knows, Notification asks
// for the alert. One small file per session, read once.
function pendingFile(session) {
  return join(DATA, "pending", `${session}.json`);
}

function stash(session, words) {
  if (!session) return;
  try {
    if (!words) return rmSync(pendingFile(session), { force: true });
    mkdirSync(join(DATA, "pending"), { recursive: true, mode: 0o700 });
    writeJson(pendingFile(session), words);
  } catch (e) { storageError(e); }
}

async function unstash(session, message) {
  const file = pendingFile(session);
  for (let i = 0; i < 5 && !existsSync(file); i++) await delay(80); // both hooks start together
  try {
    const mine = `${file}.${process.pid}.taken`;
    renameSync(file, mine); // only one reader gets it
    const saved = JSON.parse(readFileSync(mine, "utf8"));
    const fresh = Date.now() - statSync(mine).mtimeMs < PENDING_TTL;
    rmSync(mine, { force: true });
    const tool = String(message ?? "").match(/permission to use ([\w.-]+)/)?.[1]?.replace(/\.+$/, "");
    return fresh && (!tool || tool === saved.tool) ? saved : null;
  } catch {
    return null;
  }
}

function play(id, parts, pending, requestId) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--play"], {
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
    env: process.env,
  });
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify({
    id,
    app,
    pending,
    requestId,
    sessionId,
    cwd,
    options: {
      since: performance.timeOrigin,
      need: parts?.need,
      why: parts?.why,
      more: parts?.more,
      source: `hook:${event}`,
    },
  }));
  child.unref();
}

const sameSession = (h) => (h.session ? [sessionKey(), sessionId].includes(h.session) : (h.project ?? null) === projectFor(cwd));

function notificationAlert({ notification_type: type, message = "" }) {
  const text = typeof message === "string" ? message : "";
  const kind = typeof type === "string" ? type : /permission/i.test(text) ? "permission_prompt" : "";
  if (kind === "permission_prompt") return c.hooks.permission ? "approval" : null;
  if (/^elicitation_(url_)?dialog$|^agent_needs_input$/.test(kind)) return c.hooks.permission ? "input" : null;
  return null;
}

if (event === "Notification") {
  const id = notificationAlert(input);
  log(`${tag} type=${input.notification_type ?? "-"} -> ${id ?? "no alert"}`);
  if (id) play(id, null, { message: input.message, live: liveLocal(id) && Boolean(sessionId) });
} else if (event === "PermissionRequest") {
  const id = c.hooks.permission ? "approval" : null;
  const tool = typeof input.tool_name === "string" && /^[\w.-]{1,170}$/.test(input.tool_name) ? input.tool_name : null;
  const words = permissionWords(tool, input.tool_input);
  const kind = /^(AskUserQuestion|request_user_input)([._].*)?$|[._]request_user_input([._].*)?$/i.test(tool) ? "question" : /^ExitPlanMode$/i.test(tool) ? "plan" : "permission";
  const row = request(kind, tool, words?.need ?? "I need your approval.");
  // A question can be announced as "approval" or "input", which may use different voices.
  const parts = id && (liveLocal(id) || (kind === "question" && liveLocal("input"))) ? words : null;
  if (args.includes("--stash-permission")) {
    stash(sessionId, parts && { tool: input.tool_name, ...parts });
  } else {
    log(`${tag} tool=${input.tool_name ?? "-"} -> ${id ?? "no alert"}`);
    if (id) play(id, parts, null, row?.id);
  }
} else if (event === "Stop") {
  const last = input.last_assistant_message;
  const words = typeof last === "string" && last.includes("?") ? stopWords(last) : null;
  if (words?.status !== "input" || input.stop_hook_active) closeRequest(sessionId);
  const row = words?.status === "input" && input.stop_hook_active !== true ? request("text", null, words.need) : null;
  stash(sessionId, null); // answered or not, no prompt is open any more
  let start;
  writeTurns((turns) => { if (Object.hasOwn(turns, session)) start = turns[session]; delete turns[session]; });
  const secs = start ? Math.round((Date.now() - Date.parse(start)) / 1000) : null;
  if (!c.hooks.long_turn) log(`${tag} long-turn alerts off`);
  else if (secs === null) log(`${tag} no turn start recorded`);
  else if (secs < c.hooks.long_turn_seconds) log(`${tag} turn ${secs}s, under ${c.hooks.long_turn_seconds}s`);
  else if (loadHistory().some((h) => h.source === "claude" && Date.parse(h.t) >= Date.parse(start) && sameSession(h))) {
    // Claude already called notify_user this turn and chose the alert; don't double up.
    log(`${tag} turn ${secs}s, Claude already alerted`);
  } else {
    const rich = words ?? stopWords(last);
    const isQuestion = typeof last === "string" && last.trim().endsWith("?");
    const stock = isQuestion ? "input" : "completed";
    const parts = liveLocal(rich?.status ?? stock) ? rich : null;
    const id = parts?.status ?? stock;
    log(`${tag} turn ${secs}s -> ${id}`);
    play(id, parts, null, row?.id);
  }
}
