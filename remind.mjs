import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DATA } from "./paths.mjs";
import { claimSlot } from "./popup.mjs";
import { claimReminder, listWaiting } from "./requests.mjs";

const script = fileURLToPath(import.meta.url);
const lock = join(DATA, "reminder-lock-");
export function startReminder() {
  const trial = claimSlot(lock, 1);
  if (!trial) return;
  trial.release();
  const child = spawn(process.execPath, [script, "--worker"], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

export async function remindDue(c, alert) {
  if (!c.remind.enabled) return null;
  let next = Infinity;
  for (const row of listWaiting({ reminders: true })) {
    const due = Date.parse(row.t) + c.remind.after_minutes * 60_000;
    if (due > Date.now()) next = Math.min(next, due);
    else if (claimReminder(row.id)) {
      const status = ["permission", "plan"].includes(row.kind) ? "approval" : "input";
      await alert(status, { source: "hook:Reminder", app: row.app, project: row.project, title: row.title,
        need: row.need, meta: { session: row.session } }).done;
    }
  }
  return Number.isFinite(next) ? next : null;
}

if (process.argv[1] === script && process.argv[2] === "--worker") {
  const lease = claimSlot(lock, 1);
  if (lease) {
    const { alert, loadConfig } = await import("./core.mjs");
    let checked;
    try {
      for (;;) {
        checked = Date.now();
        const next = await remindDue(loadConfig(), alert);
        if (next === null) break;
        await sleep(Math.max(100, Math.min(1000, next - Date.now())));
      }
    } finally { lease.release(); }
    if (loadConfig().remind.enabled && listWaiting({ reminders: true }).some((row) => Date.parse(row.t) >= checked)) startReminder();
  }
}
