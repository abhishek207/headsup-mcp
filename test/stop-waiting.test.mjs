// Several agents alert at once, each from its own process: one Stop, from the command or the
// page, ends the line that's playing, drops every line behind it and puts the volume back.
// Runs on all three systems. The player and the volume tools are stand-ins: nothing is heard.
import { quiet, DATA, RUNTIME } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const vol = join(DATA, "vol.txt");
const played = join(DATA, "played.log");
const asked = join(DATA, "asked.log");
const env = { ...process.env };

if (process.platform === "win32") {
  // The Windows helper is one program: here it's a copy of node that answers as the helper would.
  const helper = join(DATA, "bin", "headsup-win.exe");
  mkdirSync(join(DATA, "bin"), { recursive: true });
  copyFileSync(process.execPath, helper);
  const stub = join(DATA, "stub.cjs");
  writeFileSync(stub, `
    const { basename } = require("node:path");
    const fs = require("node:fs");
    if (basename(process.execPath) === "headsup-win.exe") {
      const args = process.argv.slice(1);
      const cmd = basename(args[0] ?? "");
      if (cmd === "play") {
        fs.appendFileSync(${JSON.stringify(played)}, "played\\n");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
      } else if (cmd === "audio") console.log(JSON.stringify({ name: "Speakers", formFactor: 1, enumerator: "HDAUDIO", vol: Number(fs.readFileSync(${JSON.stringify(vol)}, "utf8")), muted: false }));
      else if (cmd === "set-volume") fs.writeFileSync(${JSON.stringify(vol)}, args[1]);
      else process.exit(1);
      process.exit(0);
    }
  `);
  env.NODE_OPTIONS = `--require "${stub.replaceAll("\\", "/")}"`;
} else {
  const bin = join(DATA, "fake-bin");
  mkdirSync(bin, { recursive: true });
  const tool = (name, body) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
  for (const player of ["afplay", "pw-play"]) tool(player, `echo played >> "${played}"\nexec sleep 20`);
  tool("system_profiler", `echo '{"SPAudioDataType":[{"_items":[{"_name":"Speakers","coreaudio_default_audio_output_device":"spaudio_yes","coreaudio_device_transport":"coreaudio_device_type_builtin"}]}]}'`);
  tool("osascript", `case "$2" in *"get volume settings"*) echo "$(cat "${vol}"),false";; *) echo "$2" | sed -n 's/^set volume output volume \\([0-9]*\\).*/\\1/p' > "${vol}";; esac`);
  tool("pactl", `case "$1 $2" in
"info "*) echo "Default Sink: alsa_output.pci.analog-stereo";;
"list sinks"*) printf 'Sink #1\\n\\tName: alsa_output.pci.analog-stereo\\n\\tDescription: Speakers\\n\\tMute: no\\n\\tVolume: front-left: 40000 / %s%% / -5.00 dB\\n\\tProperties:\\n\\t\\tdevice.bus = "pci"\\n' "$(cat "${vol}")";;
"set-sink-volume"*) echo "\${3%\\%}" > "${vol}";;
esac`);
  env.PATH = `${bin}${delimiter}${env.PATH}`;
}

const { normalize, saveConfig } = await import("../core.mjs");
const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const agent = join(DATA, "agent.mjs");
writeFileSync(agent, `import { appendFileSync } from "node:fs";
import { alert } from ${JSON.stringify(pathToFileURL(file("core.mjs")).href)};
const r = alert("review", { force: true, source: "test" });
appendFileSync(${JSON.stringify(asked)}, "asked\\n");
await r.done;
process.exit(0);
`);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn) => {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await wait(100);
  }
  assert.fail(`timed out waiting: ${what}`);
};
const lines = (log) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0);
const children = [];
after(() => children.forEach((c) => c.kill()));

async function stopsEverything(stop, { count = 5, picked, end = 95 } = {}) {
  saveConfig(normalize({ ...quiet, chime: false }));
  rmSync(join(RUNTIME, "stop.json"), { force: true });
  writeFileSync(vol, "95");
  rmSync(played, { force: true });
  rmSync(asked, { force: true });
  const agents = Array.from({ length: count }, () => {
    const p = spawn(process.execPath, [agent], { env, stdio: "ignore" });
    children.push(p);
    return new Promise((ok) => p.on("exit", ok));
  });
  await until("one line playing", () => lines(played) === 1);
  await until("all of them asked", () => lines(asked) === count);
  await wait(500); // the last ones take their place in the queue
  assert.equal(parseInt(readFileSync(vol, "utf8"), 10), 80, "turned down to the speaker limit");
  if (picked) writeFileSync(vol, String(picked)); // the user turns it up or down meanwhile
  const t = Date.now();
  await stop();
  await Promise.all(agents);
  assert.ok(Date.now() - t < 12_000, "well before the 20 s line would have ended");
  assert.equal(lines(played), 1, "none of the waiting lines started");
  assert.equal(parseInt(readFileSync(vol, "utf8"), 10), end, "the volume afterwards");
  assert.equal(existsSync(join(RUNTIME, "playing.lock")), false);
}

const command = () => assert.match(execFileSync(process.execPath, [file("cli.mjs"), "stop"], { env, encoding: "utf8" }), /^Stopped the alert/);

test("headsup stop ends the line that's playing and drops every one waiting", () => stopsEverything(command));

test("turning an alert up never leaves the computer quieter; turning it down is kept", async () => {
  await stopsEverything(command, { count: 1, picked: 88, end: 95 });
  await stopsEverything(command, { count: 1, picked: 60, end: 60 });
});

test("the page's Stop button does the same", async () => {
  const port = await new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
  const page = spawn(process.execPath, [file("settings.mjs")], { env: { ...env, HEADS_UP_PORT: String(port) }, stdio: "ignore" });
  children.push(page);
  const at = `http://127.0.0.1:${port}`;
  await until("the page is up", () => fetch(`${at}/api/ping`).then((r) => r.ok, () => false));
  await stopsEverything(async () => {
    const r = await fetch(`${at}/api/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const body = await r.json();
    assert.equal(body.stopped, true);
    assert.equal(body.quietUntil, null);
  });
});
