// 1.9.0 and 1.10.0 keep reading a file written by this version, and keep the new settings
// when they save. A default config plays what 1.10.0 played. Both run from their git tags.
import { DATA, quiet } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const { TEMPLATES, loadConfig, normalize, prepare, resolveChoices, saveConfig } = await import("../core.mjs");
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const git = (args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
const missing = (tag) => git(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status !== 0;

function checkout(tag) {
  const dir = join(DATA, tag);
  mkdirSync(dir, { recursive: true });
  assert.equal(git(["archive", "--format=tar", "-o", join(dir, "src.tar"), tag]).status, 0);
  assert.equal(spawnSync("tar", ["-xf", "src.tar"], { cwd: dir }).status, 0);
  return realpathSync(dir); // the Mac's temp folder is a link, and modules report real paths
}
const node = (dir, args) => {
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

const window = [{ days: ["sat", "sun"], start: "22:00", end: "07:00" }];
const level = { voice: "british-male", volume: { speakers: 40, headphones: 20 }, chime: "bell" };
const NEW = {
  greeting: { text: "Hi" }, repeat: 2, chime_sound: "wood", quiet_times: window,
  alerts: { approval: { ...level, repeat: 3, greeting: "Ahem", quiet_times: window } },
  projects: { "my.app": { ...level, enabled: false, greeting: "", quiet_times: window, alerts: { approval: { ...level, enabled: true, words: "Look.", repeat: 1 } } } },
};

// Only the settings this version added, as the file holds them.
const added = () => {
  const f = JSON.parse(readFileSync(join(DATA, "config.json"), "utf8"));
  return { greeting: f.greeting, repeat: f.repeat, chime_sound: f.chime_sound, quiet_times: f.quiet_times, alerts: { approval: f.alerts?.approval }, projects: { "my.app": f.projects?.["my.app"] } };
};

for (const tag of ["v1.9.0", "v1.10.0"]) {
  test(`${tag} reads a file from this version and keeps the new settings when it saves`, { skip: missing(tag) && !process.env.CI && `no ${tag} tag here` }, () => {
    const dir = checkout(tag);
    saveConfig(normalize(NEW));
    const before = added();
    const wanted = resolveChoices(loadConfig(), { alert: "approval", project: "my.app" });
    assert.match(node(dir, ["cli.mjs", "config", "list", "--json"]), /"theme"/);
    node(dir, ["cli.mjs", "config", "set", "theme", "dark"]);
    node(dir, ["cli.mjs", "config", "set", "alerts.approval.words", "Old words."]);
    const code = `const m = await import(${JSON.stringify(pathToFileURL(join(dir, "config.mjs")).href)}); m.saveConfig(m.loadConfig());`;
    node(dir, ["--input-type=module", "-e", code]);
    const after = added();
    assert.equal(after.alerts.approval.words, "Old words.");
    delete after.alerts.approval.words;
    delete before.alerts.approval.words;
    assert.deepEqual(after, before);
    assert.equal(loadConfig().theme, "dark");
    assert.deepEqual(resolveChoices(loadConfig(), { alert: "approval", project: "my.app" }), wanted);
  });
}

test("a default config plays the same clips and says the same words as 1.10.0", { skip: missing("v1.10.0") && !process.env.CI && "no v1.10.0 tag here" }, async () => {
  const dir = checkout("v1.10.0");
  const voices = Object.keys(JSON.parse(readFileSync(join(ROOT, "voices.json"), "utf8")));
  const run = `const m = await import(MODULE); const c = m.normalize(${JSON.stringify(quiet)}); const out = [];
    for (const voice of ${JSON.stringify(voices)}) for (const t of m.TEMPLATES) {
      const p = await m.prepare(voice, t.id, { project: "Kosh" }, c);
      out.push([voice, t.id, p.file, p.line, p.note]);
    }
    process.stdout.write(JSON.stringify(out));`;
  const code = run.replace("MODULE", JSON.stringify(pathToFileURL(join(dir, "core.mjs")).href));
  const old = JSON.parse(node(dir, ["--input-type=module", "-e", code]));
  const c = normalize(quiet);
  assert.equal(old.length, voices.length * TEMPLATES.length);
  for (const [voice, id, oldFile, line, note] of old) {
    const now = await prepare(voice, id, { project: "Kosh" }, c);
    assert.deepEqual([relative(ROOT, now.file), now.line, now.note], [relative(dir, oldFile), line, note]);
    assert.deepEqual(readFileSync(now.file), readFileSync(oldFile));
  }
});
