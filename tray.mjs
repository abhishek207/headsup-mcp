import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { DATA, ROOT } from "./paths.mjs";
import { mac, trayProgram, trayReady } from "./popup.mjs";
import { atomicWrite } from "./storage.mjs";
import { playbackPath } from "./core.mjs";
import { loadConfig, updateConfig } from "./config.mjs";

const data = resolve(DATA);
const label = "app.heads-up.tray." + createHash("sha256").update(data).digest("hex").slice(0, 12);
const plist = join(data, `${label}.plist`);
const launch = (...args) => spawnSync("/bin/launchctl", args, { encoding: "utf8" });
const domain = () => `gui/${process.getuid()}`;
const job = () => `${domain()}/${label}`;
const running = (state) => /^\s*state = running$/m.test(state.stdout ?? "");
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const trayRunning = () => mac() && running(launch("print", job()));
const pause = new Int32Array(new SharedArrayBuffer(4));
export function setTray(on, login = false) {
  if (!mac()) throw new Error("Mac only for now.");
  const home = homedir();
  const loginPlist = join(home, "Library", "LaunchAgents", `${label}.plist`);
  const state = launch("print", job());
  if (!on || !running(state)) {
    if (on && !trayReady()) throw new Error("The Mac menu bar program is not installed.");
    if (state.status === 0 && ![0, 3].includes(launch("bootout", job()).status) && launch("print", job()).status === 0) throw new Error("Could not stop the menu bar icon.");
  }
  const save = (enabled, start_at_login) => updateConfig((c) => { c.tray.enabled = enabled; c.tray.start_at_login = start_at_login; });
  if (!on) {
    rmSync(plist, { force: true });
    rmSync(loginPlist, { force: true });
    return save(false, false);
  }
  const shim = join(home, ".local", "bin", "headsup");
  const [node, cli] = existsSync(shim) ? ["/bin/sh", shim] : [process.execPath, join(ROOT, "cli.mjs")];
  const args = [trayProgram, "tray", "--data", data, "--node", node, "--cli", cli];
  const playing = playbackPath();
  if (playing) args.push("--playing", playing);
  const body = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>Label</key><string>${label}</string><key>RunAtLoad</key><true/>
<key>EnvironmentVariables</key><dict><key>HEADS_UP_HOME</key><string>${xml(data)}</string></dict>
<key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join("")}</array>
</dict></plist>\n`;
  const previous = loadConfig().tray;
  const wasRunning = running(state);
  atomicWrite(plist, body);
  save(true, login);
  try {
    if (!wasRunning && launch("bootstrap", domain(), plist).status !== 0)
      throw new Error("Could not start the menu bar icon from this Mac login.");
    // launchctl returns before the program runs, so the answer right after "on" would be "off".
    for (let i = 0; !wasRunning && i < 40 && !trayRunning(); i++) Atomics.wait(pause, 0, 0, 50);
    if (login) {
      mkdirSync(dirname(loginPlist), { recursive: true, mode: 0o700 });
      atomicWrite(loginPlist, body);
    } else rmSync(loginPlist, { force: true });
  } catch (e) {
    if (!wasRunning) launch("bootout", job());
    save(previous.enabled, previous.start_at_login);
    throw e;
  }
}
