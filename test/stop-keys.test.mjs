import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const file = (name) => join(DATA, name);
const record = file("keys.log");

test("Mac playback starts before the shortcut helper, holds its input, and keeps playing on helper failure", async () => {
  const preload = file("audio.cjs");
  writeFileSync(preload, `
    const cp = require("node:child_process"), fs = require("node:fs");
    const log = (word) => fs.appendFileSync(${JSON.stringify(record)}, word + "\\n");
    Object.defineProperty(process, "platform", { value: "darwin" });
    cp.execFile = (name, args, opts, cb) => {
      if (name !== "afplay") throw Error("Unexpected audio command " + name);
      log("player"); setTimeout(() => cb(null, "", ""), 250);
    };
    const spawn = cp.spawn;
    cp.spawn = (name, args, opts) => {
      if (args[0] !== "keys" || args[1] !== "--node" || args[3] !== "--cli" || args[5] !== "--playing") throw Error("Bad keys arguments");
      if (fs.existsSync(${JSON.stringify(file("fail"))})) return spawn(name, args, opts);
      log("keys");
      return spawn(process.execPath, ["-e", ${JSON.stringify(
        `process.stdin.resume(); process.stdin.on("end", () => require("node:fs").appendFileSync(${JSON.stringify(record)}, "eof\\n"));`
      )}], opts);
    };
    require("node:module").syncBuiltinESMExports();
  `);
  const run = async (shortcut) => {
    rmSync(record, { force: true });
    writeFileSync(file("config.json"), JSON.stringify({ stop: { shortcut }, volume: { auto: false }, sound: { headphones: "off" }, chime: false }));
    const script = 'const { alert } = await import("./core.mjs"); await alert("completed", { force: true });';
    const child = spawn(process.execPath, ["--require", preload, "--input-type=module", "-e", script],
      { cwd: root, env: { ...process.env, HEADS_UP_RUNTIME: file("runtime") }, stdio: ["ignore", "ignore", "inherit"] });
    assert.deepEqual(await once(child, "close"), [0, null]);
  };
  await run("off");
  assert.equal(readFileSync(record, "utf8"), "player\n");
  await run("auto");
  for (let i = 0; i < 80 && !readFileSync(record, "utf8").includes("eof"); i++) await sleep(25);
  assert.equal(readFileSync(record, "utf8"), "player\nkeys\neof\n");
  writeFileSync(file("fail"), "");
  await run("auto");
  assert.equal(readFileSync(record, "utf8"), "player\n");
});

test("Windows compiles the helper, registers once, dispatches Stop and expires after the last live player", {
  skip: process.platform !== "win32", timeout: 45000,
}, async (t) => {
  const framework = join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET");
  const csc = ["Framework64", "Framework"].map((dir) => join(framework, dir, "v4.0.30319", "csc.exe")).find(existsSync);
  assert.ok(csc, "Windows C# compiler");
  const exe = file("headsup-win.exe"), lock = file("playing.lock"), cli = file("fake cli.cjs"), ps = file("press.ps1");
  execFileSync(csc, ["/nologo", `/out:${exe}`, join(root, "tools", "headsup-win.cs")]);
  writeFileSync(cli, `require("node:fs").writeFileSync(${JSON.stringify(record)}, process.argv[2]);`);
  writeFileSync(ps, `param([uint32] $thread)
Add-Type 'using System; using System.Runtime.InteropServices; public class HotkeyTest {
[DllImport("user32.dll")] public static extern bool PostThreadMessage(uint id, uint msg, UIntPtr w, IntPtr l); }'
if (-not [HotkeyTest]::PostThreadMessage($thread, 0x0312, [UIntPtr]::new(1), [IntPtr]::Zero)) { exit 1 }
`);
  rmSync(record, { force: true });
  const args = ["keys", "--node", process.execPath, "--cli", cli, "--playing", lock, "--shortcut", "ctrl+alt+shift+9"];
  const child = spawn(exe, args, { windowsHide: true });
  t.after(() => child.kill());
  let error = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { error += chunk; });
  const exit = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const { value: thread } = await lines[Symbol.asyncIterator]().next();
  assert.match(thread ?? "", /^\d+$/, error || "RegisterHotKey did not return a thread ID");
  const second = spawn(exe, args, { windowsHide: true, stdio: "ignore" });
  assert.deepEqual(await once(second, "close"), [0, null]);
  writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  child.stdin.end();
  await sleep(1000);
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, thread], { windowsHide: true });
  for (let i = 0; i < 60 && !existsSync(record); i++) await sleep(50);
  assert.equal(readFileSync(record, "utf8"), "stop");
  await sleep(9500);
  assert.equal(child.exitCode, null, "Another alert kept the helper alive after the original stdin ended");
  const start = Date.now();
  rmSync(lock);
  assert.deepEqual(await exit, [0, null]);
  assert.ok(Date.now() - start >= 9600, "Shortcut stayed registered for 10 seconds after the last alert");
});
