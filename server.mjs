#!/usr/bin/env node
// heads-up: a tiny zero-dependency MCP server (stdio) that plays a short
// voice line on the user's computer so they hear when Claude needs them or has
// finished: a pre-recorded line, or Claude's own words recorded with the free
// local voice or the user's ElevenLabs or Sarvam key. Guardrails and settings live in core.mjs and
// config.json; run `headsup` for the settings page.

import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { ROOT, STATUSES, TEMPLATES, agentInstructions, alert, detectorProblems, loadConfig, projectFor, sessionKey, sessionTitle, textFor } from "./core.mjs";

const config = loadConfig();
const PREPARE_WAIT_MS = 15_000; // how long the tool waits for a live line to be recorded
// The user's instructions for agents, from the settings page. Read once, when the session starts.
const USER_NOTE = agentInstructions(config);
let app = "other";

function clientApp(name) {
  const client = typeof name === "string" ? name.trim().toLowerCase().replace(/\s+/g, "-") : "";
  if (process.env.CLAUDE_CODE_ENTRYPOINT === "t3-code") return "t3";
  if (/^(claude-?(code|cli)|claude)$/.test(client)) return "claude-code";
  if (/^codex(?:-|$)/.test(client)) return "codex";
  if (/^(?:google-)?antigravity(?:-|$)/.test(client)) return "antigravity";
  return "other";
}

const TOOL = {
  name: "notify_user",
  description:
    "Play a short spoken alert on the user's computer speakers so they can come back to it. " +
    "Call it once at the end of a turn (or when starting something long), picking the status that matches why you stopped:\n" +
    TEMPLATES.map((t) => `- ${t.id}: ${t.when} ("${textFor(t.id, config)}")`).join("\n") +
    `\nThe user chose ${config.say.detail} alerts. ${config.say.detail === "detailed" ? "Include more when you have useful details." : "Leave more out."}` +
    " No code, paths, links, IDs or secrets in spoken fields." +
    "\nTheir settings (off switch, mute, quiet hours, location lock, cooldown) may block it; a skipped alert is not an error, so don't retry." +
    (USER_NOTE ? "\n\n" + USER_NOTE : ""),
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: Object.keys(STATUSES) },
      repeat: {
        type: "integer",
        minimum: 1,
        maximum: 3,
        default: 1,
        description: "How many times to play the line (use 2 for something urgent).",
      },
      where: {
        type: "string",
        description: 'Name the work as the user knows it, with its kind. Use their exact title when given, else a few words for the task. Never invent a title or give a path or ID. Example: "the checkout refunds thread".',
      },
      need: {
        type: "string",
        description: 'One first-person sentence with the exact ask and its options, or what finished and that you need nothing. Example: "I need you to choose instant refunds or nightly batches."',
      },
      why: {
        type: "string",
        description: 'One sentence about why it matters or what is waiting. Example: "The checkout change is waiting on this choice."',
      },
      more: {
        type: "string",
        description: 'What you did, the trade-offs and your recommendation. Example: "Both flows passed tests. I recommend batches because they cost less, though refunds will arrive later."',
      },
      message: {
        type: "string",
        maxLength: 2000,
        description: 'Legacy single-line form when you cannot split the fields. No code, paths, links or secrets. Example: "I need your review of the refund options."',
      },
      folder: {
        type: "string",
        maxLength: 1000,
        description:
          "The absolute path of the folder this work happened in. Pass it whenever that isn't the folder the session started in " +
          "(you changed into another repo, or work in a subfolder of a parent like ~/Dev), so the greeting names the right project. " +
          "It's only used to look up the project's name.",
      },
      volume: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description: "Optional target volume %. Leave it out: volume is handled automatically within their safety caps.",
      },
    },
    required: ["status", "where", "need"],
  },
};

// The user's project folder. Claude Code starts the server there; Codex starts plugin
// servers in the plugin's own folder, so use the PWD inherited from the session instead.
// If all we can see is our own folder (or something inside it), there's no project to name.
const projectDir = () => {
  const dir = resolve(process.cwd() === ROOT && process.env.PWD ? process.env.PWD : process.cwd());
  return dir === ROOT || dir.startsWith(ROOT + sep) ? null : dir;
};

// The folder the agent says it worked in, if it's a real one; else where the session started.
const workDir = (folder) => {
  if (typeof folder !== "string" || !isAbsolute(folder)) return projectDir();
  try {
    const dir = resolve(folder);
    return statSync(dir).isDirectory() && dir !== ROOT && !dir.startsWith(ROOT + sep) ? dir : projectDir();
  } catch {
    return projectDir();
  }
};

// Each alert runs in a detached worker (this file with --alert) that records and plays it
// on its own, so it finishes even when the session ends right after the call: Claude Code
// kills its MCP servers within half a second of exiting. The worker reports two lines on
// stdout: alert()'s answer at once, then what will be spoken once it's recorded.
function runAlert(status, opts) {
  const since = performance.timeOrigin + performance.now();
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url), "--alert"], { detached: true, stdio: ["pipe", "pipe", "ignore"], env: process.env });
  p.unref();
  p.stdin.end(JSON.stringify({ status, opts: { ...opts, since } }));
  const lines = [];
  const waiting = [];
  let buf = "";
  const take = () => new Promise((ok) => (lines.length ? ok(lines.shift()) : waiting.push(ok)));
  const give = (x) => (waiting.length ? waiting.shift()(x) : lines.push(x));
  p.stdout.on("data", (d) => {
    buf += d;
    for (let nl; (nl = buf.indexOf("\n")) >= 0; buf = buf.slice(nl + 1)) {
      try {
        give(JSON.parse(buf.slice(0, nl)));
      } catch {
        // not ours
      }
    }
  });
  p.on("close", () => {
    while (waiting.length) give(null);
  });
  p.on("error", (e) => give({ ok: false, error: `couldn't start the alert: ${e.message}` }));
  return { first: take(), prepared: take() };
}

// The worker: one alert, then exit when it has played.
async function worker() {
  process.stdout.on("error", () => {}); // the session may be gone by now; keep playing
  const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  const { status, opts } = JSON.parse(readFileSync(0, "utf8"));
  const r = alert(status, opts);
  say({ ok: r.ok, played: r.played, reason: r.reason, error: r.error, line: r.line });
  if (r.prepared) {
    const { live, line, note, stopped } = await r.prepared;
    say({ live, line, note, stopped });
  }
  if (r.done) await r.done;
  process.exit(0);
}

async function callTool(args) {
  const { status, repeat, volume, folder, where, need, why, more, message } = args ?? {};
  const w = runAlert(status, {
    repeat: Number(repeat) || 1, volume, project: projectFor(workDir(folder)), title: sessionTitle(),
    app, where, need, why, more, message, meta: sessionKey() ? { session: sessionKey() } : {},
  });
  const r = (await w.first) ?? { ok: false, error: "the alert stopped before it started" };
  if (!r.ok) return { isError: true, content: [{ type: "text", text: r.error }] };
  if (!r.played) return { content: [{ type: "text", text: `Not played: ${r.reason.replace(/\.$/, "")}. This is the user's setting; don't retry.` }] };
  // Wait for the recording so the answer says what was actually spoken.
  const p = await Promise.race([w.prepared, new Promise((ok) => setTimeout(() => ok(null), PREPARE_WAIT_MS).unref())]);
  if (p?.stopped) return { content: [{ type: "text", text: "Stopped before speaking." }] };
  if (!p) return { content: [{ type: "text", text: `Recording "${r.line}"; it plays when ready.` }] };
  const sentWords = [need, message].some((value) => typeof value === "string" && value.trim());
  const text = p.live || !sentWords ? `Playing "${p.line}"` : `Playing "${p.line}" (your message wasn't spoken: ${p.note ?? "it couldn't be recorded"}; don't retry)`;
  return { content: [{ type: "text", text }] };
}

async function handle(msg) {
  switch (msg.method) {
    case "initialize":
      app = clientApp(msg.params?.clientInfo?.name);
      return {
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "heads-up", version: "1.8.0" },
        // Claude Code puts server instructions in the agent's system prompt.
        ...(USER_NOTE && { instructions: USER_NOTE }),
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: [TOOL] };
    case "tools/call":
      if (msg.params?.name !== TOOL.name) throw { code: -32602, message: `Unknown tool ${msg.params?.name}` };
      return callTool(msg.params.arguments);
    default:
      throw { code: -32601, message: `Method not found: ${msg.method}` };
  }
}

// Claude Code shows server stderr in its MCP logs; say so if calls or Focus / Do Not Disturb can't be detected.
for (const p of detectorProblems()) process.stderr.write(`heads-up: ${p}\n`);

const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");

// Replies go out as each call finishes, so a live line being recorded doesn't hold up a ping.
if (process.argv[2] === "--alert") await worker();
else createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  if (msg.id === undefined) return; // notification (e.g. notifications/initialized)
  try {
    send({ jsonrpc: "2.0", id: msg.id, result: await handle(msg) });
  } catch (e) {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } });
  }
});

