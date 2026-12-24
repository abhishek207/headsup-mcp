// CommonJS on purpose: with popups off this costs Node's start-up and one file read. ES modules add to that.
const { accessSync, closeSync, constants, fstatSync, openSync, readFileSync, readSync, statSync, writeSync } = require("node:fs");
const { homedir } = require("node:os");
const { isAbsolute, join } = require("node:path");
const questionTool = /^(AskUserQuestion|request_user_input)([._].*)?$|[._]request_user_input([._].*)?$/i;

function planMatches({ plan, planFilePath: file }) {
  if (typeof plan !== "string" || !plan.trim() || /\p{Cs}/u.test(plan) || typeof file !== "string" || !isAbsolute(file)) return false;
  const shown = Buffer.from(plan);
  if (shown.length > 80_000) return false;
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return false;
    const disk = Buffer.alloc(shown.length + 1);
    return readSync(fd, disk) === shown.length && disk.subarray(0, shown.length).equals(shown);
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

async function main() {
  const env = process.env;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY || env.CLAUDE_CODE_REMOTE === "true"
    || /^sdk/.test(env.CLAUDE_CODE_ENTRYPOINT ?? "") || env.CLAUDE_CODE_SESSION_ATTENDED === "0") process.exit(0);
  const data = env.HEADS_UP_HOME || join(homedir(), "Library", "Application Support", "heads-up");
  if (JSON.parse(readFileSync(join(data, "config.json"), "utf8"))?.popup?.enabled !== true) process.exit(0);
  accessSync(join(data, "bin", "headsup-tray"), constants.X_OK);
  const result = await answerRequest(JSON.parse(readFileSync(0, "utf8")), process.argv[2]);
  if (result) writeSync(1, result);
}
if (process.platform === "darwin") main().catch(() => { /* The agent's prompt handles unanswered requests. */ });

async function answerRequest(input, agent) {
  const { hook_event_name: event, session_id: session, tool_input: args, cwd, last_assistant_message: last } = input;
  const { advanced, validSession } = await import("./requests.mjs");
  if (!validSession(session) || !["claude-code", "codex"].includes(agent)) return null;
  const tool = typeof input.tool_name === "string" ? input.tool_name : "";
  const text = event === "Stop", question = event === "PreToolUse" && questionTool.test(tool), plan = tool === "ExitPlanMode";
  if (text ? input.stop_hook_active || !last?.trim?.().endsWith("?") : !question && event !== "PermissionRequest") return null;
  if (agent === "codex" && (/^(ExitPlanMode|request_plan_approval)([._]|$)/i.test(tool) || (text && input.permission_mode === "plan")) || event === "PermissionRequest" && questionTool.test(tool)) return null;
  const { loadConfig, popupBlocked, projectFor, quietEnd, sessionTitle } = await import("./core.mjs");
  const { cleanCard, describeTool, popupApproved, showCard, visible } = await import("./popup.mjs");
  const c = loadConfig();
  const project = typeof cwd === "string" ? projectFor(cwd) : null;
  if (!c.popup.enabled || popupBlocked(c, project)) return null;
  const kind = text ? "text" : question ? "question" : plan ? "plan" : "permission";
  const transcript = typeof input.transcript_path === "string" && isAbsolute(input.transcript_path) ? input.transcript_path : null;
  const row = { transcript, card: true, callId: input.tool_use_id ?? input.call_id ?? null };
  try { row.offset = transcript && statSync(transcript, { throwIfNoEntry: false })?.size; } catch {}
  const empty = Buffer.alloc(0);
  let quietCheck = 0, quiet = false;
  const waiting = () => {
    writeSync(1, empty);
    const now = Date.now();
    if (now >= quietCheck) { quiet = Boolean(quietEnd(now)); quietCheck = now + 500; }
    return !quiet && (row.offset == null || !advanced(row));
  };
  const paragraph = text ? last.trim().split(/\n\s*\n/).at(-1) : "";
  const plain = args != null && Object.getPrototypeOf(args) === Object.prototype;
  const display = text ? { ask: "Reply to the agent?", detail: visible(paragraph) } : describeTool(tool, args, plain);
  const { detail } = display;
  const complete = detail.length <= 16_384;
  const folder = typeof cwd === "string" ? visible(cwd).replaceAll("\n", "⟦U+000A⟧") : "";
  const accept = !text && !question && /^[\w.-]{1,170}$/.test(tool) && plain
    && complete && folder === (cwd ?? "") && folder.length <= 256 && (!plan || planMatches(args)) && popupApproved(c);
  const questions = question ? args?.questions ?? [args] : [null];
  if (!Array.isArray(questions) || !questions.length || questions.length > 10
    || question && new Set(questions.map((q) => q?.question)).size !== questions.length) return null;
  const invisible = (label) => !/[^ \p{M}]/u.test(visible(cleanCard(label, 240)).replace(/⟦U\+[0-9A-F]+⟧/g, ""));
  if (question && questions.some((q) => Array.isArray(q?.options) && q.options.some((o) => invisible(o?.label)))) return null;
  let deadline;
  const app = process.env.CLAUDE_CODE_ENTRYPOINT === "t3-code" ? "t3" : agent;
  const title = sessionTitle(process.env, session);
  const answers = [];
  let decision;
  for (const q of questions) {
    const label = q?.question;
    if (question && (typeof label !== "string" || !label.trim() || label.length > 2000)) return null;
    const multi = q?.multiSelect === true;
    const options = (Array.isArray(q?.options) ? q.options : []).slice(0, 20)
      .map((o) => ({ label: cleanCard(o?.label, 240), description: cleanCard(o?.description, 500) }));
    if (new Set(options.map((o) => o.label)).size !== options.length) return null;
    const now = Date.now();
    deadline ??= now + c.popup.seconds * 1000;
    const seconds = Math.floor((deadline - now) / 1000);
    if (seconds < 1) return null;
    const ask = question ? cleanCard(label, 2000) : display.ask;
    const a = await showCard({ id: crypto.randomUUID(), app, kind, project: cleanCard(project, 160), title: cleanCard(title, 160),
      cwd: folder.length > 256 ? `${folder.slice(0, 256).replace(/\p{Cs}$/u, "")}…` : folder, ask, detail: text || complete ? detail.slice(0, 16_384).replace(/\p{Cs}$/u, "") : "The complete input cannot be shown here.",
      options, multi, seconds, theme: c.theme, accept: Boolean(accept), ...(complete ? {} : { detailComplete: false }), ...(plan && { decline: true }) }, waiting, deadline);
    if (!a || Date.now() >= deadline) return null;
    decision = a.decision;
    if (decision === "choose") {
      const selected = a.choices;
      if (!question || (!multi && selected.length !== 1) || selected.some((s) => !options.some((o) => o.label === s))) return null;
      answers.push([label, selected.join(", ")]);
    } else if (decision === "change") answers.push([label, a.text]);
    else if (decision === "decline") break;
    else if (decision !== "accept" || !accept) return null;
    if (answers.reduce((size, [key, value]) => size + (key?.length ?? 0) + value.length + 3, 0) > 7980) return null;
  }
  const message = decision === "decline" ? "The user declined this." : "The user answered: " +
    answers.map(([label, value]) => answers.length > 1 ? `${label}: ${value}` : value).join("\n");
  const hook = (output) => ({ hookSpecificOutput: { hookEventName: event, ...output } });
  let result;
  if (text) result = { decision: "block", reason: message };
  else if (!question) result = hook({ decision: decision === "accept"
    ? { behavior: "allow", ...(plan && { updatedInput: args }) } : { behavior: "deny", message } });
  else if (agent === "claude-code" && decision !== "decline")
    result = hook({ permissionDecision: "allow", updatedInput: { ...args, answers: Object.fromEntries(answers) } });
  else result = hook({ permissionDecision: "deny", permissionDecisionReason: message });
  const reply = JSON.stringify(result) + "\n";
  const latest = loadConfig();
  if (!latest.popup.enabled || popupBlocked(latest, project) || decision === "accept" && (!popupApproved(latest) || plan && !planMatches(args))
    || Date.now() >= deadline || !waiting()) return null;
  return reply;
}
