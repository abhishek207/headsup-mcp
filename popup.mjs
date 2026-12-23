import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants } from "node:fs";
import { join, resolve } from "node:path";
import { DATA, ROOT } from "./paths.mjs";
import { takeFileLock } from "./storage.mjs";
import { screenLocked, secretDelete, secretRead, secretSave } from "./platform/index.mjs";

export const trayProgram = join(DATA, "bin", "headsup-tray");
const service = () => "heads-up-popup-" + createHash("sha256").update(resolve(DATA)).digest("hex").slice(0, 20);
const confirmed = "approved-v1";
export const mac = () => process.platform === "darwin";
export function trayReady() {
  try { accessSync(trayProgram, constants.X_OK); return mac(); } catch { return false; }
}

export function popupApproved(c) {
  if (!c.answer.popup || !trayReady() || process.env.HEADS_UP_NO_KEYCHAIN === "1") return false;
  try { return secretRead(service()) === confirmed; } catch { return false; }
}

export async function confirmPopup(theme, signal) {
  if (!trayReady()) throw new Error("The Mac popup program is not installed.");
  if (process.env.HEADS_UP_NO_KEYCHAIN === "1") throw new Error("The system key store is unavailable.");
  if (screenLocked() || process.env.SSH_CONNECTION || process.env.SSH_CLIENT || process.env.SSH_TTY || process.env.CLAUDE_CODE_REMOTE === "true") return false;
  const answer = await showCard({
    id: randomUUID(), app: "other", kind: "confirm", ask: "Allow approval from Heads-up popups?",
    detail: "You can approve the exact action shown in a Heads-up popup. Each approval applies once. Programs running as you can also reach the system key store.",
    theme, seconds: 30, accept: true,
  }, () => !signal.aborted);
  if (signal.aborted || answer?.decision !== "accept") return false;
  secretSave(service(), "Heads-up popup approval", confirmed);
  if (secretRead(service()) !== confirmed) throw new Error("The system key store could not save the confirmation.");
  return true;
}

export function revokePopup() {
  if (mac() && process.env.HEADS_UP_NO_KEYCHAIN !== "1") secretDelete(service());
}

const mark = (c) => `⟦U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}⟧`;
// Marks whatever draws nothing, and spaces that end a line (a line's two indent spaces are ours).
export const visible = (text) => text
  .replace(/[\p{C}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u{16FE4}\u{13441}\u{13442}\u{1D159}⟦]/gu,
    (c) => c === "\n" || c === " " ? c : mark(c))
  .replace(/(?<!^ ?) +$/gm, (spaces) => mark(" ").repeat(spaces.length));

// Friendly headlines are only for the agents' own tools, by exact name. The first key shows without a label.
const shell = ["Run this command?", ["command", "cmd"]];
const edit = ["Edit this file?", ["file_path", "path", "command", "patch", "old_string", "new_string", "edits"]];
const toolCards = { Bash: shell, exec_command: shell, shell_command: shell, Edit: edit, MultiEdit: edit, apply_patch: edit,
  Write: ["Write this file?", ["file_path", "path", "content"]], WebFetch: ["Open this page?", ["url"]],
  ExitPlanMode: ["Approve this plan?", ["plan", "planFilePath"]] };
const isJson = (text) => { try { JSON.parse(text); return true; } catch { return false; } };
// Only our labels reach the left edge: later lines are indented. Text that reads as another type is quoted.
function show(value) {
  if (typeof value !== "string") return JSON.stringify(value, null, 2).replaceAll("\n", "\n  ");
  if (value.includes("\n")) return "\n  " + value.replaceAll("\n", "\n  ");
  return /^$|^ | $/.test(value) || isJson(value) ? JSON.stringify(value) : value;
}
const field = (key, value) => {
  const shown = show(value), name = /^[\w.-]+$/.test(key) && key !== "Tool" ? key : JSON.stringify(key);
  return name + (shown.startsWith("\n") ? ":" : ": ") + shown;
};
const head = (value) => {
  const shown = show(value);
  return shown.startsWith("\n") ? shown.slice(1) : /^(?:"(?:\\.|[^"\\])*"|[\w.-]+):( |$)/.test(shown) ? JSON.stringify(value) : shown;
};
export function describeTool(tool, args, plain) {
  const name = cleanCard(tool, 170) || "this tool";
  const [ask, keys] = plain && Object.hasOwn(toolCards, tool) ? toolCards[tool] : [];
  const main = keys?.filter((k) => Object.hasOwn(args, k));
  if (!main?.length) return { ask: `Allow ${name}?`, detail: visible(`Agent's input:\n${JSON.stringify(args, null, 2)}`) };
  return { ask, detail: visible([
    ...main.map((k) => k === keys[0] ? head(args[k]) : field(k, args[k])), "", `Tool: ${name}`,
    ...Object.keys(args).filter((k) => !main.includes(k)).map((k) => field(k, args[k])),
  ].join("\n")) };
}

const controls = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;
export function cleanCard(text, cap = Infinity, multiline = false) {
  if (typeof text !== "string") return "";
  return text.replace(controls, (c) => !multiline ? " " : /[\n\t]/.test(c) ? c : `\\u{${c.codePointAt(0).toString(16)}}`)
    .slice(0, cap).replace(/\p{Cs}/gu, "");
}

function parseCard(chunks, id) {
  const line = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  if (!/^[^\r\n]+\n$/.test(line)) return null;
  const a = JSON.parse(line);
  if (a?.id !== id) return null;
  const field = a.decision === "change" ? "text" : a.decision === "choose" ? "choices" : null;
  if (Object.keys(a).some((key) => key !== "id" && key !== "decision" && key !== field)) return null;
  if (field === "text") {
    if (typeof a.text !== "string" || /\p{Cs}/u.test(a.text)) return null;
    a.text = cleanCard(a.text).trim();
    if (!/[^\s\p{M}]/u.test(a.text)) return null;
  } else if (field === "choices") {
    if (!Array.isArray(a.choices) || !a.choices.length || a.choices.some((s) => typeof s !== "string")
      || new Set(a.choices).size !== a.choices.length) return null;
  } else if (!["accept", "decline"].includes(a.decision)) return null;
  return a;
}

export async function showCard(card, waiting = () => true, deadline = Date.now() + card.seconds * 1000) {
  if (!waiting()) return null;
  let unlock, slot = 0;
  for (; slot < 16; slot++) try { unlock = takeFileLock(join(DATA, `popup-slot-${slot}`), 0); break; } catch {}
  if (!unlock) return null;
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  const cancel = () => { abort(); setImmediate(() => process.exit(0)); };
  let child, reply, timer, check;
  try {
    child = spawn(trayProgram, ["card", "--data", DATA, "--node", process.execPath, "--cli", join(ROOT, "cli.mjs")], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
    const chunks = [];
    let bytes = 0;
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, cancel);
    timer = setTimeout(abort, Math.min(card.seconds * 1000, Math.max(0, deadline - Date.now())));
    check = setInterval(() => { try { if (!waiting()) abort(); } catch { abort(); } }, 100);
    child.once("exit", () => setTimeout(abort, 50).unref());
    child.stdin.on("error", abort);
    child.stdout.on("data", (chunk) => { if ((bytes += chunk.length) <= 32_000) chunks.push(chunk); else abort(); });
    const closed = once(child, "close", { signal: ctrl.signal });
    child.stdin.write(JSON.stringify({
      v: 1, project: null, title: null, cwd: null, options: [], multi: false, ...card, slot,
    }) + "\n");
    const [code] = await closed;
    if (code === 0 && waiting()) reply = parseCard(chunks, card.id);
  } catch { return null; } finally {
    clearTimeout(timer);
    clearInterval(check);
    for (const signal of ["SIGTERM", "SIGINT"]) process.off(signal, cancel);
    child?.stdin.end();
    if (!reply && child?.pid) try { process.kill(-child.pid, "SIGKILL"); } catch {}
    unlock();
  }
  return reply ?? null;
}
