import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA } from "./paths.mjs";
import { takeFileLock, withFileLock } from "./storage.mjs";
import { reminderMark, listWaiting } from "./requests.mjs";

const script = fileURLToPath(import.meta.url);
const lock = join(DATA, "reminder-lock-0");
export function startReminder() {
  try {
    withFileLock(lock, () => spawn(process.execPath, [script, "--worker"], {
      detached: true, stdio: "ignore", windowsHide: true,
    }).on("error", () => {}).unref(), 0);
  } catch {}
}

export async function remindDue(c, alert) {
  if (!c.remind.enabled || !c.enabled || !c.statuses.reminder) return null;
  let next = Infinity;
  for (const row of listWaiting({ reminders: true })) {
    const due = Date.parse(row.t) + c.remind.after_minutes * 60_000;
    const tool = row.kind !== "text";
    if (due > Date.now()) next = Math.min(next, due);
    else if (reminderMark(row.id, "reminded") && (tool ? c.hooks.permission : c.hooks.long_turn)) {
      const status = tool ? "approval" : "input";
      await alert(status, { source: "hook:Reminder", app: row.app, project: row.project, title: row.title,
        need: row.need, meta: { session: row.session } }).done;
    }
  }
  return Number.isFinite(next) ? next : null;
}

if (process.argv[1] === script && process.argv[2] === "--worker") {
  let unlock;
  try { unlock = takeFileLock(lock, 40); } catch {}
  if (unlock) {
    const { alert, loadConfig } = await import("./core.mjs");
    let wake, watcher, retry;
    try {
      watcher = watch(join(DATA, "requests"), () => wake?.());
      for (;;) {
        const c = loadConfig();
        const next = await remindDue(c, alert);
        if (next === null) { retry = c.remind.enabled && c.enabled && c.statuses.reminder; break; }
        await new Promise((ok) => {
          const timer = setTimeout(ok, Math.max(0, next - Date.now()));
          wake = () => { clearTimeout(timer); ok(); };
        });
      }
    } finally { watcher?.close(); unlock(); }
    if (retry && listWaiting({ reminders: true }).length) startReminder();
  }
}
