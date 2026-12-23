import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

process.env.HEADS_UP_DISABLED = "1";
const { ROOT, DEFAULTS, TEMPLATES, configProblem, loadConfig, normalize, saveConfig, updateConfig } = await import("../core.mjs");
const { CONFIG_PATH } = await import("../config.mjs");
const { PINNED } = await import("../local.mjs");
const good = join(DATA, "config.last-good.json");
const cli = (...args) => spawnSync(process.execPath, [join(ROOT, "cli.mjs"), ...args], { encoding: "utf8" });
const json = (...args) => {
  const r = cli("config", ...args, "--json");
  assert.ifError(r.error);
  assert.equal(r.stderr, "");
  return { code: r.status, ...JSON.parse(r.stdout) };
};
const write = (value) => writeFileSync(CONFIG_PATH, JSON.stringify(value));
const disk = () => JSON.parse(readFileSync(CONFIG_PATH, "utf8"));

test("1.8 config with Windows line endings loads unchanged and saves 1.8-compatible switches", () => {
  const old = {
    enabled: false, muted_until: "2030-01-01T12:00Z", statuses: { review: false },
    wording: { review: "Please take a look." },
    project_names: { enabled: true, aliases: { app: "The App" }, muted: ["quiet-app"] },
    local: { speed: 1.2 }, cooldown_seconds: 10,
  };
  writeFileSync(CONFIG_PATH, "\uFEFF" + JSON.stringify(old, null, 2).replaceAll("\n", "\r\n"));
  const c = loadConfig();
  assert.deepEqual(c, normalize({ ...old, remind: { enabled: false } }));
  assert.equal(c.theme, "auto");
  assert.equal(c.statuses.review, false);
  assert.equal(c.wording.review, "Please take a look.");
  assert.equal(c.project_names.aliases.app, "The App");
  assert.ok(c.project_names.muted.includes("quiet-app"));
  assert.equal(readFileSync(good, "utf8"), readFileSync(CONFIG_PATH, "utf8"));
  saveConfig(c);
  const file = disk();
  assert.deepEqual(file.alerts.review, { enabled: false, words: "Please take a look." });
  assert.equal(file.say_project_names, true);
  assert.deepEqual(file.projects.app, { say_name: true, spoken_name: "The App" });
  assert.deepEqual(file.projects["quiet-app"], { say_name: false, spoken_name: "" });
  assert.deepEqual(file.project_names, c.project_names);
  assert.deepEqual(file.wording, c.wording);
  assert.deepEqual(file.statuses, c.statuses);
  assert.deepEqual(loadConfig(), c);
});

test("canonical names win and extra data survives at every depth", () => {
  write(JSON.parse(`{
    "__proto__": {"constructor": {"extra": true}},
    "answer": {"mode": "always"},
    "theme": "light",
    "statuses": {"review": false, "future": {"enabled": true}},
    "wording": {"review": "The old line."},
    "alerts": {"review": {"enabled": true, "words": "", "extra": {"x": 1}}, "future": {"a": 2}, "future_empty": {}},
    "project_names": {"enabled": true, "aliases": {"app": "Old"}, "muted": ["app"], "extra": 7},
    "say_project_names": false,
    "projects": {"app": {"say_name": true, "spoken_name": "New", "extra": 9}, "__proto__": {"spoken_name": "Safe"}},
    "volume": {"headphones": {"custom": {"unit": "percent"}}},
    "locations": [{"mac": "01:02:03:04:05:06", "name": "Office", "extra": {"tag": 1}}]
  }`));
  const c = loadConfig();
  assert.equal(c.statuses.review, true);
  assert.equal(c.wording.review, undefined);
  assert.equal(c.project_names.enabled, false);
  assert.deepEqual(c.project_names.muted, []);
  assert.equal(c.project_names.aliases.app, "New");
  assert.equal(Object.getOwnPropertyDescriptor(c.project_names.aliases, "__proto__").value, "Safe");
  assert.deepEqual(c.answer, { popup: false });
  assert.equal({}.extra, undefined);
  const mismatch = json("check");
  assert.equal(mismatch.code, 1);
  for (const name of ["alerts.review.enabled", "alerts.review.words", "projects.app.say_name", "projects.app.spoken_name", "say_project_names"]) {
    assert.match(mismatch.problems.find((p) => p.name === name)?.message ?? "", /Disagrees with/);
  }
  assert.equal(json("set", "theme", "dark").code, 0);
  const saved = disk();
  assert.equal(saved.theme, "dark");
  assert.equal(saved.alerts.review.extra.x, 1);
  assert.equal(saved.alerts.future.a, 2);
  assert.deepEqual(saved.alerts.future_empty, {});
  assert.equal(saved.statuses.future.enabled, true);
  assert.equal(saved.project_names.extra, 7);
  assert.equal(saved.projects.app.extra, 9);
  assert.equal(saved.volume.headphones.custom.unit, "percent");
  assert.equal(saved.locations[0].extra.tag, 1);
  assert.equal(saved.__proto__.constructor.extra, true);
  assert.equal(saved.answer.mode, "always");
  assert.equal({}.extra, undefined);
});

test("CLI lists, gets, sets and resets with tracking, validation and legacy names", () => {
  write({});
  assert.deepEqual(json().settings.map(({ name, value }) => [name, value]), [["remind.enabled", false]]);
  const listed = new Set(json("list").settings.map((r) => r.name));
  const leaves = (value, path = "") => {
    if (value === null || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length) return [path];
    return Object.entries(value).flatMap(([key, child]) => leaves(child, path ? `${path}.${key}` : key));
  };
  const names = leaves(DEFAULTS).filter((name) => !["wording", "project_names.aliases", "project_names.muted"].includes(name));
  for (const name of names) {
    const canonical = name === "project_names.enabled" ? "say_project_names" : name.replace(/^statuses\.(.+)$/, "alerts.$1.enabled");
    assert.ok(listed.has(canonical), `Missing ${canonical} from config list`);
  }
  for (const { id } of TEMPLATES) assert.ok(listed.has(`alerts.${id}.words`));
  assert.ok(listed.has("projects.<name>.spoken_name"));
  assert.ok(listed.has("projects.<name>.say_name"));
  assert.ok(listed.has("local.model"));
  assert.deepEqual(json("get", "theme"), { code: 0, name: "theme", value: "auto" });
  assert.deepEqual(json("set", "theme", "dark"), { code: 0, name: "theme", old: "auto", value: "dark" });
  assert.ok(json().settings.some((row) => row.name === "theme"));
  assert.equal(json("reset", "theme").value, "auto");
  assert.match(json("set", "cooldown_seconds", "5000").error, /0 to 3600/);
  assert.match(json("set", "cooldown_second", "1").error, /Did you mean cooldown_seconds/);
  assert.equal(disk().cooldown_seconds, DEFAULTS.cooldown_seconds);
  assert.match(json("set", "volume.headphones.cap", "20").error, /floor ≤ target ≤ cap/);
  assert.equal(json("set", "volume.headphones.target", "20").value, 20);
  assert.equal(json("set", "volume.headphones.cap", "20").value, 20);
  assert.equal(json("set", "statuses.review", "false").name, "alerts.review.enabled");
  assert.match(json("set", "wording.review", "Read the report.").note, /next session/);
  assert.match(json("set", "say.detail", "short").note, /next session/);
  assert.match(json("set", "agent_instructions", "Keep it short.").note, /next session/);
  assert.match(json("set", "project_names.enabled", "true").error, /local voice or add a provider key/);
  assert.deepEqual(json("set", "project_names.aliases", '{"one.two":"One Two"}').value, { "one.two": "One Two" });
  assert.equal(json("get", "projects.one.two.spoken_name").value, "One Two");
  assert.deepEqual(json("set", "project_names.muted", '["one.two"]').value, ["one.two"]);
  assert.equal(json("get", "projects.one.two.say_name").value, false);
  assert.equal(json("reset", "projects.one.two.say_name").value, true);
  assert.equal(json("reset", "wording.review").value, TEMPLATES.find((t) => t.id === "review").text);
  assert.equal(json("check").code, 0);
  assert.match(cli("config", "set", "theme", "light").stdout, /"auto".*"light"/);
});

test("check names malformed fields, conflicting volume limits and reserved names", () => {
  write({ answer: { enabled: true }, "answer.mode": "always", theme: "bright", cooldown_seconds: 5000,
    hooks: { permission: "yes" }, say: [], alerts: { review: { enabled: 0 } },
    volume: { headphones: { target: 35, cap: 25 } }, local: { model: "small" }, constructor: "unknown" });
  const result = json("check");
  assert.equal(result.code, 1);
  assert.deepEqual(new Set(result.problems.map((p) => p.name)), new Set([
    "answer", "answer.mode", "theme", "cooldown_seconds", "hooks.permission", "say", "alerts.review.enabled",
    "volume.headphones", "local.model", "constructor",
  ]));
  assert.match(result.problems[0].message, /Only the user can change this, on the settings page/);
  for (const verb of ["set", "reset"]) {
    const r = json(verb, "answer.mode", "false");
    assert.equal(r.code, 1);
    assert.match(r.error, /Only the user can change this/);
  }
  assert.equal(json("get", "local.model").value, "none");
  assert.match(json("set", "local.model", "full").error, /headsup local install small\|full or headsup local remove/);
  const local = join(DATA, "local");
  mkdirSync(join(local, "engine"), { recursive: true });
  mkdirSync(join(local, "model"), { recursive: true });
  writeFileSync(join(local, "installed.json"), JSON.stringify(PINNED));
  writeFileSync(join(local, "engine", "sherpa-onnx.node"), "");
  writeFileSync(join(local, "model", PINNED.file), "");
  assert.equal(json("get", "local.model").value, "full");
  assert.equal(json("set", "theme", "dark").code, 0);
  assert.equal(disk().local.model, undefined);
  assert.equal(json("set", "live.enabled", "true").value, true);
  rmSync(local, { recursive: true, force: true });
});

test("status shows the unanswered reminder as it is set", () => {
  for (const [enabled, word] of [[true, "on"], [false, "off"]]) {
    write({ remind: { enabled } });
    assert.match(cli("status").stdout, new RegExp(`Hooks:.*reminder ${word}\\n`));
  }
});

test("a broken file preserves off and mute, falls back safely, and keeps three originals", () => {
  write({ enabled: false, statuses: { review: false }, theme: "dark" });
  assert.equal(loadConfig().enabled, false);
  const bad = '{"enabled": false,}';
  writeFileSync(CONFIG_PATH, bad);
  assert.equal(loadConfig().enabled, false);
  assert.equal(configProblem().using, "config.last-good.json");
  assert.match(cli("status").stdout, /Config:.*Using config.last-good.json/);
  assert.equal(json("check").code, 1);
  assert.equal(json("get", "enabled").code, 1);
  assert.equal(cli("mute", "30").status, 0);
  assert.equal(disk().enabled, false);
  assert.ok(disk().muted_until);
  assert.equal(disk().statuses.review, false);
  assert.equal(disk().theme, "dark");
  let kept = readdirSync(DATA).filter((n) => n.startsWith("config.broken-"));
  assert.equal(readFileSync(join(DATA, kept[0]), "utf8"), bad);
  for (const broken of ['{"theme":', "[]", "null"]) {
    writeFileSync(CONFIG_PATH, broken);
    assert.equal(loadConfig().enabled, false);
    assert.equal(cli("off").status, 0);
  }
  kept = readdirSync(DATA).filter((n) => n.startsWith("config.broken-"));
  assert.equal(kept.length, 3);
  assert.ok(kept.every((n) => readFileSync(join(DATA, n), "utf8") !== bad));
  rmSync(good);
  writeFileSync(CONFIG_PATH, '{"enabled":');
  assert.equal(loadConfig().enabled, false);
  assert.match(configProblem().message, /defaults with alerts off/);
  const mute = cli("mute");
  assert.equal(mute.status, 0);
  assert.match(mute.stdout, /defaults with alerts off/);
  assert.equal(disk().enabled, false);
  assert.equal(configProblem()?.using, "defaults with alerts off");
  loadConfig();
  assert.equal(configProblem(), null);
  writeFileSync(CONFIG_PATH, "{");
  saveConfig({ theme: "light" });
  assert.equal(disk().enabled, false);
  assert.equal(disk().theme, "light");
});

test("concurrent processes merge their changes and take over a stale lock", async () => {
  write({});
  const lock = join(DATA, "config.lock");
  mkdirSync(lock);
  const then = new Date(Date.now() - 10_000);
  utimesSync(lock, then, then);
  const run = promisify(execFile);
  await Promise.all([
    run(process.execPath, [join(ROOT, "cli.mjs"), "off"]),
    run(process.execPath, [join(ROOT, "cli.mjs"), "mute", "10"]),
    run(process.execPath, [join(ROOT, "cli.mjs"), "config", "set", "theme", "dark"]),
  ]);
  assert.equal(disk().enabled, false);
  assert.ok(disk().muted_until);
  assert.equal(disk().theme, "dark");
  const child = spawnSync(process.execPath, ["-e", ""]);
  mkdirSync(join(lock, `${child.pid}-dead`), { recursive: true });
  updateConfig((c) => { c.theme = "light"; });
  writeFileSync(lock, "ownerless lock");
  assert.equal(json("set", "enabled", "true").code, 0);
  assert.equal(disk().theme, "light");
});

test("read-only folders still allow reads and refuse saves without changing config", {
  skip: process.platform === "win32" || process.getuid?.() === 0,
}, () => {
  write({ enabled: false });
  chmodSync(DATA, 0o500);
  try {
    assert.equal(loadConfig().enabled, false);
    const r = cli("on");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Could not save settings/);
    assert.equal(disk().enabled, false);
    chmodSync(DATA, 0);
    assert.equal(loadConfig().enabled, false);
    assert.match(configProblem().message, /could not be read/);
    chmodSync(DATA, 0o700);
    write({ enabled: true });
    assert.equal(loadConfig().enabled, true);
    chmodSync(DATA, 0o100);
    assert.equal(loadConfig().enabled, false);
    assert.match(configProblem().message, /Settings folder could not be read/);
  } finally {
    chmodSync(DATA, 0o700);
  }
});


test("config check compares both project maps and treats stock words like an absent override", () => {
  const { text } = TEMPLATES.find((t) => t.id === "review");
  write({ wording: {}, alerts: { review: { words: text } }, projects: {}, project_names: { muted: ["ghost"] } });
  assert.deepEqual(json("check").problems.map((p) => p.name), ["projects.ghost.say_name"]);
});

test("config rejects unusable dates and text and shows harmless cleanup", () => {
  write({});
  assert.match(json("set", "muted_until", "6").error, /ISO 8601/);
  assert.match(json("set", "muted_until", "2001-01-01T10:00:00Z").error, /future/);
  for (const [input, saved] of [
    ["2099-01-15T18:00:00+0530", "2099-01-15T12:30:00.000Z"],
    ["2099-01-15T18:00:00.123456Z", "2099-01-15T18:00:00.123Z"],
    ["2099-01-15T18:00:00z", "2099-01-15T18:00:00.000Z"],
    ["2099-01-15 18:00:00Z", "2099-01-15T18:00:00.000Z"],
  ]) assert.equal(JSON.parse(cli("config", "set", "--json", "muted_until", input).stdout).value, saved);
  assert.equal(JSON.parse(cli("config", "get", "--json", "theme").stdout).value, "auto");
  assert.match(json("set", "alerts.review.words", "!!!").error, /speakable text/);
  assert.match(json("set", "projects.app.spoken_name", "🚀").error, /speakable text/);
  assert.equal(json("set", "projects.app.spoken_name", "App/2").value, "App2");
  assert.match(json("set", "live.enabled", "true").error, /local voice or add a provider key/);
  assert.equal(cli("mute", "-5").status, 1);
  assert.match(cli("config", "set", "alerts.review.words", "Use", "--json", "here").stdout, /Use --json here/);
  const list = json("list").settings;
  assert.match(list.find((s) => s.name === "voice").allowed, /british-female/);
  assert.ok(list.some((s) => s.name === "projects.<name>.spoken_name"));
});

test("config rejects malformed alias maps and project names over the limit", () => {
  const name = "x".repeat(81);
  write({ alerts: {}, project_names: { aliases: "bad" }, projects: { [name]: { say_name: false } } });
  assert.deepEqual(loadConfig().project_names.aliases, {});
  assert.ok(json("check").problems.some((p) => p.message.includes("80 characters")));
  assert.match(json("set", `projects.${name}.spoken_name`, "Alias").error, /80 characters/);
});

test("config follows a working symlink and refuses a dangling one", (t) => {
  const folder = join(DATA, "linked"), source = join(folder, "settings.json");
  mkdirSync(folder);
  rmSync(CONFIG_PATH);
  try { symlinkSync(source, CONFIG_PATH, "file"); }
  catch (e) {
    if (process.platform !== "win32" || !["EPERM", "EACCES"].includes(e.code)) throw e;
    write({});
    return t.skip("Symlink creation needs Windows Developer Mode");
  }
  try {
    assert.equal(loadConfig().enabled, false);
    assert.match(configProblem().message, /could not be read/);
    assert.equal(json("set", "theme", "dark").code, 1);
    writeFileSync(source, "{");
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const earlier = readdirSync(DATA).filter((n) => n.startsWith("config.broken-"));
      chmodSync(folder, 0o500);
      try { assert.equal(json("set", "theme", "dark").code, 1); }
      finally { chmodSync(folder, 0o700); }
      assert.equal(readFileSync(source, "utf8"), "{");
      assert.deepEqual(readdirSync(DATA).filter((n) => n.startsWith("config.broken-")), earlier);
    }
    assert.equal(json("set", "theme", "dark").code, 0);
    assert.equal(lstatSync(CONFIG_PATH).isSymbolicLink(), true);
    assert.equal(JSON.parse(readFileSync(source, "utf8")).theme, "dark");
    assert.ok(readdirSync(DATA).some((n) => n.startsWith("config.broken-") && readFileSync(join(DATA, n), "utf8") === "{"));
    if (process.platform !== "win32") {
      rmSync(CONFIG_PATH);
      symlinkSync("/dev/null", CONFIG_PATH);
      assert.equal(loadConfig().enabled, false);
      assert.match(configProblem().message, /regular file/);
    }
  } finally { rmSync(CONFIG_PATH); write({}); }
});

test("Stop shortcuts use the same validator in the CLI and settings", async () => {
  write({});
  const { patchConfig } = await import("../config.mjs");
  assert.equal(loadConfig().stop.shortcut, "auto");
  assert.equal(json("set", "stop.shortcut", "Ctrl+Alt+S").code, 0);
  assert.equal(disk().stop.shortcut, "ctrl+alt+s");
  assert.equal(json("get", "stop.shortcut").value, "ctrl+alt+s");
  assert.equal(json("set", "stop.shortcut", "ctrl+ctrl+s").code, 1);
  assert.equal(json("set", "stop.shortcut", "alt+opt+s").code, 1);
  if (process.platform !== "win32") assert.equal(json("set", "stop.shortcut", "cmd+opt+.").code, 0);
  assert.equal(json("set", "stop.shortcut", "ctrl+alt+s").code, 0);
  assert.throws(() => patchConfig(loadConfig(), { stop: { shortcut: "shift+s" } }), /stop\.shortcut/);
  if (process.platform === "win32") assert.equal(normalize({ stop: { shortcut: "cmd+s" } }).stop.shortcut, "off");
  assert.throws(() => patchConfig(loadConfig(), { stop: { shortcut: "bad" } }), /stop\.shortcut/);
  assert.equal(normalize({ stop: { shortcut: false } }).stop.shortcut, "off");
});
