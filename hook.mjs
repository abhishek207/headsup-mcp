#!/usr/bin/env node
// Hook entry for heads-up (Claude Code and Codex), so key alerts don't depend on
// the model remembering to call notify_user. Registered by the plugin (hooks/):
//   UserPromptSubmit   note when the turn started
//   Notification       Claude Code: permission prompt -> "approval"; idle -> "reminder" (off by default)
//   PermissionRequest  Codex plays "approval"; Claude Code only saves words for Notification
//   Stop               turn ran longer than hooks.long_turn_seconds -> "completed" (or "input")
// Background sessions (claude -p, SDK workers) are ignored. Playback runs in a
// detached child so the hook returns at once.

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
const hookApp = args.includes("claude-code") ? "claude-code" : args.includes("codex") ? "codex" : "other";
const app = entrypoint === "t3-code" ? "t3" : hookApp;

// One line per hook decision, for troubleshooting. Trimmed when it passes ~200 KB.
function log(msg) {
  try {
    if (statSync(LOG, { throwIfNoEntry: false })?.size > 200_000) writeFileSync(LOG, readFileSync(LOG, "utf8").slice(-50_000));
    appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`);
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
  if (!["EACCES", "EDQUOT", "EIO", "ENOENT", "ENOSPC", "ENOTDIR", "EPERM", "EROFS"].includes(e.code)) throw e;
  if (LOG) log(`storage unavailable (${e.code})`);
}

const event = input.hook_event_name;
const playing = args.includes("--play");
if (!playing && !["UserPromptSubmit", "Notification", "PermissionRequest", "PreToolUse", "Stop", "SessionEnd"].includes(event)) process.exit(0);
if (event === "PreToolUse" && process.platform !== "darwin") process.exit(0);
const requests = await import("./requests.mjs").catch(storageError);
if (!requests) process.exit(0);
const { closeRequest, openRequest } = requests;
const { DATA } = await import("./paths.mjs");
const TURNS = join(DATA, "turns.json");
LOG = join(DATA, "hook.log");
const sessionId = typeof input.session_id === "string" && /^[\w-]{1,128}$/.test(input.session_id) ? input.session_id : null;
const session = sessionId ?? "unknown";
const tag = `${event} session=${session.slice(0, 8)} entry=${entrypoint} attended=${process.env.CLAUDE_CODE_SESSION_ATTENDED ?? "-"}`;
const headless = /^sdk/.test(entrypoint) || process.env.CLAUDE_CODE_SESSION_ATTENDED === "0";
if (headless && process.env.HEADS_UP_ALLOW_HEADLESS !== "1") {
  log(`${tag} ignored: background session`);
  process.exit(0);
}
if (!playing && ["UserPromptSubmit", "PermissionRequest", "Stop", "SessionEnd"].includes(event)) closeRequest(sessionId);
if (event === "SessionEnd") process.exit(0);
if (event === "UserPromptSubmit") {
  writeTurns({ ...readTurns(), [session]: new Date().toISOString() });
  log(`${tag} turn started`);
  process.exit(0);
}
const { alert, loadConfig, loadHistory, popupBlocked, projectFor, sessionKey, sessionTitle } = await import("./core.mjs");
const { permissionWords, stopWords } = await import("./say.mjs");
const { cleanMessage, voiceInfo } = await import("./speech.mjs");
const cwd = typeof input.cwd === "string" ? input.cwd : null;
function request(kind, tool, need) {
  if (!sessionId) return;
  const title = input.session_title ?? loadHistory().find((row) => row?.session === sessionId && row.thread)?.thread;
  return openRequest({ app, session: sessionId, project: projectFor(cwd),
    title: typeof title === "string" ? cleanMessage(title, 81) || null : null,
    kind, tool, need: cleanMessage(need, 360), transcript: input.transcript_path });
}

// Detached child: read any saved permission, run the guardrails and play.
if (playing) {
  const { id, options, pending, cwd, sessionId } = input;
  const saved = pending && await unstash(sessionId, pending.message);
  const r = alert(id, {
    ...options,
    app: input.app ?? "other",
    ...(saved && { need: saved.need, why: saved.why }),
    project: projectFor(cwd),
    title: sessionTitle(process.env, sessionId ?? process.env.CLAUDE_CODE_SESSION_ID),
    meta: { entrypoint, ...(sessionId && { session: sessionId }) },
  });
  if (r.done) await r.done;
  process.exit(0);
}

let c;
try { c = loadConfig(); } catch (e) { storageError(e); process.exit(0); }
const liveLocal = c.live.enabled && voiceInfo(c.voice, c)?.provider === "local";
let waiting;
const popup = c.popup.enabled && process.platform === "darwin" && existsSync(join(DATA, "bin", "headsup-tray"));
const toolName = typeof input.tool_name === "string" ? input.tool_name : "";
const question = /^AskUserQuestion$|(?:^|[._])request_user_input(?:[._].*)?$/i.test(toolName);
const plan = /^ExitPlanMode$|(?:^|[._])request_plan_approval(?:[._].*)?$/i.test(toolName);

function readTurns() {
  try {
    return JSON.parse(readFileSync(TURNS, "utf8"));
  } catch {
    return {};
  }
}

function writeTurns(turns) {
  const now = Date.now();
  const fresh = Object.fromEntries(Object.entries(turns).filter(([, t]) => now - Date.parse(t) < DAY));
  const tmp = `${TURNS}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(fresh, null, 2) + "\n");
    renameSync(tmp, TURNS);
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
    mkdirSync(join(DATA, "pending"), { recursive: true });
    const tmp = `${pendingFile(session)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(words), { mode: 0o600 });
    renameSync(tmp, pendingFile(session));
  } catch (e) { storageError(e); }
}

// The prompt's words, if they're fresh and about the tool the notification names.
async function unstash(session, message) {
  const file = pendingFile(session);
  for (let i = 0; i < 5 && !existsSync(file); i++) await delay(80); // both hooks start together
  try {
    const mine = `${file}.${process.pid}.taken`;
    renameSync(file, mine); // only one reader gets it
    const saved = JSON.parse(readFileSync(mine, "utf8"));
    const fresh = Date.now() - statSync(mine).mtimeMs < PENDING_TTL;
    rmSync(mine, { force: true });
    const tool = String(message ?? "").match(/permission to use (\S+)/)?.[1];
    return fresh && (!tool || tool === saved.tool) ? saved : null;
  } catch {
    return null;
  }
}

function play(id, parts, pending) {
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
    sessionId,
    cwd,
    options: {
      need: parts?.need,
      why: parts?.why,
      more: parts?.more,
      source: `hook:${event}`,
    },
  }));
  child.unref();
}

// Whether a logged alert came from this session. Agents that don't say which session they are
// (Codex) are matched by project.
const sameSession = (h) => (h.session ? [sessionKey(), sessionId].includes(h.session) : (h.project ?? null) === projectFor(cwd));

// Which alert a Notification maps to, or null. Falls back to the message text
// for Claude Code versions that don't send notification_type.
function notificationAlert({ notification_type: type, message = "" }) {
  const text = typeof message === "string" ? message : "";
  const kind = typeof type === "string" ? type : /permission/i.test(text) ? "permission_prompt" : /waiting for your input/i.test(text) ? "idle_prompt" : "";
  if (kind === "permission_prompt") return c.hooks.permission ? "approval" : null;
  if (/^elicitation_(url_)?dialog$|^agent_needs_input$/.test(kind)) return c.hooks.permission ? "input" : null;
  return null;
}

if (event === "PreToolUse") {
  if (!popup || (!question && !plan) || popupBlocked(c)) process.exit(0);
  const tool = toolName;
  const kind = plan ? "plan" : "question";
  const words = permissionWords(tool, input.tool_input);
  if (kind === "plan" && hookApp === "codex") process.exit(0);
  const { trayReady } = await import("./popup.mjs");
  if (!trayReady()) process.exit(0);
  closeRequest(sessionId);
  waiting = request(kind, tool, words?.need ?? "The agent needs your input.");
  if (waiting && c.hooks.permission) play(kind === "plan" ? "approval" : "input", liveLocal ? words : null);
} else if (event === "Notification") {
  const id = notificationAlert(input);
  log(`${tag} type=${input.notification_type ?? "-"} -> ${id ?? "no alert"}`);
  if (id) play(id, null, id !== "reminder" && liveLocal && sessionId ? { message: input.message } : null);
} else if (event === "PermissionRequest") {
  const id = c.hooks.permission ? "approval" : null;
  const tool = /^[\w.-]{1,170}$/.test(toolName) ? toolName : null;
  const words = permissionWords(tool, input.tool_input);
  const kind = plan ? "plan" : question ? "question" : "permission";
  waiting = request(kind, tool, words?.need ?? "I need your approval.");
  const parts = id && liveLocal ? words : null;
  if (args.includes("--stash-permission")) {
    stash(sessionId, parts && { tool: input.tool_name, ...parts });
  } else {
    log(`${tag} tool=${input.tool_name ?? "-"} -> ${id ?? "no alert"}`);
    if (id) play(id, parts);
  }
} else if (event === "Stop") {
  const last = input.last_assistant_message;
  const words = typeof last === "string" && last.includes("?") ? stopWords(last) : null;
  if (words?.status === "input" && input.stop_hook_active !== true) waiting = request("text", null, words.need);
  stash(sessionId, null); // answered or not, no prompt is open any more
  const turns = readTurns();
  const start = Object.hasOwn(turns, session) ? turns[session] : null;
  delete turns[session];
  writeTurns(turns);
  const secs = start ? Math.round((Date.now() - Date.parse(start)) / 1000) : null;
  if (!c.hooks.long_turn) log(`${tag} long-turn alerts off`);
  else if (secs === null) log(`${tag} no turn start recorded`);
  else if (secs < c.hooks.long_turn_seconds) log(`${tag} turn ${secs}s, under ${c.hooks.long_turn_seconds}s`);
  else if (loadHistory().some((h) => h.source === "claude" && Date.parse(h.t) >= Date.parse(start) && sameSession(h))) {
    // Claude already called notify_user this turn and chose the alert; don't double up.
    log(`${tag} turn ${secs}s, Claude already alerted`);
  } else {
    const parts = liveLocal ? (words ?? stopWords(last)) : null;
    const isQuestion = typeof last === "string" && last.trim().endsWith("?");
    const id = parts?.status ?? (isQuestion ? "input" : "completed");
    log(`${tag} turn ${secs}s -> ${id}`);
    play(id, parts);
  }
}
if (waiting && c.remind.enabled && process.env.HEADS_UP_DISABLED !== "1") {
  const { startReminder } = await import("./remind.mjs");
  startReminder();
}
if (waiting && popup && (event !== "PermissionRequest" || waiting.kind === "permission")) {
  try {
    const { answerRequest } = await import("./answers.mjs");
    const answer = await answerRequest(waiting, input, c, hookApp);
    if (answer) {
      closeRequest(waiting.id);
      console.log(JSON.stringify(answer));
    }
  } catch { log(`${tag} popup did not return an answer`); }
}
