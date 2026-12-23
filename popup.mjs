import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { join, resolve } from "node:path";
import { DATA } from "./paths.mjs";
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

export function claimSlot(prefix, count) {
  for (let slot = 0; slot < count; slot++) {
    try { return { slot, release: takeFileLock(prefix + slot, 0) }; } catch {}
  }
  return null;
}

const controls = /[\p{Cc}\p{Cf}\p{Cs}]/gu;
export function cleanCard(text, cap = Infinity, multiline = false) {
  return typeof text === "string" ? text.replace(controls, (c) => multiline && /[\n\t]/.test(c) ? c : " ").slice(0, cap).replace(/\p{Cs}/gu, "") : "";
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
  const lease = claimSlot(join(DATA, "popup-slot-"), 16);
  if (!lease) return null;
  try {
    return await new Promise((done) => {
      const child = spawn(trayProgram, ["card"], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
      const chunks = [];
      let bytes = 0, closed = false, drain;
      const finish = (answer) => {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        clearTimeout(drain);
        clearInterval(check);
        for (const signal of ["SIGTERM", "SIGINT"]) process.off(signal, cancel);
        child.stdin.end();
        if (!answer && child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch {}
        done(answer);
      };
      const cancel = () => { finish(null); lease.release(); setImmediate(() => process.exit(0)); };
      const stillWaiting = () => { try { return waiting(); } catch { return false; } };
      const timeout = setTimeout(() => finish(null), Math.min(card.seconds * 1000, Math.max(0, deadline - Date.now())));
      const check = setInterval(() => { if (!stillWaiting()) finish(null); }, 250);
      for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, cancel);
      child.on("error", () => finish(null));
      child.stdin.on("error", () => finish(null));
      child.stdout.on("data", (chunk) => {
        if ((bytes += chunk.length) > 32_000) finish(null);
        else chunks.push(chunk);
      });
      child.on("exit", () => { drain = setTimeout(() => finish(null), 50); });
      child.on("close", (code) => {
        try { finish(code === 0 && stillWaiting() ? parseCard(chunks, card.id) : null); }
        catch { finish(null); }
      });
      child.stdin.write(JSON.stringify({
        v: 1, project: null, title: null, cwd: null, options: [], multi: false, ...card, slot: lease.slot,
      }) + "\n");
    });
  } catch { return null; } finally { lease.release(); }
}
