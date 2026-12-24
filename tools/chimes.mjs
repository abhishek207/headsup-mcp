#!/usr/bin/env node
// Builds the four chimes in assets/chimes from plain sine tones (nothing downloaded, nothing
// recorded): node tools/chimes.mjs. Needs ffmpeg. "system" is the computer's own sound.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../paths.mjs";
import { wavOf, PCM_RATE } from "../tts.mjs";

const TAU = 2 * Math.PI;
// One note: a sine at `hz` (gliding to `to`), starting at `at` seconds, fading away over `decay`.
const note = (t, { hz, to = hz, at = 0, level = 1, decay }) => {
  const s = t - at;
  if (s < 0) return 0;
  const phase = TAU * (hz * s + ((to - hz) * s * s) / (2 * decay * 3));
  return level * Math.sin(phase) * Math.min(1, s / 0.008) * Math.exp(-s / decay);
};
const CHIMES = {
  soft: { seconds: 0.5, notes: [{ hz: 659.25, decay: 0.14 }, { hz: 880, at: 0.11, level: 0.8, decay: 0.14 }] },
  bell: { seconds: 0.52, notes: [{ hz: 1046.5, decay: 0.16 }, { hz: 2093, level: 0.35, decay: 0.09 }, { hz: 2795, level: 0.15, decay: 0.05 }] },
  wood: { seconds: 0.3, notes: [{ hz: 620, decay: 0.035 }, { hz: 1240, level: 0.4, decay: 0.02 }, { hz: 620, at: 0.11, level: 0.7, decay: 0.035 }] },
  drop: { seconds: 0.36, notes: [{ hz: 1100, to: 520, decay: 0.09 }] },
};

mkdirSync(join(ROOT, "assets", "chimes"), { recursive: true });
for (const [name, { seconds, notes }] of Object.entries(CHIMES)) {
  const pcm = Buffer.alloc(2 * Math.round(PCM_RATE * seconds));
  const samples = Array.from({ length: pcm.length / 2 }, (_, i) => notes.reduce((sum, n) => sum + note(i / PCM_RATE, n), 0));
  const peak = Math.max(...samples.map(Math.abs));
  // Quiet on purpose (-12 dBFS), with the last 30 ms faded to silence.
  samples.forEach((v, i) => pcm.writeInt16LE(Math.round((v / peak) * 8200 * Math.min(1, (pcm.length / 2 - i) / (PCM_RATE * 0.03))), 2 * i));
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-map_metadata", "-1", "-b:a", "64k", join(ROOT, "assets", "chimes", `${name}.mp3`)], { input: wavOf(pcm) });
}
