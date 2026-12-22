import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, test } from "node:test";

const HOOK = fileURLToPath(new URL("../hook.mjs", import.meta.url));
const read = (f, fallback) => {
  try {
    return JSON.parse(readFileSync(join(DATA, f), "utf8"));
  } catch {
    return fallback;
  }
};

function hook(event, env = {}) {
  const { args, input } = event;
  return spawnSync(process.execPath, [HOOK, ...(args ?? [])], {
    input: input ?? JSON.stringify({ session_id: "test-session", cwd: join(DATA, "scratch"), ...event }),
    encoding: "utf8",
    env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ATTENDED: "1", ...env },
  });
}

// The hook plays from a detached child; wait for it to record the alert.
async function nextAlert(before) {
  for (let i = 0; i < 50; i++) {
    const h = read("state.json", { history: [] }).history;
    if (h.length > before) return h[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("no alert recorded");
}

const historyLength = () => read("state.json", { history: [] }).history.length;
const startTurn = (secsAgo) => writeFileSync(join(DATA, "turns.json"), JSON.stringify({ "test-session": new Date(Date.now() - secsAgo * 1000).toISOString() }));

const config = (detail = "brief", enabled = true, voice = "local-am_michael") => writeFileSync(join(DATA, "config.json"), JSON.stringify({
  live: { enabled },
  voice,
  custom_voices: [{ provider: "local", provider_id: "am_michael" }],
  say: { detail },
}));
const permission = { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test", description: "Run the refund checks" } };
const prompt = { hook_event_name: "Notification", notification_type: "permission_prompt" };

beforeEach(() => {
  for (const file of ["turns.json", "pending", "config.json"]) rmSync(join(DATA, file), { recursive: true, force: true });
});

test("hook: background sessions are ignored", () => {
  hook({ hook_event_name: "UserPromptSubmit" }, { CLAUDE_CODE_SESSION_ATTENDED: "0" });
  assert.deepEqual(read("turns.json", {}), {});
  assert.match(readFileSync(join(DATA, "hook.log"), "utf8"), /ignored: background session/);
});

test("hook: prompt submit records the turn start", () => {
  hook({ hook_event_name: "UserPromptSubmit" });
  assert.ok(read("turns.json", {})["test-session"]);
});

test("hook: short turns stay quiet", () => {
  startTurn(10);
  const before = historyLength();
  hook({ hook_event_name: "Stop" });
  assert.equal(historyLength(), before);
  assert.deepEqual(read("turns.json", {}), {});
});

test("hook: a long turn alerts completed, or input when it ends with a question", async () => {
  startTurn(600);
  let before = historyLength();
  hook({ hook_event_name: "Stop", last_assistant_message: "All done." });
  let a = await nextAlert(before);
  assert.equal(a.status, "completed");
  assert.equal(a.source, "hook:Stop");

  startTurn(600);
  before = historyLength();
  hook({ hook_event_name: "Stop", last_assistant_message: "Which one do you want?" });
  a = await nextAlert(before);
  assert.equal(a.status, "input");
});

test("hook: permission prompt alerts approval", async () => {
  const before = historyLength();
  hook({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission" });
  assert.equal((await nextAlert(before)).status, "approval");
});

test("hook: Codex's approval request alerts approval and leaves the decision to Codex", async () => {
  const before = historyLength();
  const r = hook({ hook_event_name: "PermissionRequest", tool_name: "Bash" });
  assert.equal(r.stdout, "", "no decision printed, so Codex still asks the user");
  const a = await nextAlert(before);
  assert.equal(a.status, "approval");
  assert.equal(a.source, "hook:PermissionRequest");
});

test("hook: Claude's registered permission hook stores words and Notification uses them once", async () => {
  const registration = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url))).hooks.PermissionRequest[0].hooks[0];
  assert.equal(registration.async, true);
  assert.equal(registration.command, 'node "${CLAUDE_PLUGIN_ROOT}/hook.mjs" --stash-permission');
  config();
  const before = historyLength();
  const r = hook({ ...permission, args: ["--stash-permission"] });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  const pending = read("pending/test-session.json", {});
  assert.equal(pending.tool, "Bash");
  assert.doesNotMatch(JSON.stringify(pending), /npm test/);
  assert.equal(historyLength(), before);
  hook(prompt);
  const a = await nextAlert(before);
  assert.equal(a.source, "hook:Notification");
  assert.equal(a.message, "I need your approval to run a command: Run the refund checks.");
  assert.deepEqual(readdirSync(join(DATA, "pending")), []);
});

test("hook: saved permission words are dropped when stale, about another tool, or after the turn", async () => {
  config();
  const file = join(DATA, "pending", "test-session.json");
  const other = join(DATA, "pending", "other-session.json");
  const save = (path, tool, need) => {
    mkdirSync(join(DATA, "pending"), { recursive: true });
    writeFileSync(path, JSON.stringify({ tool, need }));
  };
  save(other, "Edit", "Other session.");
  save(file, "Bash", "Expired.");
  const old = new Date(Date.now() - 61_000);
  utimesSync(file, old, old);
  let before = historyLength();
  hook(prompt);
  assert.equal((await nextAlert(before)).message, undefined);

  save(file, "Edit", "Another tool.");
  before = historyLength();
  hook({ ...prompt, message: "Claude needs your permission to use Bash" });
  assert.equal((await nextAlert(before)).message, undefined);

  save(file, "Bash", "Answered.");
  hook({ hook_event_name: "Stop" });
  assert.deepEqual(readdirSync(join(DATA, "pending")), ["other-session.json"]);
});

test("hook: a session named like a built-in property has no recorded turn", () => {
  const before = historyLength();
  hook({ hook_event_name: "Stop", session_id: "toString" });
  assert.match(readFileSync(join(DATA, "hook.log"), "utf8").trimEnd().split("\n").at(-1), /no turn start recorded/);
  assert.equal(historyLength(), before);
});

test("hook: Codex permission and Stop pass live words only for an enabled local voice", async () => {
  config("short");
  let before = historyLength();
  hook(permission);
  assert.equal((await nextAlert(before)).message, "I need your approval to run a command: Run the refund checks.");
  const turn = { hook_event_name: "Stop", last_assistant_message: "I tested both flows. Checkout is waiting on this choice. Should I stage it today?\n\n| Result |\n| --- |" };
  for (const [detail, message] of [
    ["short", "Should I stage it today?"],
    ["brief", "Should I stage it today? Checkout is waiting on this choice."],
    ["detailed", "Should I stage it today? Checkout is waiting on this choice. I tested both flows."],
  ]) {
    config(detail);
    startTurn(600);
    before = historyLength();
    hook(turn);
    const a = await nextAlert(before);
    assert.equal(a.status, "input");
    assert.equal(a.message, message);
    assert.equal(a.detail, detail);
  }
  for (const [enabled, voice] of [[false, "local-am_michael"], [true, "american-male"]]) {
    config("detailed", enabled, voice);
    before = historyLength();
    hook(permission);
    assert.equal((await nextAlert(before)).message, undefined);
    startTurn(600);
    before = historyLength();
    hook(turn);
    const a = await nextAlert(before);
    assert.equal(a.status, "completed");
    assert.equal(a.message, undefined);
  }
});

test("hook: malformed payloads stay quiet or use the stock line", async () => {
  config();
  const before = historyLength();
  for (const input of ["null", "{broken", "42", "[]", '{"hook_event_name":{}}']) {
    const r = hook({ input });
    assert.equal(r.status, 0);
    assert.equal(r.stdout + r.stderr, "");
  }
  assert.equal(historyLength(), before);
  const r = hook({ hook_event_name: "PermissionRequest", session_id: {}, cwd: [], tool_name: [], tool_input: null });
  assert.equal(r.status, 0);
  assert.equal((await nextAlert(before)).message, undefined);
});

test("hook: a finished turn still alerts when only another session has called notify_user", async () => {
  const log = (entry) => writeFileSync(join(DATA, "state.json"), JSON.stringify({ history: [{ t: new Date().toISOString(), status: "review", source: "claude", result: "played", ...entry }] }));
  const stop = { hook_event_name: "Stop", last_assistant_message: "All done." };
  const env = { CLAUDE_CODE_HOST_SESSION_ID: "", CLAUDE_CODE_SESSION_ID: "" };

  log({ session: "another-session", project: "kosh" });
  startTurn(600);
  hook(stop, env);
  assert.equal((await nextAlert(1)).source, "hook:Stop");

  log({ session: "test-session" });
  startTurn(600);
  hook(stop, env);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(historyLength(), 1, "its own alert isn't doubled");

  log({ project: "kosh" }); // an agent that doesn't say its session, in another project
  startTurn(600);
  hook(stop, env);
  assert.equal((await nextAlert(1)).source, "hook:Stop");
});
