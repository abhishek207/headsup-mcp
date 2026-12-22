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
import { DATA, alert, loadConfig, loadHistory, projectFor, sessionKey, sessionTitle } from "./core.mjs";
import { permissionWords, stopWords } from "./say.mjs";
import { voiceInfo } from "./speech.mjs";

const TURNS = join(DATA, "turns.json");
const LOG = join(DATA, "hook.log");
const PENDING_TTL = 60 * 1000;
const DAY = 24 * 3600 * 1000;

const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT ?? "unknown";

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

// Detached child: read any saved permission, run the guardrails and play.
if (process.argv[2] === "--play") {
  const { id, options, pending, cwd, sessionId } = input;
  const saved = pending && await unstash(sessionId, pending.message);
  const r = alert(id, {
    ...options,
    ...(saved && { need: saved.need, why: saved.why }),
    project: projectFor(cwd),
    title: sessionTitle(process.env, sessionId ?? process.env.CLAUDE_CODE_SESSION_ID),
    meta: { entrypoint },
  });
  if (r.done) await r.done;
  process.exit(0);
}

const event = input.hook_event_name;
if (!["UserPromptSubmit", "Notification", "PermissionRequest", "Stop"].includes(event)) process.exit(0);
const sessionId = typeof input.session_id === "string" && /^[\w-]{1,128}$/.test(input.session_id) ? input.session_id : null;
const session = sessionId ?? "unknown";
const tag = `${event} session=${session.slice(0, 8)} entry=${entrypoint} attended=${process.env.CLAUDE_CODE_SESSION_ATTENDED ?? "-"}`;

const headless = /^sdk/.test(entrypoint) || process.env.CLAUDE_CODE_SESSION_ATTENDED === "0";
if (headless && process.env.HEADS_UP_ALLOW_HEADLESS !== "1") {
  log(`${tag} ignored: background session`);
  process.exit(0);
}
const c = loadConfig();
const liveLocal = c.live.enabled && voiceInfo(c.voice, c)?.provider === "local";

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
  writeFileSync(tmp, JSON.stringify(fresh, null, 2) + "\n");
  renameSync(tmp, TURNS);
}

// What a Claude Code permission prompt is about: PermissionRequest knows, Notification asks
// for the alert. One small file per session, read once.
function pendingFile(session) {
  return join(DATA, "pending", `${session}.json`);
}

function stash(session, words) {
  if (!session) return;
  if (!words) return rmSync(pendingFile(session), { force: true });
  mkdirSync(join(DATA, "pending"), { recursive: true });
  const tmp = `${pendingFile(session)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(words), { mode: 0o600 });
  renameSync(tmp, pendingFile(session));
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
    pending,
    sessionId,
    cwd: typeof input.cwd === "string" ? input.cwd : null,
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
const sameSession = (h) => (h.session ? [sessionKey(), sessionId].includes(h.session) : (h.project ?? null) === projectFor(input.cwd));

// Which alert a Notification maps to, or null. Falls back to the message text
// for Claude Code versions that don't send notification_type.
function notificationAlert({ notification_type: type, message = "" }) {
  const text = typeof message === "string" ? message : "";
  const kind = typeof type === "string" ? type : /permission/i.test(text) ? "permission_prompt" : /waiting for your input/i.test(text) ? "idle_prompt" : "";
  if (kind === "permission_prompt") return c.hooks.permission ? "approval" : null;
  if (/^elicitation_(url_)?dialog$|^agent_needs_input$/.test(kind)) return c.hooks.permission ? "input" : null;
  if (kind === "idle_prompt") return c.hooks.idle_reminder ? "reminder" : null;
  return null;
}

if (event === "UserPromptSubmit") {
  writeTurns({ ...readTurns(), [session]: new Date().toISOString() });
  log(`${tag} turn started`);
} else if (event === "Notification") {
  const id = notificationAlert(input);
  log(`${tag} type=${input.notification_type ?? "-"} -> ${id ?? "no alert"}`);
  if (id) play(id, null, id !== "reminder" && liveLocal && sessionId ? { message: input.message } : null);
} else if (event === "PermissionRequest") {
  const id = c.hooks.permission ? "approval" : null;
  const parts = id && liveLocal ? permissionWords(input.tool_name, input.tool_input) : null;
  if (process.argv[2] === "--stash-permission") {
    stash(sessionId, parts && { tool: input.tool_name, ...parts });
  } else {
    log(`${tag} tool=${input.tool_name ?? "-"} -> ${id ?? "no alert"}`);
    if (id) play(id, parts);
  }
} else if (event === "Stop") {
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
    const parts = liveLocal ? stopWords(input.last_assistant_message) : null;
    const isQuestion = typeof input.last_assistant_message === "string" && input.last_assistant_message.trim().endsWith("?");
    const id = parts?.status ?? (isQuestion ? "input" : "completed");
    log(`${tag} turn ${secs}s -> ${id}`);
    play(id, parts);
  }
}
