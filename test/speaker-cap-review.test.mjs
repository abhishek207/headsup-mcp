import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";

const bin = join(DATA, "fixture-bin");
const stateFile = join(DATA, "audio.json");
mkdirSync(bin);
process.env.PATH = bin + delimiter + process.env.PATH;

const read = () => JSON.parse(readFileSync(stateFile, "utf8"));
const reset = (state) => writeFileSync(stateFile, JSON.stringify({
  active: "speakers", speakers: [90, 90], headphones: [20, 20], muted: false, played: [],
  ...state,
}));

// Simulate the default sink and record the per-channel volumes the player encounters.
const fixture = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const file = ${JSON.stringify(stateFile)};
const s = JSON.parse(fs.readFileSync(file, "utf8"));
const [cmd, sink, value] = process.argv.slice(2);
const save = () => fs.writeFileSync(file, JSON.stringify(s));
if (path.basename(process.argv[1]) === "pw-play") {
  s.played.push({ sink: s.active, levels: s[s.active], muted: s.muted, file: cmd });
  if (s.during === "volume") s[s.active] = [47, 47];
  if (s.during === "switch") s.active = "headphones";
  save();
} else if (cmd === "info") {
  console.log("Default Sink: " + s.active);
} else if (cmd === "list") {
  for (const name of ["speakers", "headphones"]) {
    const [left, right] = s[name];
    console.log("Sink #" + (name === "speakers" ? 1 : 2) + "\\n Name: " + name + "\\n Description: " + name
      + "\\n Mute: " + (s.muted ? "yes" : "no")
      + "\\n Volume: front-left: 123 / " + left + "% / 0 dB, front-right: 456 / " + right + "% / 0 dB"
      + "\\n Active Port: analog-output-" + name);
  }
} else if (cmd === "set-sink-volume") {
  const scale = parseInt(value, 10) / Math.max(...s[s.active]);
  s[s.active] = s[s.active].map(v => Math.round(v * scale));
  save();
} else if (cmd === "set-sink-mute") {
  s.muted = value === "1";
  save();
}
`;
for (const name of ["pactl", "pw-play"]) writeFileSync(join(bin, name), fixture, { mode: 0o755 });

const linux = { skip: process.platform !== "linux" };
const config = () => ({
  chime: false, sound: { headphones: "off" },
  volume: { speakers: { floor: 0, target: 20, cap: 30 } },
});
const fire = async (state, options = {}) => {
  reset(state);
  const { alert, saveConfig } = await import("../core.mjs");
  saveConfig(config());
  await alert("completed", { force: true, ...options }).done;
  return read();
};

test("speaker cap applies to both channels of a PulseAudio sink", linux, async () => {
  const result = await fire({ speakers: [25, 90] });
  assert.equal(result.played.length, 1);
  assert.ok(Math.max(...result.played[0].levels) <= 30, JSON.stringify(result.played[0]));
});

test("speaker restore keeps a volume adjustment made during the alert", linux, async () => {
  const result = await fire({ during: "volume" });
  assert.deepEqual(result.played[0].levels, [30, 30]);
  assert.deepEqual(result.speakers, [47, 47]);
});

test("speaker restore leaves a newly selected output alone", linux, async () => {
  const result = await fire({ during: "switch" });
  assert.deepEqual(result.played[0].levels, [30, 30]);
  assert.deepEqual({ speakers: result.speakers, headphones: result.headphones },
    { speakers: [90, 90], headphones: [20, 20] });
});

test("speaker restore preserves a PulseAudio volume above 100%", linux, async () => {
  const result = await fire({ speakers: [130, 130] });
  assert.deepEqual(result.played[0].levels, [30, 30]);
  assert.deepEqual(result.speakers, [130, 130]);
});
