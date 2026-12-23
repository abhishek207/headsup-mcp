import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { loadConfig, popupBlocked, projectFor, sessionTitle } from "./core.mjs";
import { cleanCard, popupApproved, showCard } from "./popup.mjs";
import { advanced, closeRequest, listWaiting, matchCall, validSession } from "./requests.mjs";

export const questionTool = /^(AskUserQuestion|request_user_input)([._].*)?$|[._]request_user_input([._].*)?$/i;
export const planTool = /^(ExitPlanMode|request_plan_approval)([._].*)?$/i;

function planMatches(input) {
  const { plan, planFilePath: file } = input;
  try {
    return typeof plan === "string" && plan.trim() && typeof file === "string" && isAbsolute(file)
      && statSync(file).size <= 80_000 && readFileSync(file, "utf8") === plan;
  } catch { return false; }
}

export async function answerRequest(input, agent) {
  const { hook_event_name: event, session_id: session, tool_input: args, cwd, last_assistant_message: last } = input;
  if (!validSession(session) || !["claude-code", "codex"].includes(agent)) return null;
  const tool = typeof input.tool_name === "string" ? input.tool_name : "";
  const text = event === "Stop", question = event === "PreToolUse" && questionTool.test(tool), plan = planTool.test(tool);
  if (text ? input.stop_hook_active || !last?.trim?.().endsWith("?") : !question && event !== "PermissionRequest") return null;
  if (agent === "codex" && (plan || (text && input.permission_mode === "plan")) || event === "PermissionRequest" && questionTool.test(tool)) return null;
  const c = loadConfig();
  if (!c.popup.enabled || popupBlocked(c)) return null;
  const kind = text ? "text" : question ? "question" : plan ? "plan" : "permission";
  const transcript = typeof input.transcript_path === "string" && isAbsolute(input.transcript_path) ? input.transcript_path : null;
  const bound = !text && matchCall(input);
  const row = { transcript, kind, t: new Date().toISOString(), offset: transcript && statSync(transcript, { throwIfNoEntry: false })?.size, ...bound };
  const waiting = () => !advanced(row);
  const paragraph = text ? last.trim().split(/\n\s*\n/).at(-1) : "";
  const detail = text ? paragraph : "Agent's input:\n" + JSON.stringify(args, null, 2);
  const complete = cleanCard(detail, Infinity, true).length <= 20_000;
  const accept = !text && !question && bound && /^[\w.-]{1,170}$/.test(tool) && args && Object.getPrototypeOf(args) === Object.prototype
    && complete && (!plan || planMatches(args)) && popupApproved(c);
  const questions = question ? args?.questions ?? [args] : [null];
  if (!Array.isArray(questions) || !questions.length || questions.length > 10
    || question && new Set(questions.map((q) => q?.question)).size !== questions.length) return null;
  let deadline;
  const app = process.env.CLAUDE_CODE_ENTRYPOINT === "t3-code" ? "t3" : agent;
  const project = typeof cwd === "string" ? projectFor(cwd) : null;
  const title = sessionTitle(process.env, session);
  const answers = [];
  let decision;
  for (const q of questions) {
    const label = q?.question;
    if (question && (typeof label !== "string" || !label.trim() || label.length > 2000)) return null;
    const multi = q?.multiSelect === true;
    const options = (Array.isArray(q?.options) ? q.options : []).slice(0, 20)
      .map((o) => ({ label: cleanCard(o?.label, 240), description: cleanCard(o?.description, 500) }));
    if (options.some((o) => !o.label) || new Set(options.map((o) => o.label)).size !== options.length) return null;
    const now = Date.now();
    deadline ??= now + c.popup.seconds * 1000;
    const seconds = Math.floor((deadline - now) / 1000);
    if (seconds < 1) return null;
    const ask = question ? cleanCard(label, 2000) : text ? "Reply to the agent?" : `Allow ${cleanCard(tool, 170) || "this tool"}?`;
    const a = await showCard({ id: randomUUID(), app, kind, project: cleanCard(project, 160), title: cleanCard(title, 160),
      cwd: cleanCard(cwd, 1024), ask, detail: text || complete ? cleanCard(detail, 20_000, true) : "The complete input cannot be shown here.",
      options, multi, seconds, theme: c.theme, accept: Boolean(accept) }, waiting, deadline);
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
  const latest = loadConfig();
  if (!latest.popup.enabled || popupBlocked(latest) || decision === "accept" && (!popupApproved(latest) || plan && !planMatches(args))
    || !waiting() || Date.now() >= deadline) return null;
  for (const r of listWaiting()) if (r.session === session && (text ? r.kind === "text" : bound && r.callId === bound.callId)) closeRequest(r.id);
  const message = decision === "decline" ? "The user declined this." : "The user answered: " +
    answers.map(([label, value]) => answers.length > 1 ? `${label}: ${value}` : value).join("\n");
  if (text) return { decision: "block", reason: message };
  const hook = (output) => ({ hookSpecificOutput: { hookEventName: event, ...output } });
  if (!question) return hook({ decision: decision === "accept" ? { behavior: "allow" } : { behavior: "deny", message } });
  if (agent === "claude-code" && decision !== "decline")
    return hook({ permissionDecision: "allow", updatedInput: { ...args, answers: Object.fromEntries(answers) } });
  return hook({ permissionDecision: "deny", permissionDecisionReason: message });
}
