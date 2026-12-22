import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { DATA, ROOT } from "./paths.mjs";
import { mac, trayProgram, trayReady } from "./popup.mjs";

const label = "app.heads-up.tray." + createHash("sha256").update(DATA).digest("hex").slice(0, 12);
const job = () => `gui/${process.getuid()}`;
const plist = join(DATA, `${label}.plist`);
const loginPlist = () => join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const launch = (...args) => spawnSync("/bin/launchctl", args, { encoding: "utf8" });
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const jobState = () => launch("print", `${job()}/${label}`);
export const trayRunning = () => mac() && /^\s*state = running$/m.test(jobState().stdout ?? "");
export function setTray(on, login = false) {
  if (!mac()) { if (on) throw new Error("Mac only for now."); return; }
  if (!on) {
    if (jobState().status === 0 && launch("bootout", `${job()}/${label}`).status !== 0 && jobState().status === 0) throw new Error("Could not stop the menu bar icon.");
    rmSync(loginPlist(), { force: true });
    rmSync(plist, { force: true });
    return;
  }
  if (!trayReady()) throw new Error("The Mac menu bar program is not installed.");
  const args = [trayProgram, "tray", "--data", DATA, "--node", process.execPath, "--cli", join(ROOT, "cli.mjs")];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>${label}</string>
<key>RunAtLoad</key><true/><key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join("")}</array>
</dict></plist>
`;
  const running = trayRunning();
  const write = (file) => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, body, { mode: 0o600, flag: "wx" });
    try { renameSync(temp, file); } finally { rmSync(temp, { force: true }); }
  };
  if (!running) {
    write(plist);
    const result = jobState().status === 0 ? launch("kickstart", `${job()}/${label}`) : launch("bootstrap", job(), plist);
    if (result.status !== 0 && !trayRunning()) throw new Error("Could not start the menu bar icon from this Mac login.");
  }
  try {
    if (login) write(loginPlist());
    else rmSync(loginPlist(), { force: true });
  } catch (e) {
    if (!running) launch("bootout", `${job()}/${label}`);
    throw e;
  }
}
