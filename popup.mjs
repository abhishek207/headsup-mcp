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
