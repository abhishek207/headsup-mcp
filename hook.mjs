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
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DATA, alert, loadConfig, loadHistory, projectFor, sessionKey, sessionTitle } from "./core.mjs";
import { permissionWords, stopWords } from "./say.mjs";
import { voiceInfo } from "./speech.mjs";

const TURNS = join(DATA, "turns.json");
const LOG = join(DATA, "hook.log");
const PENDING = join(DATA, "pending.json");
const PENDING_TTL = 10 * 60 * 1000;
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
  const { id, options, pendingSession, cwd, sessionId } = input;
  const saved = pendingSession && await pendingPermission(pendingSession);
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

// Serialize the read/modify/write so simultaneous sessions keep each other's
// entries, and consume a session's entry at most once.
async function pendingPermission(session, replacement) {
  if (!session) return null;
  const lock = `${PENDING}.lock`;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      mkdirSync(lock);
    } catch (e) {
      if (e.code !== "EEXIST") return null;
      try {
        if (Date.now() - statSync(lock).mtimeMs > PENDING_TTL) rmdirSync(lock);
      } catch {}
      await delay(20);
      continue;
    }
    try {
      let saved;
      try {
        saved = JSON.parse(readFileSync(PENDING, "utf8"));
      } catch {}
      const now = Date.now();
      const entries = new Map(Object.entries(saved ?? {}).filter(([, p]) => p?.at <= now && now - p.at < PENDING_TTL));
      const previous = entries.get(session);
      entries.delete(session);
      if (replacement) entries.set(session, { ...replacement, at: now });
      const tmp = `${PENDING}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries([...entries].slice(-50))) + "\n", { mode: 0o600 });
      renameSync(tmp, PENDING);
      return previous;
    } catch {
      return null;
    } finally {
      try { rmdirSync(lock); } catch {}
    }
  }
  return null;
}

function play(id, parts, pendingSession) {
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
    pendingSession,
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
  log(`${tag} -> ${id ?? "no alert"}`);
  if (id) play(id, null, id === "approval" && liveLocal ? sessionId : null);
} else if (event === "PermissionRequest") {
  const id = c.hooks.permission ? "approval" : null;
  const parts = id && liveLocal ? permissionWords(input.tool_name, input.tool_input) : null;
  if (process.argv[2] === "--stash-permission") {
    if (id && liveLocal) await pendingPermission(sessionId, parts && { tool_name: input.tool_name, ...parts });
  } else {
    log(`${tag} -> ${id ?? "no alert"}`);
    if (id) play(id, parts);
  }
} else if (event === "Stop") {
  const turns = readTurns();
  const start = turns[session];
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
