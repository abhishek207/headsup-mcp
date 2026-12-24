import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA } from "./paths.mjs";
import { takeFileLock, withFileLock } from "./storage.mjs";
import { reminderMark, listWaiting } from "./requests.mjs";
import { resolve } from "./config.mjs";

const script = fileURLToPath(import.meta.url);
const lock = join(DATA, "reminder-lock-0");
export function startReminder() {
  try {
    withFileLock(lock, () => spawn(process.execPath, [script, "--worker"], {
      detached: true, stdio: "ignore", windowsHide: true,
    }).on("error", () => {}).unref(), 0);
  } catch {}
}

const remindsAny = (c) => c.statuses.reminder || Object.values(c.projects ?? {}).some((p) => p.alerts?.reminder?.enabled);

export async function remindDue(c, alert) {
  // The reminder can be off for everything and on for one project, or the other way round.
  if (!c.remind.enabled || !c.enabled || !remindsAny(c)) return null;
  let next = Infinity;
  for (const row of listWaiting({ reminders: true })) {
    const due = Date.parse(row.t) + c.remind.after_minutes * 60_000;
    const tool = row.kind !== "text";
    if (due > Date.now()) next = Math.min(next, due);
    else if (reminderMark(row.id, "reminded") && resolve(c, { alert: "reminder", project: row.project }).enabled.value
      && (tool ? c.hooks.permission : c.hooks.long_turn)) {
      await alert(row.alarm === "approval" ? "approval" : "input", { source: "hook:Reminder", app: row.app, project: row.project, title: row.title,
        need: row.need, meta: { session: row.session } }).done;
    }
  }
  return Number.isFinite(next) ? next : null;
}

if (process.argv[1] === script && process.argv[2] === "--worker") {
  let unlock;
  try { unlock = takeFileLock(lock, 40); } catch {}
  if (unlock) {
    let wake, watcher, retry;
    try {
      const { alert, loadConfig } = await import("./core.mjs");
      watcher = watch(join(DATA, "requests"), () => wake?.());
      for (;;) {
        const c = loadConfig();
        const next = await remindDue(c, alert);
        if (next === null) { retry = c.remind.enabled && c.enabled && remindsAny(c); break; }
        await new Promise((ok) => {
          const timer = setTimeout(ok, Math.max(0, next - Date.now()));
          wake = () => { clearTimeout(timer); ok(); };
        });
      }
    } finally { watcher?.close(); unlock(); }
    if (retry && listWaiting({ reminders: true }).length) startReminder();
  }
}
