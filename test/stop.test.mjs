// CLI processes share the real playback and Stop files, with a stub player on every OS.
import { quiet, DATA, RUNTIME } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const bin = join(DATA, "fake-bin");
mkdirSync(bin, { recursive: true });
for (const player of ["afplay", "pw-play"]) {
  writeFileSync(join(bin, player), "#!/bin/sh\nexec sleep 20\n");
  chmodSync(join(bin, player), 0o755);
}
const skip = process.platform === "win32" && "needs /bin/sh stand-ins";
process.env.PATH = `${bin}:${process.env.PATH}`;

// A stand-in call detector, in place before core picks its helper (a real one built into the
// checkout's bin/ would otherwise win): no mic for its first answer, then the mic comes on.
// The Mac's media-in-use helper, or PipeWire's graph from pw-dump on Linux.
const helperDir = join(DATA, "bin");
mkdirSync(helperDir, { recursive: true });
const count = join(DATA, "polls");
const answer = (off, on) => `#!/bin/sh\nn=$(cat "${count}" 2>/dev/null || echo 0); echo $((n+1)) > "${count}"\nif [ "$n" -lt 1 ]; then echo '${off}'; else echo '${on}'; fi\n`;
const micNode = JSON.stringify([{ type: "PipeWire:Interface:Node", info: { state: "running", props: { "media.class": "Stream/Input/Audio", "application.name": "Zoom" } } }]);
writeFileSync(join(helperDir, "media-in-use"), answer('{"mic":false,"camera":false}', '{"mic":true,"camera":false}'));
writeFileSync(join(bin, "pw-dump"), answer("[]", micNode));
chmodSync(join(helperDir, "media-in-use"), 0o755);
chmodSync(join(bin, "pw-dump"), 0o755);

const { alert, playbackState, loadConfig, loadHistory, resumePlayback, saveConfig, stopPlaying, updateConfig } = await import("../core.mjs");
const base = { ...quiet, chime: false, cooldown_seconds: 0, sound: { headphones: "off" }, volume: { auto: false } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const run = (args, env = {}) => promisify(execFile)(process.execPath,
  ["--import", new URL("./stop-loader.mjs", import.meta.url).href, file("../cli.mjs"), ...args],
  { env: { ...process.env, ...env }, timeout: 35_000 }).then((r) => r.stdout.trim());
const heard = (dir = DATA) => readFileSync(join(dir, "heard"), "utf8").trim().split("\n").length;
async function until(check) {
  for (let i = 0; i < 160; i++) {
    if (check()) return;
    await wait(50);
  }
  assert.fail("Timed out waiting for an alert");
}

test("one Stop drops six waiting alerts, including say and test, across settings folders", async () => {
  saveConfig(base);
  const other = join(DATA, "other");
  mkdirSync(other);
  writeFileSync(join(other, "config.json"), JSON.stringify(base));
  const active = run(["test"], { HEADS_UP_HOME: other, HEADS_UP_TEST_PLAY_MS: "40000" });
  await until(() => existsSync(join(other, "heard")));
  const queue = Array.from({ length: 5 }, (_, i) => run(i % 2 ? ["say", "Ready to go."] : ["test", "review"]));
  const rendering = run(["say", "Still preparing this line."], { HEADS_UP_TEST_RENDER: "1" });
  await until(() => playbackState().waiting === 6 && existsSync(join(DATA, "rendering")));
  mkdirSync(join(RUNTIME, "000_junk.pending"));
  assert.match(await run(["stop"]), /^Stopped the alert\. Dropped 6 waiting or recording alerts\. Press Stop again/);
  const results = await Promise.all([active, rendering, ...queue]);
  assert.equal(results[1], "Stopped before speaking.");
  assert.equal(heard(other), 1);
  assert.equal(existsSync(join(DATA, "heard")), false);
  assert.equal(loadHistory().filter((h) => h.result === "stopped" && h.reason === "you pressed Stop").length, 6);
  assert.equal(JSON.parse(readFileSync(join(other, "state.json"), "utf8")).history[0].result, "stopped");
  assert.deepEqual(playbackState(), { playing: false, waiting: 0, quietUntil: null });
  await run(["test"]);
  assert.equal(heard(), 1, "an alert started after one Stop still plays");
});

test("Stop counts a recording even before any sound plays", async () => {
  rmSync(join(RUNTIME, "stop.json"), { force: true });
  const rendering = run(["say", "Still preparing this line."], { HEADS_UP_TEST_RENDER: "1" });
  await until(() => playbackState().waiting === 1);
  assert.match(await run(["stop"]), /^Dropped 1 waiting or recording alert\. Press Stop again/);
  assert.equal(await rendering, "Stopped before speaking.");
});

test("rapid Stops count once; a later Stop starts quiet and Resume forgets the earlier press", async () => {
  rmSync(join(RUNTIME, "stop.json"), { force: true });
  assert.match(stopPlaying().message, /^No alerts to stop/);
  assert.equal(stopPlaying().quietUntil, null);
  await wait(350);
  assert.match(await run(["stop"]), /Quiet until/);
  assert.ok(Date.parse(playbackState().quietUntil) > Date.now() + 9 * 60_000);
  assert.match(alert("review").reason, /^Quiet until/);
  for (const args of [["say", "Don't play."], ["test"]]) assert.match(await run(args, { HEADS_UP_HOME: join(DATA, "other") }), /^Quiet until .* Run headsup unmute to resume\.$/);
  assert.equal(heard(), 1);
  const another = { HEADS_UP_HOME: join(DATA, "other") };
  await run(["unmute"], another);
  assert.equal(stopPlaying().quietUntil, null, "one Stop after Resume stays a single Stop");
  resumePlayback();
  await run(["test"]);
  assert.equal(heard(), 2, "Resume from another settings folder");
  const expired = new Date(Date.now() - 1000).toISOString();
  writeFileSync(join(RUNTIME, "stop.json"), JSON.stringify({ quietUntil: expired }));
  await run(["test"]);
  assert.equal(heard(), 3);
});

test("Stop with quiet keeps a longer mute, and unmute resumes even forced playback", async () => {
  const longer = new Date(Date.now() + 60 * 60_000).toISOString();
  updateConfig((c) => { c.muted_until = longer; c.stop.quiet_minutes = 0; });
  assert.match(await run(["stop"]), /Quiet time after a second Stop is off\.$/);
  assert.match(await run(["stop"]), /Quiet time after a second Stop is off\.$/);
  assert.equal(playbackState().quietUntil, null);
  assert.match(await run(["stop", "--quiet", "5"]), /Quiet until/);
  assert.equal(loadConfig().muted_until, longer);
  assert.ok(Date.parse(playbackState().quietUntil) < Date.now() + 6 * 60_000);
  await assert.rejects(run(["stop", "--quiet", "0"]), /1 to 240/);
  await run(["unmute"]);
  await run(["test"]);
  assert.equal(playbackState().quietUntil, null);
  assert.equal(heard(), 4);
  await run(["stop", "--quiet", "5"]);
  await run(["on"]);
  assert.equal(playbackState().quietUntil, null, "turning alerts on also ends quiet");
});

test("a lagging process clock does not affect Stop or the quiet deadline", async () => {
  saveConfig({ ...base, enabled: false });
  rmSync(join(RUNTIME, "stop.json"), { force: true });
  stopPlaying();
  const now = Object.getOwnPropertyDescriptor(performance, "now");
  Object.defineProperty(performance, "now", { value: () => -3_600_000, configurable: true });
  try {
    assert.equal(alert("review", { source: "clock probe" }).reason, "voice alerts are switched off");
    const r = stopPlaying({ quiet: true, minutes: 1 });
    assert.ok(Date.parse(r.quietUntil) > Date.now() + 50_000);
  } finally {
    if (now) Object.defineProperty(performance, "now", now);
    else delete performance.now;
    await run(["unmute"]);
  }
});

test("an unsafe shared playback folder cannot mute or break an alert", async () => {
  const unsafe = join(DATA, "unsafe-playback");
  mkdirSync(unsafe, { mode: 0o700 });
  writeFileSync(join(unsafe, "stop.json"), JSON.stringify({ t: Date.now() + 600_000, quietUntil: new Date(Date.now() + 600_000).toISOString() }));
  let override = unsafe;
  if (process.platform === "win32") {
    const file = join(DATA, "not-a-folder");
    writeFileSync(file, "");
    override = file;
  } else {
    chmodSync(unsafe, 0o777);
  }
  const env = { HEADS_UP_RUNTIME: override };
  const playing = run(["test"], { ...env, HEADS_UP_TEST_PLAY_MS: "40000" });
  await until(() => existsSync(join(DATA, "playing.lock")));
  assert.match(await run(["stop"], env), /Stop reached this settings folder only/);
  await playing;
});

test("a private Linux group or linked home still shares Stop", { skip: process.platform === "win32" }, async () => {
  const parent = join(DATA, "home"), link = join(DATA, "linked-home");
  mkdirSync(parent);
  if (process.platform === "linux") chmodSync(parent, 0o775);
  symlinkSync(parent, link, "dir");
  assert.doesNotMatch(await run(["stop"], { HEADS_UP_RUNTIME: join(link, "playback") }), /this settings folder only/);
  assert.ok(existsSync(join(parent, "playback", "stop.json")));
});

test("a Stop during the volume probe prevents volume changes and playback", async () => {
  const probe = join(DATA, "probe");
  mkdirSync(probe);
  writeFileSync(join(probe, "config.json"), JSON.stringify({ ...base, volume: { auto: true } }));
  resumePlayback();
  const child = run(["test"], { HEADS_UP_HOME: probe, HEADS_UP_TEST_PROBE: "1" });
  await until(() => existsSync(join(probe, "volume-probe")));
  try { assert.equal(stopPlaying().dropped, 1); }
  finally { writeFileSync(join(probe, "release-probe"), ""); }
  await child;
  assert.equal(existsSync(join(probe, "volume-changed")) || existsSync(join(probe, "heard")), false);
});

test("1.9 Stop leaves the same-folder marker that the 1.8 player polls", () => {
  resumePlayback();
  const since = Date.now();
  writeFileSync(join(DATA, "playing.lock"), JSON.stringify({ pid: process.pid }));
  try {
    assert.equal(stopPlaying().stopped, true);
    assert.ok(JSON.parse(readFileSync(join(DATA, "stop.json"), "utf8")).t >= since);
    assert.equal(stopPlaying().stopped, false);
  } finally { rmSync(join(DATA, "playing.lock"), { force: true }); }
});

test("the mic opening mid-alert stops it", { skip }, async () => {
  saveConfig({ ...base, calls: { mic: true, camera: true, focus: false } });
  const t0 = Date.now();
  const r = alert("completed", { source: "test" });
  assert.equal(r.played, true, r.reason);
  await r.done;
  assert.ok(Date.now() - t0 < 6000, "stopped when the mic came on");
  assert.equal(loadHistory()[0].result, "stopped");
  assert.equal(loadHistory()[0].reason, "the microphone came on");
});
