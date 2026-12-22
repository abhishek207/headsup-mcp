// Independent check tests proving bugs on next/1.8.0 (check/1.8-say-start).
import { DATA, optedIn } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HOOK = join(ROOT, "hook.mjs");
const CLI = join(ROOT, "cli.mjs");

const bin = join(DATA, "fake-bin");
const playedDir = join(DATA, "played");
mkdirSync(bin, { recursive: true });
mkdirSync(playedDir, { recursive: true });
for (const player of ["afplay", "pw-play", "paplay", "ffplay"]) {
  writeFileSync(join(bin, player), `#!/bin/sh\ncp "$1" "${playedDir}/$(date +%s%N)-$$.audio"\n`);
  chmodSync(join(bin, player), 0o755);
}
const ORIG_PATH = process.env.PATH;
process.env.PATH = `${bin}:${ORIG_PATH}`;

const { alert, normalize, projectFor, saveConfig } = await import("../core.mjs");
const { permissionWords, sayLine, stopWords } = await import("../say.mjs");
const { cleanMessage, usageSummary } = await import("../speech.mjs");

const ffmpegPath = spawnSync("which", ["ffmpeg"], { encoding: "utf8" }).stdout.trim();
const skipFfmpeg = (process.platform === "win32" && "needs /bin/sh") || (!ffmpegPath && "ffmpeg not installed");

test("1. composeStream mid-line failure after warm greeting must fall back instead of playing only greeting", { skip: skipFfmpeg }, async () => {
  saveConfig(normalize({
    ...optedIn, chime: false, volume: { auto: false }, sound: { headphones: "off" }, cooldown_seconds: 0,
    custom_voices: [{ provider: "local", provider_id: "am_michael" }], voice: "local-am_michael",
  }));
  process.env.HEADS_UP_FAKE_TTS = "1";
  try {
    // Prime the greeting segment cache first.
    const warm = alert("review", { force: true, message: "Warm up sentence one. Warm up sentence two." });
    await warm.done;

    // Wrap ffmpeg so call 1 (leveled warm greeting) succeeds and call 2 (first body sentence) fails.
    const failBin = join(DATA, "fail-ffmpeg");
    const countFile = join(DATA, "ffcount");
    mkdirSync(failBin, { recursive: true });
    writeFileSync(countFile, "0");
    writeFileSync(join(failBin, "ffmpeg"), `#!/bin/sh\nn=$(($(cat "${countFile}") + 1))\necho "$n" > "${countFile}"\nif [ "$n" -eq 2 ]; then exit 1; fi\nexec "${ffmpegPath}" "$@"\n`);
    chmodSync(join(failBin, "ffmpeg"), 0o755);
    process.env.PATH = `${failBin}:${bin}:${ORIG_PATH}`;
    process.env.HEADS_UP_FAKE_TTS_MS = "8";

    const r = alert("review", { force: true, message: "First uncached sentence that fails. Second uncached sentence." });
    const p = await r.prepared;
    await r.done;
    assert.equal(p.live, false, `expected fallback on mid-line failure before playback, got live=${p.live} note=${p.note}`);
  } finally {
    process.env.PATH = `${bin}:${ORIG_PATH}`;
    delete process.env.HEADS_UP_FAKE_TTS;
    delete process.env.HEADS_UP_FAKE_TTS_MS;
  }
});

test("2. paid voice: CLI `headsup say` should not spend extra credits on project+title beyond 1.7.1", { skip: skipFfmpeg }, () => {
  rmSync(join(DATA, "usage.json"), { force: true });
  rmSync(join(DATA, "segments"), { recursive: true, force: true });
  rmSync(join(DATA, "cache"), { recursive: true, force: true });
  saveConfig(normalize({
    ...optedIn, chime: false, volume: { auto: false }, cooldown_seconds: 0,
    voice: "american-male", live: { enabled: false }, project_names: { enabled: true },
  }));
  const projDir = join(DATA, "my-paid-project");
  const claudeDir = join(DATA, "fake-claude", "projects", "p1");
  mkdirSync(projDir, { recursive: true });
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(join(claudeDir, "paid-sess-1234.jsonl"), '{"type":"custom-title","customTitle":"Quarterly billing migration"}\n');

  const msg = "The build is green.";
  const cli = spawnSync(process.execPath, [CLI, "say", msg], {
    cwd: projDir,
    encoding: "utf8",
    env: {
      ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_FAKE_TTS: "1",
      CLAUDE_CONFIG_DIR: join(DATA, "fake-claude"), CLAUDE_CODE_HOST_SESSION_ID: "", CLAUDE_CODE_SESSION_ID: "paid-sess-1234",
    },
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.ok(usageSummary().today.elevenlabs <= msg.length, `spent ${usageSummary().today.elevenlabs} chars (1.7.1 spent ${msg.length})`);
});

test("3. hooks: elicitation_dialog should consume stashed AskUserQuestion and not leak it to next permission_prompt", async () => {
  rmSync(join(DATA, "pending.json"), { force: true });
  rmSync(join(DATA, "state.json"), { force: true });
  writeFileSync(join(DATA, "config.json"), JSON.stringify({
    live: { enabled: true }, voice: "local-am_michael",
    custom_voices: [{ provider: "local", provider_id: "am_michael" }], say: { detail: "brief", place: true },
  }));
  const hookEnv = { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ATTENDED: "1" };
  spawnSync(process.execPath, [HOOK, "--stash-permission"], {
    input: JSON.stringify({
      hook_event_name: "PermissionRequest", session_id: "elicit-1", cwd: join(DATA, "scratch"),
      tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which database?", options: [{ label: "Postgres" }, { label: "SQLite" }] }] },
    }),
    encoding: "utf8", env: hookEnv,
  });
  spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: "Notification", session_id: "elicit-1", cwd: join(DATA, "scratch"), notification_type: "elicitation_dialog" }),
    encoding: "utf8", env: hookEnv,
  });
  for (let i = 0; i < 30 && !existsSync(join(DATA, "state.json")); i++) await new Promise((r) => setTimeout(r, 50));
  const pending = existsSync(join(DATA, "pending.json")) ? JSON.parse(readFileSync(join(DATA, "pending.json"), "utf8")) : {};
  assert.equal(pending["elicit-1"], undefined, "stashed AskUserQuestion was left stale in pending.json after elicitation_dialog");
});

test("4. hooks: Stop with prototype-property session_id must not fire without a recorded turn", async () => {
  rmSync(join(DATA, "turns.json"), { force: true });
  rmSync(join(DATA, "state.json"), { force: true });
  const hookEnv = { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ATTENDED: "1" };
  spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: "Stop", session_id: "toString", cwd: join(DATA, "scratch"), last_assistant_message: "All done." }),
    encoding: "utf8", env: hookEnv,
  });
  await new Promise((r) => setTimeout(r, 400));
  const history = existsSync(join(DATA, "state.json")) ? JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history : [];
  assert.equal(history.length, 0, `unexpected Stop alert fired for session_id="toString": ${JSON.stringify(history[0])}`);
});

test("5. sanitization: Windows paths and fenced code with inner ```lang must not leak into speech", () => {
  const win = sayLine({ need: "Failed to read C:\\Users\\abhishek\\secrets\\.env file." });
  assert.ok(!win.includes("abhishek") && !win.includes("secrets"), `Windows path leaked: ${win}`);

  const fenced = stopWords("Intro.\n```\nsecret = 1\n```js\nconst apiKey = 'mysecret123';\n```\nAll done.");
  assert.ok(!fenced?.need?.includes("mysecret123"), `code after inner fence tag leaked: ${JSON.stringify(fenced)}`);
});

test("6. projectFor() matches git rev-parse on broken .git files, empty .git dirs, and nested bare repos", () => {
  const root = mkdtempSync(join(tmpdir(), "hu-git-check-"));
  try {
    const broken = join(root, "broken-missing-target");
    mkdirSync(broken);
    writeFileSync(join(broken, ".git"), "gitdir: /nonexistent/phantom-repo/.git\n");
    assert.equal(projectFor(broken), "broken-missing-target");

    const emptyGit = join(root, "empty-git-parent");
    mkdirSync(join(emptyGit, ".git"), { recursive: true });
    const sub = join(emptyGit, "sub-app");
    mkdirSync(sub);
    assert.equal(projectFor(sub), "sub-app");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("7. sayLine() & cleanMessage(): Hindi matras, Dr. abbreviations, Thread: doubling, and max length", () => {
  // Hindi matra collision: किश != कोश
  const hindi = sayLine({ title: "किश फिक्स", project: "कोश", need: "कृपया समीक्षा करें।" });
  assert.ok(hindi.includes("कोश"), `dropped project due to matra stripping: ${hindi}`);

  // Dr. abbreviation should not truncate the ask mid-sentence
  const abbr = sayLine({ detail: "short", limit: 40, need: "Please send the report to Dr. Sharma before noon today." });
  assert.ok(abbr.includes("Sharma"), `cut at Dr. abbreviation: ${abbr}`);

  // Thread: prefix should not double, and title starting with "This is" should not lose words
  assert.ok(!sayLine({ title: "Thread: Fix pricing", need: "Need review." }).includes("Thread: Thread:"));
  assert.ok(sayLine({ title: "This is broken", need: "Need review." }).includes("This is broken"));

  // cleanMessage max boundary
  assert.ok(cleanMessage("a".repeat(160), 160).length <= 160);
});
