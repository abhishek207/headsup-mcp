// Settings for one alert, one project, or one alert inside one project: which one wins, and
// what then plays. Nothing plays for real and no provider is called.
import { DATA, optedIn, quiet } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const core = await import("../core.mjs");
const config = await import("../config.mjs");
const { HARD_CAP, TEMPLATES, alert, blockedReason, greetingFor, normalize, preview, prepare, resolveChoices: resolve } = core;

const ALERT = "approval", PROJECT = "Kosh";
const LEVELS = ["alert", "project", "project alert"]; // least specific first
const file = (name) => join(DATA, name);
// Removing the config also removes its last good copy, which would otherwise be restored.
const reset = (name) => {
  for (const f of name === "config.json" ? [name, "config.last-good.json"] : [name]) rmSync(file(f), { force: true });
};
const readConfig = () => JSON.parse(readFileSync(file("config.json"), "utf8"));

// A config with `values[level]` set for one field at each level named.
function build(path, values, base = {}) {
  const c = structuredClone(base);
  const put = (keys, value) => keys.reduce((o, k, i) => (i === keys.length - 1 ? (o[k] = value) : (o[k] ??= {})), c);
  for (const [level, value] of Object.entries(values)) {
    const where = { alert: ["alerts", ALERT], project: ["projects", PROJECT], "project alert": ["projects", PROJECT, "alerts", ALERT] }[level];
    put([...where, ...path.split(".")], value);
  }
  return normalize(c);
}

// field, the value for everything, one value per level that may set it.
const FIELDS = [
  ["voice", "american-male", { alert: "american-female", project: "british-male", "project alert": "indian-male" }],
  ["greeting", "Hello", { alert: "Ahem", project: "Yo" }],
  ["chime", "system", { alert: "bell", project: "wood", "project alert": "drop" }],
  ["repeat", 1, { alert: 2, "project alert": 3 }],
  ["volume.speakers", null, { alert: 55, project: 60, "project alert": 70 }],
  ["volume.headphones", null, { alert: 20, project: 25, "project alert": 30 }],
];
const dig = (o, path) => path.split(".").reduce((v, k) => v[k], o);

for (const [field, everything, values] of FIELDS) {
  test(`${field}: the most specific level that sets it wins`, () => {
    const levels = Object.keys(values);
    for (let mask = 0; mask < 1 << levels.length; mask++) {
      const on = levels.filter((_, i) => mask & (1 << i));
      const c = build(field, Object.fromEntries(on.map((l) => [l, values[l]])));
      const winner = [...LEVELS].reverse().find((l) => on.includes(l));
      assert.deepEqual(dig(resolve(c, { alert: ALERT, project: PROJECT }), field),
        { value: winner ? values[winner] : everything, from: winner ?? "everything" }, `set at: ${on.join(", ") || "nowhere"}`);
      // Another alert and another project only see their own levels.
      assert.equal(dig(resolve(c, { alert: "completed", project: "Other" }), field).from, "everything");
      const noProject = dig(resolve(c, { alert: ALERT }), field);
      assert.equal(noProject.from, on.includes("alert") ? "alert" : "everything");
    }
  });
}

test("a field set where it can't be set is ignored, and stays in the file", () => {
  const raw = { projects: { Kosh: { repeat: 3, alerts: { approval: { greeting: "No", quiet_times: [{ days: ["mon"], start: "01:00", end: "02:00" }] } } } } };
  const r = resolve(normalize(raw), { alert: ALERT, project: PROJECT });
  assert.deepEqual([r.repeat.value, r.greeting.value, r.quiet_times.value], [1, "Hello", []]);
  writeFileSync(file("config.json"), JSON.stringify(raw));
  config.updateConfig((c) => ({ ...c, theme: "dark" }));
  assert.equal(readConfig().projects.Kosh.repeat, 3);
  assert.equal(readConfig().projects.Kosh.alerts.approval.greeting, "No");
  reset("config.json");
});

test("words: alert inside the project, then alert, then the built-in line", () => {
  const stock = TEMPLATES.find((t) => t.id === ALERT).text;
  const words = (raw) => resolve(normalize(raw), { alert: ALERT, project: PROJECT }).words;
  assert.deepEqual(words({}), { value: stock, from: "everything" });
  assert.deepEqual(words({ wording: { approval: "Say yes." } }), { value: "Say yes.", from: "alert" });
  assert.deepEqual(words({ wording: { approval: "Say yes." }, projects: { Kosh: { alerts: { approval: { words: "Kosh waits." } } } } }),
    { value: "Kosh waits.", from: "project alert" });
});

test("off always wins, and an alert that is off can still be on for one project", () => {
  const on = { projects: { Kosh: { alerts: { approval: { enabled: true } } } } };
  const why = (raw, project = PROJECT) => blockedReason(ALERT, normalize({ ...quiet, cooldown_seconds: 0, ...raw }), Date.now(), project);
  assert.equal(why({ statuses: { approval: false } }), 'the "approval" alert is switched off');
  assert.equal(why({ statuses: { approval: false }, ...on }), null);
  assert.equal(why({ statuses: { approval: false }, ...on }, "Other"), 'the "approval" alert is switched off');
  assert.equal(why({ projects: { Kosh: { alerts: { approval: { enabled: false } } } } }), 'the "approval" alert is switched off for this project');
  assert.equal(why({ projects: { Kosh: { enabled: false, alerts: { approval: { enabled: true } } } } }), "this project is switched off");
  assert.equal(why({ projects: { Kosh: { enabled: false } } }, "Other"), null);
  assert.equal(why({ projects: { Kosh: { enabled: true } }, statuses: { approval: false } }), 'the "approval" alert is switched off', "a project can't switch an alert back on");
  assert.equal(why({ enabled: false, ...on }), "voice alerts are switched off");
  assert.match(why({ muted_until: new Date(Date.now() + 60_000).toISOString(), ...on }), /^muted until/);
  assert.match(why({ quiet_hours: { enabled: true, start: "00:00", end: "23:59" }, ...on }, PROJECT) ?? "quiet hours", /quiet hours/);
});

// 25 October 2026 is a Sunday.
const at = (day, time) => new Date(2026, 9, day, ...time.split(":").map(Number)).getTime();
const night = { days: ["sat"], start: "22:00", end: "07:00" };
const lunch = { days: ["mon", "tue"], start: "12:00", end: "13:00" };
const WINDOWS = [
  [night, 24, "21:59", false], [night, 24, "22:00", true], // Saturday is the 24th
  [night, 24, "23:30", true], [night, 25, "06:59", true], [night, 25, "07:00", false],
  [night, 25, "23:30", false], [night, 24, "06:00", false], // Friday's night isn't Saturday's
  [lunch, 26, "12:00", true], [lunch, 27, "12:59", true], [lunch, 27, "13:00", false], [lunch, 28, "12:30", false],
  [{ days: ["sun"], start: "00:00", end: "00:00" }, 25, "00:00", true], [{ days: ["sun"], start: "00:00", end: "00:00" }, 25, "23:59", true],
  [{ days: ["sun"], start: "00:00", end: "00:00" }, 26, "00:00", false],
];

test("quiet times: by day, across midnight, from every level, on top of quiet hours", () => {
  const levels = [["everything", (w) => ({ quiet_times: w })], ["alert", (w) => ({ alerts: { approval: { quiet_times: w } } })],
    ["project", (w) => ({ projects: { Kosh: { quiet_times: w } } })]];
  for (const [from, raw] of levels) {
    for (const [window, day, time, blocked] of WINDOWS) {
      const c = normalize({ ...quiet, cooldown_seconds: 0, ...raw([window]) });
      const reason = blockedReason(ALERT, c, at(day, time), PROJECT);
      assert.equal(reason, blocked ? `quiet time (${window.start}–${window.end})` : null, `${from} ${day} ${time}`);
      assert.deepEqual(resolve(c, { alert: ALERT, project: PROJECT }).quiet_times, { value: [{ ...window, from }], from });
    }
  }
  const all = normalize({ ...quiet, cooldown_seconds: 0, quiet_hours: { enabled: true, start: "12:00", end: "13:00" }, quiet_times: [night] });
  assert.equal(blockedReason(ALERT, all, at(25, "12:30"), PROJECT), "quiet hours (12:00–13:00)", "quiet hours still count");
  assert.equal(blockedReason(ALERT, all, at(25, "01:00"), PROJECT), "quiet time (22:00–07:00)");
  const junk = normalize({ quiet_times: [{ days: ["funday"], start: "1", end: "2" }, ...Array(12).fill(lunch)] });
  assert.equal(junk.quiet_times.length, 10);
});

test("volumes stay inside the hard caps and the user's own floor and cap", () => {
  const speakers = (raw) => resolve(normalize(raw), { alert: ALERT }).volume;
  const set = (v) => ({ alerts: { approval: { volume: { speakers: v, headphones: v } } } });
  const widest = { volume: { speakers: { cap: 100 }, headphones: { cap: 100 } } };
  assert.deepEqual([speakers({ ...widest, ...set(100) }).speakers.value, speakers({ ...widest, ...set(100) }).headphones.value], [HARD_CAP.speakers, HARD_CAP.headphones]);
  const own = { volume: { speakers: { floor: 30, target: 40, cap: 55 }, headphones: { floor: 10, target: 20, cap: 25 } } };
  assert.deepEqual([speakers({ ...own, ...set(100) }).speakers.value, speakers({ ...own, ...set(100) }).headphones.value], [55, 25]);
  assert.deepEqual([speakers({ ...own, ...set(0) }).speakers.value, speakers({ ...own, ...set(0) }).headphones.value], [30, 10]);
});

test("greeting: with and without project names, at every level", () => {
  const greet = (raw, project = PROJECT) => greetingFor(ALERT, normalize(raw), project);
  const names = { project_names: { enabled: true } };
  assert.equal(greet({}).greet, "Hello.");
  assert.equal(greet(names).greet, "Hello from Kosh.");
  assert.equal(greet({ ...names, greeting: { text: "Hi" } }).greet, "Hi from Kosh.");
  assert.equal(greet({ ...names, greeting: { text: "" } }).greet, "Kosh.");
  assert.equal(greet({ greeting: { text: "" } }).greet, "");
  assert.equal(greet({ ...names, projects: { Kosh: { greeting: "Boss" } } }).greet, "Boss.");
  assert.equal(greet({ ...names, alerts: { approval: { greeting: "Look" } } }).greet, "Look.");
  assert.equal(greet({ ...names, alerts: { approval: { greeting: "" } } }).greet, "");
  assert.equal(greet({ ...names, alerts: { approval: { greeting: "Look" } } }, "Other").greetId, "greeting");
  assert.equal(normalize({ greeting: { text: "x".repeat(90) } }).greeting.text.length, 40);
});

test("a voice that no longer exists falls back a level, and is kept in the file", () => {
  const raw = { voice: "british-male", alerts: { approval: { voice: "indian-male" } }, projects: { Kosh: { voice: "el-gone", alerts: { approval: { voice: "sarvam-gone" } } } } };
  assert.deepEqual(resolve(normalize(raw), { alert: ALERT, project: PROJECT }).voice, { value: "indian-male", from: "alert" });
  assert.deepEqual(resolve(normalize({ voice: "british-male", projects: raw.projects }), { alert: ALERT, project: PROJECT }).voice,
    { value: "british-male", from: "everything" });
  writeFileSync(file("config.json"), JSON.stringify(raw));
  assert.deepEqual(config.inspectConfig().problems, []);
  config.updateConfig((c) => ({ ...c, theme: "dark" }));
  assert.equal(readConfig().projects.Kosh.voice, "el-gone");
  reset("config.json");
});

test("odd project names: dots, spaces, quotes and accents work; JavaScript's own names are refused", () => {
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "config", ...args], { encoding: "utf8" });
  for (const name of ["my.app", "two words", 'say "hi"', "it's", "café 2.0", "a.alerts"]) {
    assert.equal(cli("set", `projects.${name}.chime`, "bell").status, 0, name);
    assert.equal(cli("set", `projects.${name}.alerts.approval.repeat`, "2").status, 0, name);
    const r = resolve(config.loadConfig(), { alert: ALERT, project: name });
    assert.deepEqual([r.chime.value, r.repeat.value], ["bell", 2], name);
    assert.equal(cli("reset", `projects.${name}.chime`).status, 0, name);
    assert.equal(cli("reset", `projects.${name}.alerts.approval.repeat`).status, 0, name);
    assert.equal(readConfig().projects, undefined, "empty parents go with the value");
  }
  for (const name of ["__proto__", "constructor", "prototype"]) {
    const r = cli("set", `projects.${name}.chime`, "bell");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /can't be used as project names/);
    assert.equal(resolve(config.loadConfig(), { alert: ALERT, project: name }).chime.from, "everything");
  }
  writeFileSync(file("config.json"), '{"projects":{"__proto__":{"chime":"bell"},"constructor":{"enabled":false}}}');
  assert.equal(resolve(config.loadConfig(), { alert: ALERT, project: "constructor" }).enabled.value, true);
  assert.equal({}.chime, undefined);
  reset("config.json");
});

test("a refused name can't be added as a mute or alias; one an older version saved stays usable", () => {
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "config", ...args], { encoding: "utf8" });
  for (const args of [["project_names.muted", '["__proto__"]'], ["project_names.aliases", '{"constructor":"Foo"}']]) {
    const r = cli("set", ...args);
    assert.notEqual(r.status, 0, args[0]);
    assert.match(r.stderr, /can't be used as project names/);
  }
  writeFileSync(file("config.json"), JSON.stringify({ project_names: { muted: ["prototype"] }, projects: { prototype: { say_name: false } } }));
  assert.equal(cli("check").status, 0, cli("check").stdout);
  assert.equal(cli("set", "project_names.muted", '["prototype","Kosh"]').status, 0);
  assert.deepEqual(config.loadConfig().project_names.muted, ["prototype", "Kosh"]);
  reset("config.json");
});

test("a generic folder such as scratch counts once it has settings, and still isn't announced", () => {
  const cwd = file("scratch");
  assert.equal(core.projectFor(cwd), null);
  writeFileSync(file("config.json"), JSON.stringify({ ...quiet, project_names: { enabled: true }, projects: { scratch: { enabled: false } } }));
  const project = core.projectFor(cwd);
  assert.equal(project, "scratch");
  assert.equal(blockedReason(ALERT, config.loadConfig(), Date.now(), project), "this project is switched off");
  assert.equal(greetingFor(ALERT, config.loadConfig(), project).greet, "Hello.");
  reset("config.json");
});

test("config list shows only what is set; get says what an unset one follows", () => {
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "config", ...args], { encoding: "utf8" });
  const listed = () => {
    const r = cli("list");
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.doesNotMatch(listed(), /alerts\.approval\.chime/);
  assert.match(listed(), /headsup config help/);
  assert.match(cli("get", "alerts.approval.repeat").stdout, /not set \(follows everything: 1\)/);
  cli("set", "alerts.approval.chime", "drop");
  assert.match(listed(), /alerts\.approval\.chime/);
  cli("reset", "alerts.approval.chime");
  assert.doesNotMatch(listed(), /alerts\.approval\.chime/);
  assert.equal(readConfig().alerts.approval.chime, undefined);
  assert.match(cli("help").stdout, /projects\./);
  reset("config.json");
});

test("preview: says the words, the reason and the characters, and records nothing", async () => {
  writeFileSync(file("config.json"), JSON.stringify({ ...optedIn, cooldown_seconds: 0, projects: { Kosh: { greeting: "Boss" } } }));
  const r = await preview(ALERT, PROJECT);
  assert.equal(r.fields.greeting.from, "project");
  assert.deepEqual([r.plays, r.reason, r.recording.provider], [true, null, "elevenlabs"]);
  assert.match(r.line, /^Hello\. /, "a greeting that isn't recorded falls back to the built-in one");
  assert.ok(r.note);
  assert.equal(existsSync(file("state.json")), false);
  assert.equal(existsSync(file("segments")), false);
  writeFileSync(file("config.json"), JSON.stringify({ ...quiet, projects: { Kosh: { enabled: false } } }));
  const off = await preview(ALERT, PROJECT);
  assert.deepEqual([off.plays, off.reason], [false, "this project is switched off"]);
  reset("config.json");
});

test("greeting that is not recorded: built-in Hello without a key, the chosen words with one", { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 && "ffmpeg not installed" }, async () => {
  const c = normalize({ ...quiet, greeting: { text: "Ahoy" } });
  const without = await prepare(c.voice, ALERT, {}, c);
  assert.match(without.line, /^Hello\. /);
  assert.match(without.file, /approval\.mp3$/);
  assert.ok(without.note);
  process.env.HEADS_UP_FAKE_TTS = "1";
  try {
    const made = await prepare(c.voice, ALERT, {}, c);
    assert.match(made.line, /^Ahoy\. /);
    assert.notEqual(made.file, without.file);
    const none = await prepare(c.voice, ALERT, {}, normalize({ ...quiet, greeting: { text: "" } }));
    assert.doesNotMatch(none.line, /^Hello/);
    assert.equal(none.note, null);
  } finally {
    delete process.env.HEADS_UP_FAKE_TTS;
  }
});

// What alert() hands the player, run in its own process with the stand-in platform.
function played(raw, options = {}, env = {}) {
  for (const name of ["played-files", "volume-set", "state.json"]) reset(name);
  writeFileSync(file("config.json"), JSON.stringify({ ...quiet, cooldown_seconds: 0, sound: { headphones: "off" }, volume: { auto: false }, ...raw }));
  const code = `const { alert } = await import(${JSON.stringify(new URL("../core.mjs", import.meta.url).href)});
    const r = alert("approval", ${JSON.stringify(options)}); await r.done; process.stdout.write(JSON.stringify({ played: r.played, reason: r.reason }));`;
  const out = spawnSync(process.execPath, ["--import", new URL("./stop-loader.mjs", import.meta.url).href, "--input-type=module", "-e", code],
    { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(out.status, 0, out.stderr);
  const read = (name) => (existsSync(file(name)) ? readFileSync(file(name), "utf8").trim().split("\n") : []);
  const short = (f) => f.replaceAll("\\", "/").split("/").slice(-2).join("/");
  return { ...JSON.parse(out.stdout), files: read("played-files").map(short), volumes: read("volume-set").map(Number) };
}

test("what plays: chime, voice and repeat for the alert and project", () => {
  const clip = "american-male/approval.mp3";
  assert.deepEqual(played({ chime: false }).files, [clip], "chime: false alone stays silent, as in 1.10");
  assert.deepEqual(played({ chime: false, alerts: { approval: { chime: "bell" } } }).files, ["chimes/bell.mp3", clip], "a chime for approvals only");
  assert.deepEqual(played({ chime_sound: "wood", alerts: { approval: { chime: "off" } } }).files, [clip]);
  assert.deepEqual(played({ chime_sound: "wood" }).files, ["chimes/wood.mp3", clip]);
  const own = { chime: false, projects: { Kosh: { voice: "british-female", alerts: { approval: { repeat: 2, chime: "drop" } } } } };
  const twice = "british-female/approval.mp3";
  assert.deepEqual(played(own, { project: PROJECT }).files, ["chimes/drop.mp3", twice, twice]);
  assert.deepEqual(played(own, { project: "Other" }).files, [clip]);
  assert.deepEqual(played({ chime: false, repeat: 2 }, { repeat: 1 }).files, [clip, clip], "the setting is the least");
  assert.deepEqual(played({ chime: false, repeat: 2 }, { repeat: 3 }).files, [clip, clip, clip], "the agent can ask for more");
  assert.deepEqual(played({ chime: false, repeat: 9 }, { repeat: 9 }).files, [clip, clip, clip], "3 is the most");
});

test("what plays: a set volume beats the agent's, inside the user's cap, and is put back", () => {
  const raw = { chime: false, alerts: { approval: { volume: { speakers: 55, headphones: 30 } } } };
  const [during, after] = played(raw, { volume: 80 }, { HEADS_UP_TEST_VOLUME: "20" }).volumes;
  assert.ok(during === 55 || during === 30, `${during}: the speakers or headphones value, not the agent's 80`);
  assert.equal(after, 20);
});

test("forced tests still obey HEADS_UP_DISABLED", () => {
  const r = played({}, { force: true }, { HEADS_UP_DISABLED: "1" });
  assert.deepEqual([r.played, r.reason, r.files], [false, "disabled by HEADS_UP_DISABLED=1", []]);
});

test("the four chimes are short and together under 60 KB", { skip: spawnSync("ffprobe", ["-version"]).status !== 0 && "ffprobe not installed" }, () => {
  let bytes = 0;
  for (const name of core.CHIMES.filter((n) => n !== "system")) {
    const path = core.chimeFile(name);
    bytes += readFileSync(path).length;
    const seconds = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], { encoding: "utf8" }).stdout);
    assert.ok(seconds > 0 && seconds < 0.6, `${name}: ${seconds}s`);
  }
  assert.ok(bytes < 60_000, `${bytes} bytes`);
});

test("alert() reports the line with the chosen greeting and words", () => {
  writeFileSync(file("config.json"), JSON.stringify({ greeting: { text: "Hi" }, projects: { Kosh: { alerts: { approval: { words: "Kosh waits." } } } } }));
  process.env.HEADS_UP_DISABLED = "1";
  try {
    assert.equal(alert(ALERT, { project: PROJECT }).played, false);
    assert.equal(core.textFor(ALERT, config.loadConfig(), PROJECT), "Kosh waits.");
  } finally {
    delete process.env.HEADS_UP_DISABLED;
    reset("config.json");
  }
});
