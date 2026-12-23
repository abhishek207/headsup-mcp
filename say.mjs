import { cleanMessage, sentenceList } from "./speech.mjs";

export const SAY_LEVELS = Object.freeze(["short", "brief", "detailed"]);
const LIMITS = { short: 160, brief: 360, detailed: Infinity };
const spoken = (value) => typeof value === "string" ? cleanMessage(value, Infinity) : "";
function fit(text, limit, required) {
  if (text.length <= limit) return text;
  let whole = "";
  for (const sentence of sentenceList(text)) {
    const next = whole ? `${whole} ${sentence}` : sentence;
    if (next.length > limit) break;
    whole = next;
  }
  if (whole) return whole;
  return required && limit >= 2 ? cleanMessage(text, limit) : "";
}

const nameKey = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const names = (text, name) => Boolean(nameKey(name)) && ` ${nameKey(text)} `.includes(` ${nameKey(name)} `);
const barePlace = (text) => spoken(text).replace(/[.!?]+$/, "");

function placeLine(title, where, project, body) {
  const thread = barePlace(title).replace(/^thread:\s*/i, "");
  const place = thread || barePlace(where).replace(/^this is(?:\s+|$)/i, "");
  const extra = project && !names(place, project) && !names(body, project) ? project : "";
  if (!place || names(body, place.replace(/^the\s+/i, ""))) return extra ? `This is ${extra}.` : "";
  return `${thread ? "Thread:" : "This is"} ${place}${extra ? `, in ${extra}` : ""}.`;
}

// The limit applies to the live text after the greeting. Body parts compete for
// space in order. Fit the ask before allocating any room for the place.
export function sayLine({ detail = "brief", limit = 360, place = true, title, where, project, need, why, more, message }) {
  const cap = Math.min(limit, LIMITS[detail] ?? LIMITS.brief);
  const structured = spoken(need);
  const body = structured || spoken(message);
  if (!body) return "";
  const first = sentenceList(body)[0];
  const room = Math.max(Math.floor(cap / 3), cap - first.length - 1);
  const labelFor = (text) => fit(placeLine(title, where, barePlace(project), text), room, true);
  let line = fit(body, cap, true);
  let label = place ? labelFor(line) : "";
  if (label) {
    line = fit(body, cap - label.length - 1, true);
    label = labelFor(line);
    line = fit(body, cap - (label ? label.length + 1 : 0), true);
  }
  if (label) line = `${label} ${line}`;
  if (!structured || detail === "short") return line;
  for (const part of detail === "detailed" ? [why, more] : [why]) {
    const text = spoken(part);
    if (!text) continue;
    const next = fit(text, cap - line.length - 1, false);
    if (next) line += ` ${next}`;
    if (next !== text) break;
  }
  return line;
}

// Hook input is untrusted text. Omit markup that could expose code or link targets.
function prose(value) {
  if (typeof value !== "string") return "";
  let fence = "";
  return value.split(/\r?\n/).flatMap((line, i, lines) => {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = "";
      return [];
    }
    if (marker) fence = marker;
    if (marker || /^\s*#|^ {4}|^\t|\||^\s*\[[^\]]+\]:|^\s*(?:[-=]\s*){3,}$/.test(line)) return [];
    if (/^\s*(?:={3,}|-{3,})\s*$/.test(lines[i + 1] ?? "")) return [];
    return [line.replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")];
  }).join(" ")
    .replace(/!?(?:\[[^\]]*\])(?:\([^)]*\)|\[[^\]]*\])/g, " ")
    .replace(/`+[^`]*`+/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, (url) => url.match(/[.!?,;:]+$/)?.[0] ?? " ")
    .replace(/(?:^|\s)\S*[\\/]\S+/g, (path) => " a file" + (path.match(/[.!?,;:]+$/)?.[0] ?? ""));
}

export function stopWords(message) {
  const parts = sentenceList(spoken(prose(message)));
  if (!parts.length) return null;
  const question = /\?$/.test(parts.at(-1));
  const asked = question ? parts.pop() : parts.shift();
  const why = question ? parts.pop() : parts.shift();
  return { status: question ? "input" : "completed", need: asked, why, more: fit(parts.join(" "), 600, true) };
}

const phrase = (value, limit = 160) => cleanMessage(prose(value), limit).replace(/[.!?]+$/, "");
export const cleanTitle = (value) => phrase(value, 81);
const approval = (action) => ({ need: `I need your approval to ${action}.` });

export function permissionWords(tool, input) {
  if (typeof tool !== "string") return null;
  if (/^(Bash|exec_command)$/i.test(tool)) {
    const words = (value) => new Set(typeof value === "string" ? value.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) : null);
    const description = typeof input?.description === "string" ? input.description : "";
    const command = words(input?.command ?? input?.cmd), proseWords = words(description);
    const overlap = [...command].filter((word) => proseWords.has(word)).length;
    const shell = /(?:^|\s)(?:--?\w|\w+=\S|[|<>]{1,2}(?=\s|$)|(?:[.~]?[\\/]|[A-Za-z]:\\)\S)|\S\|\S|\b[\w.-]+[/\\][\w.-]+\.\w+\b/;
    const desc = shell.test(description) || overlap >= Math.max(2, Math.floor(command.size / 2) + 1) ? "" : phrase(description, 240);
    return approval(desc ? `run a command: ${desc}` : "run a command");
  }
  if (/^(Edit|MultiEdit|Write|NotebookEdit|apply_patch)$/i.test(tool)) return approval("edit a file");
  if (/^(WebFetch|web_fetch)$/i.test(tool)) return approval("open a web page");
  if (/^ExitPlanMode$/i.test(tool)) return { need: "The plan is ready and I need your approval." };
  if (/^(AskUserQuestion|request_user_input)([._].*)?$|[._]request_user_input([._].*)?$/i.test(tool)) {
    const q = Array.isArray(input?.questions) ? input.questions.find((item) => phrase(item?.question)) : input;
    const question = phrase(q?.question);
    if (!question) return null;
    const options = (Array.isArray(q.options) ? q.options : [])
      .slice(0, 6).map((option) => phrase(option?.label ?? option, 55)).filter(Boolean);
    return { need: `${question}?`, ...(options.length && { why: `The options are ${options.join(", ")}.` }) };
  }
  const mcp = tool.match(/^mcp__([\w-]{1,80})__([\w-]{1,80})$/);
  if (!mcp) return null;
  const [server, action] = mcp.slice(1).map((name) => phrase(name.replace(/[_-]+/g, " ")));
  return server && action ? approval(`use ${action} from ${server}`) : null;
}
