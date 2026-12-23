import { DATA, RUNTIME, quiet } from "./helpers.mjs";
import assert from "node:assert/strict";
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const core = await import("../core.mjs");
const { HARD_CAP, HEADPHONE_TUNINGS, DEFAULTS, normalize, blockedReason, alertVolume, detectorProblems, spokenName, isProjectName, alert, withPlayLock } = core;
// macOS Focus parsing reads files, so it runs on any system.
const { activeFocus, focusReadable } = await import("../platform/darwin.mjs");
const platform = await import("../platform/index.mjs");

const at = (h, m = 0) => new Date(2026, 9, 25, h, m).getTime(); // a Sunday
const writeHistory = (history) => writeFileSync(join(DATA, "state.json"), JSON.stringify({ history }));

test("normalize fills defaults for an empty config", () => {
  const c = normalize({});
  assert.equal(c.enabled, true);
  assert.equal(c.voice, DEFAULTS.voice);
  assert.deepEqual(c.volume, DEFAULTS.volume);
  assert.deepEqual(c.sound, DEFAULTS.sound);
  assert.equal(c.sound.headphones, "soft");
  assert.deepEqual(HEADPHONE_TUNINGS, ["off", "light", "soft", "softest"]);
  assert.equal(Object.keys(c.statuses).length, 20);
});

test("normalize validates sound.headphones against HEADPHONE_TUNINGS", () => {
  for (const t of HEADPHONE_TUNINGS) assert.equal(normalize({ sound: { headphones: t } }).sound.headphones, t);
  for (const bad of ["loud", "high", "", null, 42, "__proto__"]) assert.equal(normalize({ sound: { headphones: bad } }).sound.headphones, "soft");
});

test("the settings guide points to the generated list of defaults", () => {
  const skill = readFileSync(new URL("../skills/heads-up/SKILL.md", import.meta.url), "utf8");
  const guide = readFileSync(new URL("../skills/heads-up/SETTINGS.md", import.meta.url), "utf8");
  assert.match(skill, /\[SETTINGS.md\]\(SETTINGS.md\)/);
  assert.match(guide, /headsup config list/);
  assert.match(guide, /headsup config check/);
});

test("away detection is off out of the box, and a saved choice is kept either way", () => {
  assert.equal(normalize({}).away.enabled, false);
  assert.equal(normalize({ away: { enabled: true } }).away.enabled, true);
  assert.equal(normalize({ away: { enabled: false } }).away.enabled, false);
  assert.equal(normalize({ away: { enabled: "yes" } }).away.enabled, false);
});

test("normalize never lets volume exceed the hard caps", () => {
  const c = normalize({ volume: { speakers: { floor: 99, target: 99, cap: 200 }, headphones: { floor: 80, target: 90, cap: 100 } } });
  assert.equal(c.volume.speakers.cap, HARD_CAP.speakers);
  assert.equal(c.volume.headphones.cap, HARD_CAP.headphones);
  assert.ok(c.volume.headphones.target <= c.volume.headphones.cap);
  assert.ok(c.volume.headphones.floor <= c.volume.headphones.target);
});

test("normalize rejects bad values", () => {
  const c = normalize({
    voice: "nope",
    cooldown_seconds: "lots",
    max_per_hour: 0,
    quiet_hours: { enabled: true, start: "25:00", end: "8am" },
    locations: [{ name: "Home", mac: "AA:BB:CC:DD:EE:FF" }, { mac: "not-a-mac" }, { mac: "aa:bb:cc:dd:ee:ff" }],
    project_names: { aliases: { kosh: "Kosh<script>", empty: "!!!" } },
    muted_until: "garbage",
  });
  assert.equal(c.voice, DEFAULTS.voice);
  assert.equal(c.cooldown_seconds, DEFAULTS.cooldown_seconds);
  assert.equal(c.max_per_hour, 1);
  assert.deepEqual([c.quiet_hours.start, c.quiet_hours.end], ["23:00", "08:00"]);
  assert.deepEqual(c.locations, [{ name: "Home", mac: "aa:bb:cc:dd:ee:ff" }]);
  assert.deepEqual(c.project_names.aliases, { kosh: "Koshscript" });
  assert.equal(c.muted_until, null);
});

test("guardrails: master switch, mute and per-alert switch", () => {
  writeHistory([]);
  assert.match(blockedReason("completed", normalize({ ...quiet, enabled: false }), at(12)), /switched off/);
  const muted = normalize({ ...quiet, muted_until: new Date(at(13)).toISOString() });
  assert.match(blockedReason("completed", muted, at(12)), /^muted until/);
  assert.equal(blockedReason("completed", muted, at(14)), null);
  assert.match(blockedReason("review", normalize({ ...quiet, statuses: { review: false } }), at(12)), /"review" alert is switched off/);
});

test("guardrails: env kill switch comes first", () => {
  process.env.HEADS_UP_DISABLED = "1";
  try {
    assert.match(blockedReason("completed", normalize({ enabled: false }), at(12)), /HEADS_UP_DISABLED/);
  } finally {
    delete process.env.HEADS_UP_DISABLED;
  }
});

test("guardrails: quiet hours that cross midnight", () => {
  writeHistory([]);
  const c = normalize({ ...quiet, quiet_hours: { enabled: true, start: "23:00", end: "08:00" } });
  assert.match(blockedReason("completed", c, at(23, 30)), /^quiet hours/);
  assert.match(blockedReason("completed", c, at(3)), /^quiet hours/);
  assert.equal(blockedReason("completed", c, at(8)), null);
  assert.equal(blockedReason("completed", c, at(22, 59)), null);
});

test("guardrails: location lock with nothing saved", () => {
  assert.match(blockedReason("completed", normalize({ ...quiet, location_lock: true }), at(12)), /no locations are saved/);
});

test("guardrails: cooldown and hourly limit", () => {
  const now = at(12);
  const played = (secsAgo) => ({ t: new Date(now - secsAgo * 1000).toISOString(), status: "completed", result: "played" });
  writeHistory([played(5)]);
  assert.match(blockedReason("completed", normalize({ ...quiet, cooldown_seconds: 20 }), now), /^cooldown/);
  writeHistory([played(30)]);
  assert.equal(blockedReason("completed", normalize({ ...quiet, cooldown_seconds: 20 }), now), null);
  writeHistory([played(100), played(200), played(300)]);
  assert.match(blockedReason("completed", normalize({ ...quiet, cooldown_seconds: 0, max_per_hour: 3 }), now), /^hourly limit/);
  writeHistory([{ ...played(5), result: "skipped" }]);
  assert.equal(blockedReason("completed", normalize({ ...quiet, cooldown_seconds: 20 }), now), null, "skipped alerts don't start a cooldown");
});

test("alert volume: raise when quiet, cap speakers and headphones above max, cap requests", () => {
  const sp = DEFAULTS.volume.speakers;
  const hp = DEFAULTS.volume.headphones;
  assert.equal(alertVolume({ vol: 30, muted: false }, sp), sp.target);
  assert.equal(alertVolume({ vol: 10, muted: true }, sp), sp.target);
  assert.equal(alertVolume({ vol: 70, muted: false }, sp), null);
  assert.equal(alertVolume({ vol: 95, muted: false }, sp), sp.cap, "speakers above cap are turned down for the alert");
  assert.equal(alertVolume({ vol: 90, muted: false }, hp), hp.cap);
  assert.equal(alertVolume({ vol: 20, muted: false }, hp), null);
  assert.equal(alertVolume({ vol: 20, muted: false }, hp, 100), hp.cap);
  assert.equal(alertVolume({ vol: 60, muted: false }, sp, 100), sp.cap);
});

function focusDb({ manual, schedule }) {
  const db = mkdtempSync(join(tmpdir(), "focus-"));
  const triggers = schedule ? [{ class: "DNDModeConfigurationScheduleTrigger", enabledSetting: 2, ...schedule }] : [];
  writeFileSync(join(db, "ModeConfigurations.json"), JSON.stringify({ data: [{ modeConfigurations: { work: { mode: { name: "Work" }, triggers: { triggers } } } }] }));
  const records = manual ? [{ assertionDetails: { assertionDetailsModeIdentifier: "work" } }] : [];
  writeFileSync(join(db, "Assertions.json"), JSON.stringify({ data: [{ storeAssertionRecords: records }] }));
  return db;
}

test("Focus: manual, scheduled, and unreadable", () => {
  assert.equal(activeFocus(new Date(at(12)), focusDb({ manual: true })), "Work");
  assert.equal(activeFocus(new Date(at(12)), focusDb({})), null);
  // 22:00-07:00 on Sundays only (bit 0)
  const night = { timePeriodWeekdays: 1, timePeriodStartTimeHour: 22, timePeriodStartTimeMinute: 0, timePeriodEndTimeHour: 7, timePeriodEndTimeMinute: 0 };
  assert.equal(activeFocus(new Date(at(23)), focusDb({ schedule: night })), "Work");
  assert.equal(activeFocus(new Date(at(12)), focusDb({ schedule: night })), null);
  assert.equal(activeFocus(new Date(at(23)), focusDb({ schedule: { ...night, timePeriodWeekdays: 2 } })), null);
  const missing = mkdtempSync(join(tmpdir(), "focus-"));
  assert.equal(focusReadable(missing), false);
  assert.equal(focusReadable(focusDb({})), true);
});

test("detector problems are reported, not hidden", () => {
  const on = normalize({});
  assert.deepEqual(detectorProblems(on, { media: { mic: false, camera: false }, helper: true, focus: true }), []);
  const [notBuilt, noFocus] = detectorProblems(on, { media: null, helper: false, focus: false });
  assert.ok(notBuilt.endsWith(platform.callsSetup), notBuilt);
  assert.ok(noFocus.startsWith(`${platform.words.focus} detection`), noFocus);
  assert.match(detectorProblems(on, { media: null, helper: true, focus: true })[0], /didn't answer/);
  assert.deepEqual(detectorProblems(normalize(quiet), { media: null, helper: false, focus: false }), [], "switched-off detectors don't warn");
});

test("project names", () => {
  assert.equal(spokenName("brand-bakery-hub", normalize({})), "Brand Bakery Hub");
  assert.equal(spokenName("ocr_api-tool", normalize({})), "OCR API Tool");
  assert.equal(spokenName("kosh", normalize({ project_names: { aliases: { kosh: "Kosh App" } } })), "Kosh App");
  for (const n of ["Downloads", "scratch-1", "tmp", "0123456789abcdef0123", "2026-11-02", "2026-10", "2026-11-04-clips"]) assert.equal(isProjectName(n), false, n);
  assert.equal(isProjectName("Kosh"), true);
  assert.equal(isProjectName("brand-bakery-2026"), true);
});

test("project lookup reads repository and worktree metadata", () => {
  const repo = join(DATA, "catalog");
  const worktree = join(DATA, "worktree");
  const gitdir = join(repo, ".git", "worktrees", "fix-refunds");
  mkdirSync(gitdir, { recursive: true });
  mkdirSync(join(repo, "nested"));
  mkdirSync(join(worktree, "checkout"), { recursive: true });
  writeFileSync(join(worktree, ".git"), `gitdir: ${gitdir}\n`);
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  assert.equal(core.projectFor(join(repo, "nested")), "catalog");
  assert.equal(core.projectFor(join(worktree, "checkout")), "catalog");
  assert.equal(core.projectFor(join(DATA, "scratch")), null);
});

test("alert: unknown status is an error, a blocked one is recorded as skipped", () => {
  assert.equal(alert("nope").ok, false);
  process.env.HEADS_UP_DISABLED = "1";
  try {
    const r = alert("completed", { repeat: 1.5, project: "Kosh" });
    assert.equal(r.played, false);
    const last = core.loadHistory()[0];
    assert.equal(last.result, "skipped");
    assert.equal(last.project, "Kosh");
  } finally {
    delete process.env.HEADS_UP_DISABLED;
  }
});

test("play lock: one at a time, and a dead holder's lock is taken over", async () => {
  const lock = join(RUNTIME, "playing.lock");
  const order = [];
  await Promise.all([
    withPlayLock(async () => (order.push("a+"), await new Promise((r) => setTimeout(r, 300)), order.push("a-"))),
    new Promise((r) => setTimeout(r, 50)).then(() => withPlayLock(async () => order.push("b"))),
  ]);
  assert.deepEqual(order, ["a+", "a-", "b"]);
  assert.equal(existsSync(lock), false);

  for (const pid of [0, -1, 2 ** 22 + 1]) {
    writeFileSync(lock, JSON.stringify({ pid }));
    assert.equal(await withPlayLock(async () => "ran", { waitMs: 1000 }), "ran");
  }
  writeFileSync(lock, "");
  const stale = new Date(Date.now() - 2100);
  utimesSync(lock, stale, stale);
  assert.equal(await withPlayLock(async () => "ran", { waitMs: 1000 }), "ran");
  assert.equal(existsSync(lock), false);

  const link = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error("Hard links unavailable"), { code: "ENOTSUP" }); };
  syncBuiltinESMExports();
  try { assert.equal(await withPlayLock(async () => JSON.parse(readFileSync(lock)).pid), process.pid); }
  finally { fs.linkSync = link; syncBuiltinESMExports(); }

  writeFileSync(lock, JSON.stringify({ pid: process.pid })); // held by a live process
  await assert.rejects(withPlayLock(async () => {}, { waitMs: 300 }), /still playing/);
});

test("play lock: a tampered lock file can't put anything but a volume into the volume command", { skip: process.platform === "win32" && "needs /bin/sh" }, async () => {
  // A stand-in volume command (osascript on macOS, pactl on Linux) that records what it was
  // given and never touches the real volume.
  const mac = process.platform === "darwin";
  const bin = join(DATA, "fake-bin");
  const seen = join(DATA, "volume-command.txt");
  mkdirSync(bin, { recursive: true });
  const fake = mac ? "osascript" : "pactl";
  writeFileSync(join(bin, fake), mac ? `#!/bin/sh\nprintf '%s' "$2" > "${seen}"\n` : `#!/bin/sh\necho "$*" >> "${seen}"\n`);
  chmodSync(join(bin, fake), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    const before = { vol: '50\ndo shell script "touch /tmp/x"', muted: 'true\ndo shell script "touch /tmp/x"' };
    writeFileSync(join(RUNTIME, "playing.lock"), JSON.stringify({ pid: 2 ** 22 + 1, before }));
    assert.equal(await withPlayLock(async () => "ran", { waitMs: 1000 }), "ran");
    const expected = mac ? "set volume output volume 0\nset volume output muted false" : "set-sink-volume @DEFAULT_SINK@ 0%\nset-sink-mute @DEFAULT_SINK@ 0\n";
    assert.equal(readFileSync(seen, "utf8"), expected);
  } finally {
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
  }
});

test("agent instructions: plain text, capped, no control characters or keys, and framed for agents only when set", () => {
  assert.equal(normalize({}).agent_instructions, "");
  assert.equal(normalize({ agent_instructions: 42 }).agent_instructions, "");
  assert.equal(normalize({ agent_instructions: "  Keep it short.\r\n\r\n\r\n\r\nName the task.\u0007  " }).agent_instructions, "Keep it short.\n\nName the task.");
  assert.equal(normalize({ agent_instructions: "x".repeat(5000) }).agent_instructions.length, core.AGENT_INSTRUCTIONS_MAX);
  const key = "sk_" + "a1b2c3d4e5".repeat(4);
  assert.equal(normalize({ agent_instructions: `Use my key (${key}) please.` }).agent_instructions, "Use my key ([removed]) please.");
  assert.equal(core.agentInstructions(normalize({})), "");
  const note = core.agentInstructions(normalize({ agent_instructions: "Keep every line under 15 words." }));
  assert.match(note, /theirs win:\nKeep every line under 15 words\.$/);
});

test("config: names that every object inherits are ignored, not crashed on", () => {
  const c = normalize({ wording: { constructor: "x", toString: "y", review: "Please look." }, project_names: { enabled: true } });
  assert.deepEqual(c.wording, { review: "Please look." });
  assert.equal(spokenName("constructor", c), "Constructor");
});

test("writing a file another program has open is tried again, other failures aren't", async () => {
  const { writeJson } = await import("../paths.mjs");
  const file = join(DATA, "busy.json");
  let tries = 0;
  writeJson(file, { ok: true }, (from, to) => {
    if (++tries < 3) throw Object.assign(new Error("in use"), { code: "EPERM" });
    renameSync(from, to);
  });
  assert.equal(tries, 3);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { ok: true });
  assert.throws(() => writeJson(file, {}, () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); }), /full/);
});
