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
const hook = (event, reply, app = "claude-code") => {
  const input = { ...permission, ...event, transcript_path: join(DATA, "transcript.jsonl") };
  writeFileSync(input.transcript_path, entry("call", input.tool_name, input.tool_input));
  const p = spawnSync(process.execPath, argv("popup-hook.mjs", app), {
    env: env(reply), encoding: "utf8", input: JSON.stringify(input), timeout: 9000,
  });
  assert.equal(p.status, 0, p.stderr || p.error?.message);
  return p.stdout ? JSON.parse(p.stdout) : null;
};
function cards() {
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
  assert.equal(hook(plan, { decision: "accept" }).hookSpecificOutput.decision.behavior, "allow");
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
  assert.equal(hook({ tool_input: { command: "x".repeat(20_001) } }, { decision: "accept" }), null);
  assert.equal(cards().at(-1).accept, false);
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

function startHook(id, reply, fields = {}) {
  const transcript_path = join(DATA, "parallel.jsonl");
  const input = { ...permission, tool_input: { command: `printf ${id}` }, ...fields, session_id: "parallel", transcript_path };
  appendFileSync(transcript_path, entry(id, input.tool_name, input.tool_input));
  const child = spawn(process.execPath, argv("popup-hook.mjs", "claude-code"), {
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
    assert.equal(existsSync(join(DATA, "popup-slot-1")), false);
  } finally { a.child.kill(); b.child.kill(); }
});

test("timeout rejects even a valid-looking first line while the helper stays open", async () => {
  config();
  writeFileSync(keyFile, "approved-v1");
  const start = Date.now();
  const p = startHook("timeout", { mode: "after-line", decision: "accept" });
  assert.equal(await p.closed, "");
  assert.ok(Date.now() - start >= 4900);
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
    const stored = await (await api("config", { ...loadConfig(), answer: { popup: true } })).json();
    assert.equal(stored.config.answer.popup, false);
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
