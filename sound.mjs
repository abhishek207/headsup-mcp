// Playback-time audio tuning for earphones and headphones. Recordings and built-in
// clips stay untouched, so switching output device or tuning strength needs no
// re-recording. Streamed lines pass headphoneFilter() directly to platform.playStream;
// files and non-streaming batches render a tuned WAV into DATA/cache/tuned with async
// ffmpeg and fall back to the original if ffmpeg is missing or fails.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { DATA } from "./paths.mjs";

const execFileAsync = promisify(execFile);

export const HEADPHONE_TUNINGS = ["off", "light", "soft", "softest"];

// Linear EQ + fixed gain + safety ceiling + soft start: avoids boomy low end and harsh
// upper mids in sealed earphones, and causes zero level pumping across streamed sentences.
export const HEADPHONE_PRESETS = {
  light:   { hp: 85,  lsF: 200, lsG: -2.5, dipF: 3200, dipG: -1.5, hsF: 6000, hsG: -2,   vol: -1.5, fade: 0.012, chimeVol: -5, chimeFade: 0.025 },
  soft:    { hp: 95,  lsF: 220, lsG: -4.5, dipF: 3200, dipG: -2.5, hsF: 5500, hsG: -3.5, vol: -3,   fade: 0.018, chimeVol: -6, chimeFade: 0.035 },
  softest: { hp: 110, lsF: 240, lsG: -6.5, dipF: 3200, dipG: -3.5, hsF: 5000, hsG: -5,   vol: -5,   fade: 0.025, chimeVol: -8, chimeFade: 0.045 },
};

const TUNED_DIR = join(DATA, "cache", "tuned");
const KEEP_TUNED = 30; // about 1 MB each

// FFmpeg audio filter string for a headphone tuning strength, or null when off/unknown.
// chime=true lowers the chime more and rolls off piercing bell highs (macOS Glass.aiff).
export function headphoneFilter(level, { chime = false } = {}) {
  if (!Object.hasOwn(HEADPHONE_PRESETS, level)) return null;
  const p = HEADPHONE_PRESETS[level];
  const parts = [
    `highpass=f=${p.hp}`,
    `lowshelf=f=${p.lsF}:g=${p.lsG}:t=s:w=0.7`,
    `equalizer=f=${p.dipF}:t=q:w=1.2:g=${p.dipG}`,
    `highshelf=f=${p.hsF}:g=${p.hsG}:t=s:w=0.7`,
  ];
  if (chime) parts.push("highshelf=f=2500:g=-5:t=s:w=0.7");
  parts.push(
    `volume=${p.vol + (chime ? p.chimeVol : 0)}dB`,
    "alimiter=limit=0.84:attack=5:release=50:level=false",
    `afade=t=in:d=${chime ? p.chimeFade : p.fade}`,
  );
  return parts.join(",");
}

async function pruneTuned(dir, keep = KEEP_TUNED) {
  try {
    const names = (await readdir(dir)).filter((n) => n.endsWith(".wav") && !n.includes(".tmp."));
    if (names.length <= keep) return;
    const entries = await Promise.all(
      names.map(async (n) => {
        const p = join(dir, n);
        try {
          return { p, mtimeMs: (await stat(p)).mtimeMs };
        } catch {
          return null;
        }
      }),
    );
    const live = entries.filter(Boolean).sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const e of live.slice(0, Math.max(0, live.length - keep))) await rm(e.p, { force: true }).catch(() => {});
  } catch {
    // pruning is housekeeping; never fail playback over it
  }
}

// Render a headphone-tuned WAV copy into DATA/cache/tuned, keyed by file content and filter.
// Always async (safe during streaming). Falls back to the original file if ffmpeg is missing
// or fails; returns null only when aborted via signal.
export async function tunedFile(file, level, { chime = false, signal, dir = TUNED_DIR, keep = KEEP_TUNED } = {}) {
  if (!file) return file;
  const filter = headphoneFilter(level, { chime });
  if (!filter) return file;
  let content;
  try {
    content = await readFile(file);
  } catch {
    return file;
  }
  if (signal?.aborted) return null;
  const key = createHash("sha1").update(content).update("\0").update(filter).digest("hex").slice(0, 16);
  const out = join(dir, `${level}${chime ? "-chime" : ""}-${key}.wav`);
  if (existsSync(out)) {
    const now = new Date();
    await utimes(out, now, now).catch(() => {});
    return out;
  }
  const tmp = join(dir, `${level}-${key}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp.wav`);
  try {
    await mkdir(dir, { recursive: true });
    await execFileAsync(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-i", file, "-af", filter, "-ar", "44100", "-c:a", "pcm_s16le", tmp],
      { windowsHide: true, timeout: 30_000, signal },
    );
    await rename(tmp, out);
    await pruneTuned(dir, keep);
    return out;
  } catch {
    await rm(tmp, { force: true }).catch(() => {});
    return signal?.aborted ? null : file;
  }
}
