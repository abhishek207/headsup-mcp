// A long local line plays as it's made. Where there's no one-process player (Linux, Windows,
// and here, where tests never play for real), the pieces already made are joined and played
// as one file, so the gaps between sentences are as few as the computer allows.
import { optedIn, DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const bin = join(DATA, "fake-bin");
const played = join(DATA, "played");
mkdirSync(bin, { recursive: true });
mkdirSync(played, { recursive: true });
// Keeps a copy of each file it's asked to play, and takes a moment as a real player would.
for (const player of ["afplay", "pw-play"]) {
  writeFileSync(join(bin, player), `#!/bin/sh\ncp "$1" "${played}/$(date +%s%N)-$$.wav"\nexec sleep 0.3\n`);
  chmodSync(join(bin, player), 0o755);
}
process.env.PATH = `${bin}:${process.env.PATH}`;
const skip = (process.platform === "win32" && "needs /bin/sh stand-ins") || (spawnSync("ffmpeg", ["-version"]).status !== 0 && "ffmpeg not installed");

const { alert, loadHistory, normalize, saveConfig } = await import("../core.mjs");
const { pcmOf, pcmSeconds } = await import("../tts.mjs");

test("a streamed line plays the pieces that are ready as one file", { skip }, async () => {
  process.env.HEADS_UP_FAKE_TTS = "1";
  process.env.HEADS_UP_FAKE_TTS_MS = "3";
  try {
    saveConfig(normalize({ ...optedIn, chime: false, volume: { auto: false }, custom_voices: [{ provider: "local", provider_id: "am_michael" }], voice: "local-am_michael" }));
    const msg = "The first sentence of this line is long enough to stand alone. The second one follows it right away. A third one comes next, and then a fourth. The last sentence ends the line, and nothing should pause between them.";
    const r = alert("input", { force: true, source: "test", message: msg });
    assert.equal(r.played, true);
    assert.equal((await r.prepared).live, true);
    await r.done;
    const files = readdirSync(played).sort();
    assert.ok(files.length >= 1 && files.length < 5, `${files.length} player starts for 5 sentences, a greeting and a pause`);
    const seconds = files.reduce((n, f) => n + pcmSeconds(pcmOf(readFileSync(join(played, f)))), 0);
    assert.ok(seconds > 5, `all of it played (${seconds.toFixed(1)} s)`);
  } finally {
    delete process.env.HEADS_UP_FAKE_TTS;
    delete process.env.HEADS_UP_FAKE_TTS_MS;
  }
});

test("the forced preview records the overridden level and actual line, and CLI say names the place", { skip }, async () => {
  saveConfig({
    ...optedIn, project_names: { enabled: false }, chime: false, volume: { auto: false },
    custom_voices: [{ provider: "local", provider_id: "am_michael" }], voice: "local-am_michael", say: { detail: "short" },
  });
  process.env.HEADS_UP_FAKE_TTS = "1";
  try {
    const r = alert("review", { force: true, detail: "detailed", need: "I need your review.", why: "Checkout is waiting.", more: "Both flows passed." });
    const p = await r.prepared;
    await r.done;
    assert.equal(p.live, true);
    assert.equal(p.line, "Hello. I need your review. Checkout is waiting. Both flows passed.");
    assert.equal(loadHistory()[0].message, p.line);
    assert.equal(loadHistory()[0].detail, "detailed");

    const cwd = join(DATA, "kosh");
    const dir = join(DATA, "fake-claude", "projects", "fixture");
    mkdirSync(cwd);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "test-session.jsonl"), '{"type":"custom-title","customTitle":"Fix pricing page"}\n');
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "say", "The build is green."], {
      cwd, encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: join(DATA, "fake-claude"), CLAUDE_CODE_HOST_SESSION_ID: "", CLAUDE_CODE_SESSION_ID: "test-session" },
    });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(cli.stdout.trim(), 'Playing "Hello. Thread: Fix pricing page, in Kosh. The build is green."');
  } finally {
    delete process.env.HEADS_UP_FAKE_TTS;
  }
});
