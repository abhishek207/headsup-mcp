import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const { withHeadsUp, withoutHeadsUp, withoutSection, shim, pluginPath, quote, TOOL_RULE, OLD_TOOL_RULE, PLUGIN } = await import("../tools/install.mjs");

// A settings.json with a pre-plugin heads-up setup mixed in with the user's own things.
const theirs = {
  model: "opus",
  permissions: { allow: ["Bash(ls:*)", OLD_TOOL_RULE] },
  hooks: {
    Stop: [{ hooks: [{ type: "command", command: "node /Users/me/Dev/headsup-mcp/hook.mjs", async: true }, { type: "command", command: "other.sh" }] }],
    UserPromptSubmit: [{ hooks: [{ type: "command", command: "node /Users/me/Dev/headsup-mcp/hook.mjs", async: true }] }],
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard.sh" }] }],
  },
};

test("installer: allows the plugin's tool and removes the pre-plugin hooks, keeping the user's own", () => {
  const s = withHeadsUp(theirs);
  assert.equal(s.model, "opus");
  assert.deepEqual(s.permissions.allow, ["Bash(ls:*)", TOOL_RULE]);
  assert.deepEqual(s.hooks.PreToolUse, theirs.hooks.PreToolUse);
  assert.deepEqual(s.hooks.Stop, [{ hooks: [{ type: "command", command: "other.sh" }] }]);
  assert.equal(s.hooks.UserPromptSubmit, undefined, "the plugin brings its own hooks; old ones would double every alert");
  assert.deepEqual(withHeadsUp(s), s, "running it twice changes nothing");
});

test("installer: uninstall leaves only the user's own settings", () => {
  const s = withoutHeadsUp(withHeadsUp(theirs));
  assert.deepEqual(s.permissions.allow, ["Bash(ls:*)"]);
  assert.deepEqual(Object.keys(s.hooks).sort(), ["PreToolUse", "Stop"]);
  assert.deepEqual(withoutHeadsUp({ hooks: { Stop: theirs.hooks.UserPromptSubmit } }), {}, "an emptied hooks block goes away");
});

test("installer: the old CLAUDE.md section comes out, the rest stays", () => {
  const md = "# Mine\n\n<!-- heads-up:start -->\n## Voice alerts\nCall notify_user.\n<!-- heads-up:end -->\n";
  assert.equal(withoutSection(md), "# Mine\n");
  assert.equal(withoutSection("Call notify_user when done."), "Call notify_user when done.");
});

test("installer: finds where Claude Code installed the plugin", () => {
  const dir = join(DATA, "claude-config");
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { [PLUGIN]: [{ scope: "user", installPath: "/x/cache/heads-up/heads-up/1.5.0" }] } }));
  assert.equal(pluginPath(dir), "/x/cache/heads-up/heads-up/1.5.0");
  assert.equal(pluginPath(join(DATA, "nowhere")), null);
});

test("installer: the headsup command runs the copy recorded in DATA/root", { skip: process.platform === "win32" && "needs /bin/sh" }, () => {
  const app = join(DATA, "app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "cli.mjs"), "console.log('ran ' + process.argv.slice(2).join(' '))");
  writeFileSync(join(DATA, "root"), app);
  const file = join(DATA, "headsup");
  writeFileSync(file, shim(process.execPath, "/nowhere", "darwin"));
  chmodSync(file, 0o755);
  const r = spawnSync(file, ["status"], { encoding: "utf8", env: { ...process.env, HEADS_UP_HOME: DATA } });
  assert.equal(r.stdout.trim(), "ran status");
  assert.match(readFileSync(file, "utf8"), /^#!\/bin\/sh/);
});

test("installer: odd install paths stay plain text in the headsup command", { skip: process.platform === "win32" && "needs /bin/sh" }, () => {
  for (const p of ["/x/a;touch pwned", "/x/$(touch pwned)", "/x/it's here", "/x/`touch pwned`"]) {
    const r = spawnSync("/bin/sh", ["-c", `v=${quote(p)}; printf '%s' "$v"`], { encoding: "utf8", cwd: DATA });
    assert.equal(r.stdout, p);
  }
  assert.equal(existsSync(join(DATA, "pwned")), false);
  assert.equal(quote("/usr/local/bin/node"), "/usr/local/bin/node");
});

test("installer: runs when started through a symlinked folder (macOS /var is /private/var)", { skip: process.platform === "win32" && "symlinks need admin" }, () => {
  const link = join(DATA, "linked-checkout");
  symlinkSync(join(import.meta.dirname, ".."), link);
  const env = { ...process.env, HOME: join(DATA, "home"), CLAUDE_CONFIG_DIR: join(DATA, "claude-cfg"), PATH: "/usr/bin:/bin" };
  const r = spawnSync(process.execPath, [join(link, "tools", "install.mjs"), "--dry-run"], { encoding: "utf8", env });
  assert.match(r.stdout, /Dry run: nothing was changed/);
});

test("installer: the star line needs a terminal", { skip: process.platform === "win32" && "HOME isn't used there" }, () => {
  const home = join(DATA, "star-home");
  const env = { ...process.env, HOME: home, HEADS_UP_HOME: join(DATA, "star-data"), CLAUDE_CONFIG_DIR: join(home, ".claude"), PATH: "/usr/bin:/bin" };
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "..", "tools", "install.mjs")], { encoding: "utf8", env });
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /Star it on GitHub/);
});

test("installer: refreshes the Codex marketplace before the plugin; a local folder is no failure", { skip: process.platform === "win32" && "the stand-in is a shell script" }, () => {
  const bin = join(DATA, "codex-bin"), log = join(DATA, "codex.log"), home = join(DATA, "codex-home");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex"), `#!/bin/sh
echo "$*" >> "$LOG"
if [ "$3" = upgrade ] && [ -n "$UPGRADE_ERROR" ]; then echo "$UPGRADE_ERROR" >&2; exit 1; fi
`);
  chmodSync(join(bin, "codex"), 0o755);
  // PATH holds only the stand-in, so no real claude or codex can be reached.
  const install = (error) => {
    rmSync(log, { force: true });
    const env = { ...process.env, HOME: home, HEADS_UP_HOME: join(home, "data"), CLAUDE_CONFIG_DIR: join(home, ".claude"), PATH: bin, LOG: log, UPGRADE_ERROR: error };
    return spawnSync(process.execPath, [join(import.meta.dirname, "..", "tools", "install.mjs"), "--source", "abhishek207/headsup-mcp"], { encoding: "utf8", env }).stdout;
  };
  const ran = /✓ Refresh the heads-up marketplace in Codex/;
  assert.match(install(""), ran);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [
    "plugin marketplace add abhishek207/headsup-mcp",
    "plugin marketplace upgrade heads-up",
    "plugin add heads-up@heads-up",
  ]);
  assert.match(install("Error: marketplace `heads-up` is not configured as a Git marketplace"), ran);
  assert.match(install("Error: could not reach github.com"), /✗ Couldn't refresh[^\n]*could not reach github\.com\n\s+Run it yourself: codex plugin marketplace upgrade heads-up/);
});

test("paths: a plugin copy takes the headsup command only from a missing or no newer copy", () => {
  const home = join(DATA, "root-home");
  const copy = (version) => {
    const dir = join(DATA, "plugins", "cache", "heads-up", "heads-up", version);
    mkdirSync(dir, { recursive: true });
    for (const file of ["paths.mjs", "storage.mjs"]) copyFileSync(join(import.meta.dirname, "..", file), join(dir, file));
    writeFileSync(join(dir, "cli.mjs"), "");
    return realpathSync(dir);
  };
  // What DATA/root holds after a hook or server of that copy starts.
  const start = (dir) => {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(join(dir, "paths.mjs")).href)})`],
      { encoding: "utf8", env: { ...process.env, HEADS_UP_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(home, "root"), "utf8");
  };
  const old = copy("1.9.0"), next = copy("1.10.0");
  assert.equal(start(old), old, "nothing recorded yet");
  assert.equal(start(next), next, "1.10 is newer than 1.9");
  assert.equal(start(old), next, "an app still on 1.9 leaves it alone");
  rmSync(next, { recursive: true });
  assert.equal(start(old), old, "the recorded copy is gone");
  writeFileSync(join(home, "root"), join(DATA, "some-checkout"));
  assert.equal(start(old), old);
});
