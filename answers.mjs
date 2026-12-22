import { randomUUID } from "node:crypto";
import { loadConfig, popupBlocked } from "./core.mjs";
import { popupApproved, showCard } from "./popup.mjs";
import { isWaiting } from "./requests.mjs";

const display = (value) => String(value).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) =>
  `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export async function answerRequest(row, input, c, agent) {
  if (!row || popupBlocked(c)) return null;
  if (!["claude-code", "codex"].includes(agent)
    || (agent === "codex" && (row.kind === "plan" || (row.kind === "text" && input.permission_mode === "plan")))) return null;
  const event = input.hook_event_name;
  const toolInput = input.tool_input;
  const question = row.kind === "question";
  const questions = question ? toolInput?.questions ?? [toolInput] : [null];
  if (!Array.isArray(questions) || !questions.length || questions.length > 10) return null;
  if (question && new Set(questions.map((q) => q?.question)).size !== questions.length) return null;
  const missingPlan = row.kind === "plan" && (typeof toolInput?.plan !== "string" || !toolInput.plan.trim());
  const complete = missingPlan ? null : JSON.stringify(toolInput, null, 2);
  const detail = typeof complete === "string" ? display(complete) : "";
  const full = detail.length > 0 && detail.length <= 20_000;
  const accept = full && ["permission", "plan"].includes(row.kind) && popupApproved(c);
  const waiting = () => isWaiting(row.id);
  const answers = [];
  const deadline = Date.now() + c.popup.seconds * 1000;
  let decision;
  for (const q of questions) {
    const label = q?.question;
    if (question && (typeof label !== "string" || !label.trim() || label.length > 2000)) return null;
    const multi = q?.multiSelect === true;
    const options = Array.isArray(q?.options) ? q.options.map((o) => ({ label: o?.label, description: o?.description ?? "" })) : [];
    if (options.some((o) => typeof o.label !== "string" || !o.label || typeof o.description !== "string")) return null;
    if (new Set(options.map((o) => o.label)).size !== options.length) return null;
    const seconds = (deadline - Date.now()) / 1000;
    if (seconds <= 0) return null;
    const a = await showCard({
      id: answers.length ? randomUUID() : row.id, app: row.app, project: row.project, title: row.title, kind: row.kind,
      ask: display(label ?? row.need), detail: full ? detail : (row.kind === "text" ? "" : "The complete input cannot be shown here."),
      cwd: typeof input.cwd === "string" ? display(input.cwd) : null, options, multi, seconds: Math.ceil(seconds), theme: c.theme, accept,
    }, waiting);
    if (!a || !waiting() || Date.now() > deadline) return null;
    decision = a.decision;
    if (decision === "choose") {
      const selected = a.choices;
      if (!question || !Array.isArray(selected) || !selected.length || (!multi && selected.length !== 1)
        || new Set(selected).size !== selected.length || selected.some((s) => !options.some((o) => o.label === s))) return null;
      answers.push([label, selected.join(", ")]);
    } else if (decision === "change" && typeof a.text === "string" && a.text.trim() && a.text.length <= 20_000) {
      answers.push([label, a.text.trim()]);
    } else if (!["accept", "decline"].includes(decision) || (decision === "accept" && !accept)) return null;
    if (decision === "decline") break;
  }
  const latest = loadConfig();
  if (!latest.popup.enabled || popupBlocked(latest)) return null;
  if (decision === "accept" && !popupApproved(latest)) return null;
  if (!waiting()) return null;
  const user = "The user answered: ";
  const message = decision === "decline" ? "The user declined this." : user + answers.map(([label, text]) => question && answers.length > 1 ? `${label}: ${text}` : text).join("\n");
  if (event === "Stop") return { decision: "block", reason: message };
  const hook = (output) => ({ hookSpecificOutput: { hookEventName: event, ...output } });
  if (event === "PermissionRequest") return hook({ decision: decision === "accept" ? { behavior: "allow" } : { behavior: "deny", message } });
  if (event !== "PreToolUse") return null;
  if (agent === "claude-code" && question && decision !== "decline") {
    return hook({ permissionDecision: "allow", updatedInput: { ...toolInput, answers: Object.fromEntries(answers) } });
  }
  if (agent === "claude-code" && row.kind === "plan" && decision === "accept") return hook({ permissionDecision: "allow", updatedInput: toolInput });
  return hook({ permissionDecision: "deny", permissionDecisionReason: message });
}
