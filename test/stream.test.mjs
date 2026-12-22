// A long local line plays as it's made. Where there's no one-process player (Linux, Windows,
// and here, where tests never play for real), the pieces already made are joined and played
// as one file, so the gaps between sentences are as few as the computer allows.
import { optedIn, DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

const { alert, normalize, saveConfig } = await import("../core.mjs");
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

const { composeStream, streamable, streamPlan, streamTiming } = await import("../speech.mjs");
const voice = "local-am_michael";
const lead = "Thread: Fix pricing page, in Kosh.";
const body = "The pricing page is ready for review, but the mobile layout still needs your approval.";
const options = { greet: "Hello from Kosh.", greetId: "start-test", msgId: "live", text: `${lead} ${body}` };

test("a cached opening permits an earlier pace sample without a playback split", () => {
  const cached = { greetHit: true, leadHit: true };
  const [greetUnit, leadUnit, bodyUnit] = streamPlan(options, cached);
  assert.equal(greetUnit.pause, 600);
  assert.deepEqual(leadUnit.parts, [lead]);
  assert.deepEqual(bodyUnit.parts, [
    "The pricing page is ready for review,",
    "but the mobile layout still needs your approval.",
  ]);
  assert.deepEqual(streamPlan(options)[2].parts, [body]);
  const short = { ...options, text: `${lead} This clause is sufficiently long to qualify, but too short.` };
  assert.equal(streamPlan(short, cached)[2].parts.length, 1);
  const explicit = "The checkout refunds workspace.";
  assert.equal(streamPlan({ ...options, lead: explicit, text: `${explicit} ${body}` })[1].text, explicit);
  const implicit = "This is the checkout refunds thread.";
  assert.equal(streamPlan({ ...options, text: `${implicit} ${body}` })[1].text, implicit);
});

test("per-piece deadlines release the opening and extend a late sentence boundary once", () => {
  const units = streamPlan({ ...options, text: `${options.text} The checkout button still needs another review.` }, { greetHit: true, leadHit: true });
  const queued = [];
  let now = 0;
  let timer;
  const timing = streamTiming(units, (value) => queued.push(value), {
    now: () => now,
    after: (seconds, fn) => {
      timer = { at: now + seconds, fn };
      return () => { timer = null; };
    },
  });
  timing.ready("hello", 0.5);
  timing.ready("place", 1.2);
  assert.deepEqual(queued, []);
  const [first, second] = units[2].parts;
  now = 1;
  timing.generated(2, first, 0.65);
  assert.deepEqual(queued, ["hello", 600, "place"]);
  assert.ok(timer.at < 3.3, "the pause is offered before the place audio runs out");
  now = timer.at;
  timer.fn();
  assert.deepEqual(queued, ["hello", 600, "place", 500]);
  now = 4;
  timing.generated(2, second, 3);
  assert.equal(queued.at(-1), 500, "clauses are never pushed separately");
  timing.ready("body", 2);
  assert.equal(timer, null, "the extension budget is exhausted");
  timing.generated(3, units[3].text, 0.5);
  timing.ready("end", 1);
  timing.finish();
  assert.deepEqual(queued, ["hello", 600, "place", 500, "body", "end"]);
});

test("different local alerts reuse the same lead and stream joined clauses as one WAV", { skip }, async (t) => {
  const c = normalize({ ...optedIn, custom_voices: [{ provider: "local", provider_id: "am_michael" }] });
  process.env.HEADS_UP_FAKE_TTS = "1";
  process.env.HEADS_UP_FAKE_TTS_LOAD_MS = "40";
  process.env.HEADS_UP_FAKE_TTS_JITTER = "0.1";
  process.env.HEADS_UP_FAKE_TTS_MS = "2";
  t.after(() => {
    for (const name of ["FAKE_TTS", "FAKE_TTS_LOAD_MS", "FAKE_TTS_JITTER", "FAKE_TTS_MS"]) delete process.env[`HEADS_UP_${name}`];
  });
  const seconds = (f) => pcmSeconds(pcmOf(readFileSync(f)));
  const dir = join(DATA, "segments", voice);
  const cold = [];
  assert.ok(streamable(voice, c, options));
  await composeStream(voice, c, options, (value) => cold.push(value));
  assert.equal(cold.length, 4);
  const leadFile = readdirSync(dir).find((f) => f.startsWith("lead-"));
  assert.ok(leadFile);
  const cachedLead = readFileSync(join(dir, leadFile));

  const warm = [];
  const updated = { ...options, lead, text: options.text.replace("approval", "attention") };
  await composeStream(voice, c, updated, (value) => warm.push(value));
  assert.equal(warm.length, 4, "greeting, fixed pause, place and joined body");
  assert.equal(seconds(warm[2]), seconds(cold[2]));
  assert.ok(seconds(warm[3]) > seconds(cold[3]) + 0.1, "the warm body contains both fake clauses");
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("lead-")), [leadFile]);
  assert.deepEqual(readFileSync(join(dir, leadFile)), cachedLead);

  const changedGreet = [];
  await composeStream(voice, c, { ...updated, greet: "Hello.", greetId: "short-greeting" }, (value) => changedGreet.push(value));
  assert.ok(seconds(changedGreet[0]) < seconds(changedGreet[2]), "a cached lead follows a newly made greeting");
  assert.equal(changedGreet[1], 600);
});
