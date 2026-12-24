import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "node:test";
import { closeRequest, listWaiting, openRequest, reminderMark } from "../requests.mjs";
import { remindDue } from "../remind.mjs";
import { loadConfig, normalize } from "../config.mjs";

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const root = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const cardFile = join(DATA, "fake-cards");
const keyFile = join(DATA, "mock-keychain");
writeFileSync(join(DATA, "popup-test"), "");
const env = (reply = {}) => ({
  ...process.env, HEADS_UP_DISABLED: "1", HEADS_UP_NO_KEYCHAIN: "0", CLAUDE_CONFIG_DIR: DATA,
  USER: "popup-test-user",
  CLAUDE_CODE_HOST_SESSION_ID: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_CODE_ENTRYPOINT: reply.t3 ? "t3-code" : "cli", CLAUDE_CODE_SESSION_ATTENDED: "1",
  SSH_CONNECTION: reply.ssh ? "test" : "", SSH_TTY: "", SSH_CLIENT: "",
  HEADS_UP_TEST_TRAY: fixture("popup-fake.cjs"), HEADS_UP_TEST_REPLY: JSON.stringify(reply),
});
const argv = (file, ...args) => ["--require", fixture("popup-preload.cjs"), root(file), ...args];
const config = (popup = true, answer = true) => writeFileSync(join(DATA, "config.json"), JSON.stringify({
  popup: { enabled: popup, seconds: 5 }, answer: { popup: answer }, remind: { enabled: false }, calls: { focus: false },
}));
const permission = { hook_event_name: "PermissionRequest", session_id: "sample", tool_name: "Bash", tool_input: { command: "printf sample", description: "Print an example" } };
const question = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [
  { question: "Which color?", options: [{ label: "Blue" }, { label: "Green" }] },
] } };
const timestamp = () => new Date().toISOString();
const entry = (id, name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } }) + "\n";
const response = (type, fields) => JSON.stringify({ type: "response_item", payload: { type, ...fields } }) + "\n";
const patch = "*** Begin Patch\n*** Add File: sample.txt\n+example\n*** End Patch";
function transcriptEntry(app, id, input) {
  if (app !== "codex") return entry(id, input.tool_name, input.tool_input);
  if (input.tool_name === "apply_patch") return response("custom_tool_call", { call_id: id, name: "apply_patch", input: input.tool_input.command });
  const shell = input.tool_name === "Bash";
  return response("function_call", { call_id: id, name: shell ? "exec_command" : input.tool_name,
    arguments: JSON.stringify(shell ? { cmd: input.tool_input.command, workdir: DATA } : input.tool_input) });
}
const hook = (event, reply, app = "claude-code") => {
  const input = { ...permission, transcript_path: join(DATA, "transcript.jsonl"), ...event };
  if (input.transcript_path) writeFileSync(input.transcript_path, transcriptEntry(app, "call", input));
  const p = spawnSync(process.execPath, argv("popup-hook.cjs", app), {
    env: env(reply), encoding: "utf8", input: JSON.stringify(input), timeout: 9000,
  });
  assert.equal(p.status, 0, p.stderr || p.error?.message);
  return p.stdout ? JSON.parse(p.stdout) : null;
};
// The fake card also notes when its input closes. A killed card can do that late, during the next test.
const cards = () => rows().filter((c) => !c.eof);
function rows() {
  try { return readFileSync(cardFile, "utf8").trim().split("\n").map(JSON.parse); } catch { return []; }
}
async function until(predicate) {
  for (let i = 0; i < 160; i++) {
    if (predicate()) return;
    await sleep(30);
  }
  assert.fail("Timed out waiting for the fixture");
}
afterEach(() => {
  for (const f of [cardFile, keyFile]) rmSync(f, { force: true });
  for (const r of listWaiting()) closeRequest(r.id);
});

test("permissions accept once, decline, or return the user's change for both apps", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  for (const app of ["claude-code", "codex"]) {
    const ask = (decision, text) => hook({}, { decision, text }, app).hookSpecificOutput.decision;
    assert.deepEqual(ask("accept"), { behavior: "allow" });
    assert.deepEqual(ask("decline"), { behavior: "deny", message: "The user declined this." });
    assert.deepEqual(ask("change", "Please use the other file."), { behavior: "deny", message: "The user answered: Please use the other file." });
  }
  assert.match(cards()[0].detail, /printf sample/);
  assert.equal(cards()[0].accept, true);
});

test("Codex accepts real hook inputs for commands and patches, even without transcript evidence", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  for (const data of [{}, { tool_name: "apply_patch", tool_input: { command: patch } }, { transcript_path: null }]) {
    assert.deepEqual(hook({ turn_id: "turn", cwd: DATA, ...data }, { decision: "accept" }, "codex")
      .hookSpecificOutput.decision, { behavior: "allow" });
  }
});

for (const [tool, input, question, start] of [
  ["Bash", { command: "printf sample", timeout: 1000 }, "Run this command?", "printf sample"],
  ["Edit", { file_path: "/tmp/example", old_string: "old", new_string: "new", replace_all: true }, "Edit this file?", "/tmp/example"],
  ["Write", { file_path: "/tmp/example", content: "sample\n", extra: ["one"] }, "Write this file?", "/tmp/example"],
  ["WebFetch", { url: "https://example.test/", prompt: "Read it" }, "Open this page?", "https://example.test/"],
  ["OtherTool", { input: "example" }, "Allow OtherTool?", "Agent's input:"],
]) test(`shows the full ${tool} input with a readable headline`, () => {
  config();
  const request = { tool_name: tool, tool_input: input };
  hook(request, { decision: "dismiss" });
  const card = cards().at(-1);
  assert.equal(card.ask, question);
  assert.ok(card.detail.startsWith(start));
  for (const [key, value] of Object.entries(input).slice(1)) {
    assert.ok(card.detail.includes(key));
    assert.ok(card.detail.includes(typeof value === "string" ? value : String(Array.isArray(value) ? value[0] : value)));
  }
});

test("shows line breaks, tabs, bidi controls and invisible Unicode without changing the command", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const command = "printf hello\n\tprintf a\u202eb\u200b\u00a0\u034f⟦";
  assert.deepEqual(hook({ tool_input: { command } }, { decision: "accept" }).hookSpecificOutput.decision, { behavior: "allow" });
  assert.ok(cards().at(-1).detail.startsWith("  printf hello\n  ⟦U+0009⟧printf a⟦U+202E⟧b⟦U+200B⟧⟦U+00A0⟧⟦U+034F⟧⟦U+27E6⟧"));
});

test("question choices and replies use the agent's own response shape", () => {
  config();
  const choice = { decision: "choose", choices: ["Blue"] };
  const claude = hook(question, choice).hookSpecificOutput;
  assert.equal(claude.permissionDecision, "allow");
  assert.deepEqual(claude.updatedInput.answers, { "Which color?": "Blue" });
  assert.deepEqual(hook({ ...question, tool_name: "request_user_input.invoke" }, choice, "codex").hookSpecificOutput,
    { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user answered: Blue" });
  assert.equal(hook({ ...question, tool_name: "request_user_input.invoke" }, { ...choice, t3: true }, "codex").hookSpecificOutput.permissionDecision, "deny");
  assert.equal(cards().at(-1).app, "t3");
  const pair = { questions: [question.tool_input.questions[0], { question: "Second color?" }] };
  assert.equal(hook({ ...question, tool_input: pair }, { decision: "change", text: "a".repeat(4_000) }), null);
  assert.equal(hook(question, { decision: "change", text: "Teal" }).hookSpecificOutput.updatedInput.answers["Which color?"], "Teal");
  assert.equal(hook(question, { decision: "choose", choices: ["Purple"] }), null);
  const split = { question: "First\u2028second?", options: [{ label: "Blue\u2029shade" }] };
  hook({ ...question, tool_input: { questions: [split] } }, { decision: "dismiss" });
  assert.doesNotMatch(JSON.stringify(cards().at(-1)), /[\u2028\u2029]/u);
  const q = { ...question.tool_input.questions[0], multiSelect: true };
  assert.deepEqual(hook({ ...question, tool_input: { questions: [q] } }, { decision: "choose", choices: ["Green", "Blue"] })
    .hookSpecificOutput.updatedInput.answers, { "Which color?": "Green, Blue" });
});

test("plans need their complete text, Codex plans never show, and Stop continues once", async () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const planFilePath = join(DATA, "plan.md");
  writeFileSync(planFilePath, "Check the sample.");
  const plan = { hook_event_name: "PermissionRequest", tool_name: "ExitPlanMode", tool_input: { plan: "Check the sample.", planFilePath } };
  assert.deepEqual(hook(plan, { decision: "accept" }).hookSpecificOutput.decision,
    { behavior: "allow", updatedInput: plan.tool_input });
  assert.deepEqual(hook(plan, { decision: "decline" }).hookSpecificOutput.decision, { behavior: "deny", message: "The user declined this." });
  assert.equal(cards().at(-1).ask, "Approve this plan?");
  assert.ok(cards().at(-1).detail.startsWith(plan.tool_input.plan));
  assert.equal(cards().at(-1).decline, true);
  assert.equal(hook({ ...plan, tool_input: { ...plan.tool_input, planFilePath: DATA } }, { decision: "accept" }), null);
  const fifo = join(DATA, "plan.fifo");
  if (process.platform !== "win32" && spawnSync("mkfifo", [fifo]).status === 0)
    assert.equal(hook({ ...plan, tool_input: { ...plan.tool_input, planFilePath: fifo } }, { decision: "accept" }), null);
  writeFileSync(planFilePath, "Revised sample.");
  assert.equal(hook(plan, { decision: "accept" }), null);
  writeFileSync(planFilePath, "Check the sample.");
  const open = cards().length;
  const late = startHook("plan", { decision: "accept", delay: 500 }, plan);
  await until(() => cards().length > open);
  writeFileSync(planFilePath, "Modified while waiting.");
  assert.equal(await late.closed, "");
  assert.equal(hook({ ...plan, tool_input: {} }, { decision: "accept" }), null);
  const before = cards().length;
  assert.equal(hook({ ...plan, hook_event_name: "PermissionRequest" }, { decision: "accept" }, "codex"), null);
  assert.equal(cards().length, before);
  const stop = { hook_event_name: "Stop", last_assistant_message: "Should I stage the change?" };
  assert.deepEqual(hook(stop, { decision: "change", text: "Yes, stage it." }),
    { decision: "block", reason: "The user answered: Yes, stage it." });
  assert.equal(hook({ ...stop, stop_hook_active: true }, { decision: "change", text: "Once is enough." }), null);
  assert.equal(cards().filter((c) => c.kind === "text").length, 1);
  hook({ ...stop, last_assistant_message: "Should I run `printf sample`?" }, { decision: "dismiss" });
  assert.match(cards().at(-1).detail, /printf sample/);
  assert.deepEqual(hook(stop, { decision: "decline" }), { decision: "block", reason: "The user declined this." });
});

test("unconfirmed, oversized, malformed, second line, wrong id and crash cannot approve", () => {
  config();
  assert.equal(hook({}, { decision: "accept" }), null);
  assert.equal(cards()[0].accept, false);
  writeFileSync(keyFile, "approved-v1");
  assert.equal(hook({ tool_input: { command: "x".repeat(17_000) } }, { decision: "accept" }), null);
  assert.equal(cards().at(-1).accept, false);
  assert.equal(cards().at(-1).detailComplete, false);
  assert.equal(hook({ tool_input: null }, { decision: "accept" }), null);
  assert.equal(cards().at(-1).ask, "Allow Bash?");
  for (const reply of [
    { decision: "accept", text: "unexpected" }, { decision: "accept", mode: "bytes" },
    { decision: "change", text: "\u0000\u200b" }, { decision: "change", text: "invalid\ud800" },
    { decision: "dismiss" }, { decision: "timeout" }, { decision: "unknown" }, { id: "another-card", decision: "accept" },
    ...["bad", "blank", "double", "crash"].map((mode) => ({ mode, decision: "accept" })),
  ]) assert.equal(hook({}, reply), null);
  const blocked = loadConfig();
  blocked.muted_until = new Date(Date.now() + 60000).toISOString();
  writeFileSync(join(DATA, "config.json"), JSON.stringify(blocked));
  const n = cards().length;
  assert.equal(hook({}, { decision: "accept" }), null);
  assert.equal(cards().length, n);
  config();
  assert.equal(hook({}, { decision: "accept", ssh: true }), null);
  const marker = join(DATA, "mock-locked");
  writeFileSync(marker, "");
  try { assert.equal(hook({}, { decision: "accept" }), null); }
  finally { rmSync(marker); }
  assert.equal(cards().length, n);
});

function startHook(id, reply, fields = {}, app = "claude-code") {
  const transcript_path = join(DATA, "parallel.jsonl");
  const input = { ...permission, tool_input: { command: `printf ${id}` }, tool_use_id: id, ...fields, session_id: "parallel", transcript_path };
  appendFileSync(transcript_path, transcriptEntry(app, id, input));
  const child = spawn(process.execPath, argv("popup-hook.cjs", app), {
    env: env(reply), stdio: ["pipe", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  const closed = new Promise((ok) => child.on("close", () => ok(out)));
  child.stdin.end(JSON.stringify(input));
  return { child, closed };
}

test("parallel cards receive separate slots, then close when answered elsewhere or their parent dies", async () => {
  config();
  const a = startHook("a", { mode: "hang" });
  const b = startHook("b", { mode: "hang" });
  try {
    await until(() => cards().length === 2);
    assert.deepEqual(new Set(cards().map((c) => c.slot)), new Set([0, 1]));
    appendFileSync(join(DATA, "parallel.jsonl"), JSON.stringify({ type: "progress", detail: "x".repeat(70_000) }) + "\n");
    appendFileSync(join(DATA, "parallel.jsonl"), JSON.stringify({ type: "user", timestamp: timestamp(),
      message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }) + "\n");
    assert.equal(await a.closed, "");
    b.child.kill("SIGTERM");
    assert.equal(await b.closed, "");
    if (process.platform !== "win32") assert.equal(existsSync(join(DATA, "popup-slot-1")), false);
  } finally { a.child.kill(); b.child.kill(); }
});

test("Codex cancellation uses its output event or appended abort, and stops on a broken output pipe", async () => {
  config();
  const a = startHook("a", { mode: "hang" }, {}, "codex");
  const b = startHook("b", { mode: "hang" }, { tool_use_id: undefined, tool_name: "apply_patch", tool_input: { command: patch } }, "codex");
  await until(() => cards().length === 2);
  appendFileSync(join(DATA, "parallel.jsonl"), JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted" } }) + "\n");
  assert.equal(await b.closed, "");
  assert.equal(a.child.exitCode, null);
  appendFileSync(join(DATA, "parallel.jsonl"), response("function_call_output", { call_id: "a", output: "done" }));
  assert.equal(await a.closed, "");
  if (process.platform !== "win32") {
    const c = startHook("c", { mode: "hang" }, {}, "codex");
    await until(() => cards().length === 3);
    c.child.stdout.destroy();
    assert.equal(await Promise.race([c.closed, sleep(1500, "still open")]), "");
  }
});

test("quiet time closes an open card without an answer", { skip: process.platform === "win32" }, async () => {
  config();
  const waiting = startHook("quiet", { mode: "hang" });
  await until(() => cards().length === 1);
  const { stopPlaying, resumePlayback } = await import("../core.mjs");
  try {
    stopPlaying({ quiet: true, minutes: 1 });
    assert.equal(await waiting.closed, "");
  } finally { resumePlayback(); waiting.child.kill(); }
});

test("timeout rejects even a valid-looking first line while the helper stays open", async () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const start = Date.now();
  const p = startHook("timeout", { mode: "after-line", decision: "accept" });
  assert.equal(await p.closed, "");
  assert.ok(Date.now() - start >= 4900);
});

test("an answer given while the last checks run beats the card", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const transcript_path = join(DATA, "late.jsonl"), late = join(DATA, "late.cjs");
  writeFileSync(transcript_path, "");
  const answered = JSON.stringify({ type: "user", message: { content: "Do not run that." } }) + "\n";
  // The second key store read happens after the card has closed.
  writeFileSync(late, `const cp = require("node:child_process"), real = cp.spawnSync; let reads = 0;
cp.spawnSync = (command, args, options) => {
  if (args?.[0] === "find-generic-password" && ++reads === 2) require("node:fs").appendFileSync(${JSON.stringify(transcript_path)}, ${JSON.stringify(answered)});
  return real(command, args, options);
};
require("node:module").syncBuiltinESMExports();`);
  const [preload, ...rest] = argv("popup-hook.cjs", "claude-code").slice(1);
  const p = spawnSync(process.execPath, ["--require", preload, "--require", late, ...rest], {
    env: env({ decision: "accept" }), encoding: "utf8", input: JSON.stringify({ ...permission, transcript_path }), timeout: 9000,
  });
  assert.equal(cards().length, 1);
  assert.equal(readFileSync(transcript_path, "utf8"), answered);
  assert.equal(p.stdout, "");
});

// Finding 1: however the hook ends, the pipe to the helper ends with it, and the helper closes on that.
test("the card's input closes as soon as the hook is killed", async () => {
  config();
  const p = startHook("killed", { mode: "hang" });
  await until(() => cards().length === 1);
  p.child.kill("SIGKILL");
  await until(() => rows().some((c) => c.eof));
});

// Finding 5.
test("only the agents' own tools, by exact name, get a friendly headline or the plan path", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const planFilePath = join(DATA, "own-plan.md");
  writeFileSync(planFilePath, "Plan.");
  for (const [tool, tool_input] of [["mcp__playwright__browser_navigate", { url: "https://example.test/" }],
    ["OpenURL", { url: "https://example.test/" }], ["bash", { command: "true" }], ["mcp__other__Bash", { command: "true" }],
    ["ExitPlanMode.evil", { plan: "Plan.", planFilePath }]]) {
    assert.deepEqual(hook({ tool_name: tool, tool_input }, { decision: "accept" }).hookSpecificOutput.decision, { behavior: "allow" });
    assert.equal(cards().at(-1).ask, `Allow ${tool}?`);
    assert.equal(cards().at(-1).kind, "permission");
  }
});

// Finding 8.
test("a choice nobody can see means no card", () => {
  config();
  for (const label of ["", "\t", "\u3164", "\u034f\u00a0\u202e", "\u2800", "\ufffc"]) {
    const questions = [question.tool_input.questions[0], { question: "Again?", options: [{ label: "Yes" }, { label }] }];
    assert.equal(hook({ ...question, tool_input: { questions } }, { decision: "choose", choices: ["Blue"] }), null);
  }
  assert.deepEqual(cards(), []);
});

test("the folder line shows what is there, and a changed or cut folder gets no Accept", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const ask = (cwd) => [hook({ cwd }, { decision: "accept" }), cards().at(-1)];
  const [reply, card] = ask(`/${"a".repeat(255)}`);
  assert.ok(reply && card.accept);
  for (const [cwd, shown] of [["/tmp/a\u2800b", "/tmp/a⟦U+2800⟧b"], ["/tmp/a\nb", "/tmp/a⟦U+000A⟧b"], ["/tmp/x ", "/tmp/x⟦U+0020⟧"],
    [`/${"a".repeat(256)}`, `/${"a".repeat(255)}…`]]) {
    const [out, refused] = ask(cwd);
    assert.deepEqual([out, refused.accept, refused.cwd], [null, false, shown]);
  }
});

test("a plan with a broken character pair never gets Accept", () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const planFilePath = join(DATA, "broken-plan.md");
  writeFileSync(planFilePath, "Step \ufffd");
  assert.equal(hook({ tool_name: "ExitPlanMode", tool_input: { plan: "Step \ud800", planFilePath } }, { decision: "accept" }), null);
  assert.equal(cards().at(-1).accept, false);
});

test("popup off retains empty hook output and never starts the test helper", () => {
  config(false);
  for (const event of [permission, question, { hook_event_name: "Stop", last_assistant_message: "Proceed?" }]) {
    assert.equal(hook(event, { decision: "accept" }), null);
  }
  assert.deepEqual(cards(), []);
});

test("settings only store consent after a native confirmation and can switch it off", async () => {
  config(true, false);
  const socket = createServer();
  await new Promise((ok) => socket.listen(0, "127.0.0.1", ok));
  const { port } = socket.address();
  await new Promise((ok) => socket.close(ok));
  const service = spawn(process.execPath, argv("settings.mjs"), {
    env: { ...env({ decision: "accept" }), HEADS_UP_PORT: String(port) }, stdio: "ignore",
  });
  const stopped = new Promise((ok) => service.on("close", ok));
  const api = (path, body) => fetch(`http://127.0.0.1:${port}/api/${path}`, body ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  try {
    for (let k = 0; k < 100; k++) {
      try { if ((await api("ping")).ok) break; } catch {}
      await sleep(30);
    }
    assert.equal((await api("config", { ...loadConfig(), answer: { popup: true } })).status, 400);
    assert.equal((await (await api("state")).json()).config.answer.popup, false);
    assert.equal(existsSync(keyFile), false);
    assert.equal(cards().length, 0);
    config(true, true);
    const changed = await (await api("state")).json();
    assert.equal(changed.popup.approval, false);
    assert.equal(changed.popup.warning, "Something changed your approval settings");
    const confirm = await api("popup-approval", { enabled: true });
    assert.equal(confirm.status, 200);
    assert.equal((await confirm.json()).popup.approval, true);
    assert.equal(cards().length, 1);
    const tray = await (await api("tray", { enabled: true, start_at_login: true })).json();
    assert.equal(tray.popup.running, true);
    assert.equal(tray.config.tray.start_at_login, true);
    const off = await (await api("tray", { enabled: false, start_at_login: false })).json();
    assert.equal(off.popup.running, false);
    for (const [value, running] of [["true", true], ["false", false]]) {
      const edit = spawnSync(process.execPath, argv("cli.mjs", "config", "set", "tray.enabled", value), { env: env(), encoding: "utf8" });
      assert.equal(edit.status, 0, edit.stderr);
      assert.equal((await (await api("state")).json()).popup.running, running);
    }
    // Finding 6: the plain settings route starts and stops the icon too.
    const job = join(DATA, "mock-launchd");
    for (const enabled of [true, false]) {
      const state = await (await api("config", { tray: { enabled } })).json();
      assert.deepEqual([state.popup.running, state.config.tray.enabled, existsSync(job)], [enabled, enabled, enabled]);
      // Finding 9: with no `headsup` shim the icon gets the real command, not a guessed path.
      if (enabled) assert.ok(readFileSync(job, "utf8").includes(`<string>${root("cli.mjs")}</string>`));
    }
    // launchd needs a moment to start the icon, and the answer waits for it.
    writeFileSync(join(DATA, "mock-starting"), "");
    const on = spawnSync(process.execPath, argv("cli.mjs", "tray", "on"), { env: env(), encoding: "utf8" });
    assert.equal(on.stdout, "Menu bar icon is on.\n");
    // Finding 7: launchd says the job is already gone while it is being stopped.
    await api("config", { tray: { enabled: true } });
    writeFileSync(join(DATA, "mock-already-gone"), "");
    const gone = spawnSync(process.execPath, argv("cli.mjs", "tray", "off"), { env: env(), encoding: "utf8" });
    rmSync(join(DATA, "mock-already-gone"));
    assert.equal(gone.status, 0, gone.stderr);
    assert.equal(loadConfig().tray.enabled, false);
    const revoked = await (await api("popup-approval", { enabled: false })).json();
    assert.equal(revoked.popup.approval, false);
    assert.equal(existsSync(keyFile), false);
    assert.equal(cards().length, 1);
  } finally { service.kill(); await stopped; }
});

test("the old reminder setting migrates, and a request is attempted only once", async () => {
  config(false, false);
  writeFileSync(join(DATA, "config.json"), JSON.stringify({ hooks: { idle_reminder: false } }));
  assert.equal(loadConfig().remind.enabled, false);
  writeFileSync(join(DATA, "config.json"), JSON.stringify({ hooks: { idle_reminder: true }, remind: { enabled: false } }));
  assert.equal(loadConfig().remind.enabled, false);
  writeFileSync(join(DATA, "config.json"), "{}");
  const c = loadConfig();
  assert.equal(c.remind.enabled, false);
  assert.equal(normalize().remind.enabled, true);
  c.remind.enabled = true;
  const row = openRequest({ app: "codex", session: "remind", kind: "permission", need: "May I run the checks?" });
  writeFileSync(join(DATA, "requests", `${row.id}.json`), JSON.stringify({ ...row, t: new Date(Date.now() - 6 * 60_000).toISOString() }));
  assert.equal(reminderMark(row.id, "due", "approval"), true);
  const alerts = [];
  const play = (status, opts) => { alerts.push([status, opts]); return {}; };
  await remindDue(c, play);
  await remindDue(c, play);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0][0], "approval");
  assert.equal(listWaiting()[0].id, row.id);
  assert.equal(existsSync(join(DATA, "requests", `${row.id}.json.reminded`)), true);
});
