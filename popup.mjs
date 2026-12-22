import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { join, resolve } from "node:path";
import { DATA } from "./paths.mjs";
import { takeFileLock } from "./storage.mjs";
import { secretDelete, secretRead, secretSave } from "./platform/index.mjs";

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
  const answer = await showCard({
    id: randomUUID(), app: "other", kind: "permission", ask: "Allow approval from Heads-up popups?",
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

export async function showCard(card, waiting = () => true) {
  if (!trayReady() || !waiting()) return null;
  const lease = claimSlot(join(DATA, "popup-slot-"), 16);
  if (!lease) return null;
  try {
    return await new Promise((done) => {
      const child = spawn(trayProgram, ["card"], { stdio: ["pipe", "pipe", "ignore"] });
      let out = "", closed = false;
      const finish = (answer) => {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        clearInterval(check);
        child.stdin.end();
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        done(answer);
      };
      const stillWaiting = () => { try { return waiting(); } catch { return false; } };
      const timeout = setTimeout(() => finish(null), card.seconds * 1000);
      const check = setInterval(() => { if (!stillWaiting()) finish(null); }, 250);
      child.on("error", () => finish(null));
      child.stdin.on("error", () => finish(null));
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        out += chunk;
        if (out.length > 32_000) finish(null);
      });
      child.on("close", (code) => {
        if (code !== 0 || !stillWaiting() || !/^[^\n]+\n$/.test(out)) return finish(null);
        try {
          const answer = JSON.parse(out);
          finish(answer?.id === card.id ? answer : null);
        } catch { finish(null); }
      });
      // Keep stdin open until the native card exits or this hook is cancelled.
      child.stdin.write(JSON.stringify({
        v: 1, project: null, title: null, cwd: null, options: [], multi: false, ...card, slot: lease.slot,
      }) + "\n");
    });
  } catch { return null; } finally { lease.release(); }
}
