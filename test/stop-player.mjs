import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
export * from "../platform/index.mjs";
export * from "../speech.mjs";

export const playStream = () => null;
export async function getVolume() {
  if (process.env.HEADS_UP_TEST_VOLUME) {
    // A pretend speaker: it reads back the last volume it was given.
    const log = join(process.env.HEADS_UP_HOME, "volume-set");
    const last = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").at(-1) : process.env.HEADS_UP_TEST_VOLUME;
    return { vol: Number(last), muted: false };
  }
  if (!process.env.HEADS_UP_TEST_PROBE) return null;
  appendFileSync(join(process.env.HEADS_UP_HOME, "volume-probe"), "started");
  while (!existsSync(join(process.env.HEADS_UP_HOME, "release-probe"))) await setTimeout(10);
  return { vol: 95, muted: false };
}
export async function setVolume(vol) {
  if (process.env.HEADS_UP_TEST_VOLUME) appendFileSync(join(process.env.HEADS_UP_HOME, "volume-set"), vol + "\n");
  appendFileSync(join(process.env.HEADS_UP_HOME, "volume-changed"), "changed");
}
export async function play(file, signal) {
  appendFileSync(join(process.env.HEADS_UP_HOME, "heard"), process.pid + "\n");
  appendFileSync(join(process.env.HEADS_UP_HOME, "played-files"), file + "\n");
  await setTimeout(Number(process.env.HEADS_UP_TEST_PLAY_MS ?? 100), null, { signal });
}

export const streamable = () => false;
export async function compose(voice, config, options) {
  appendFileSync(join(process.env.HEADS_UP_HOME, "rendering"), "started");
  await setTimeout(40000, null, { signal: options.signal });
  return options.greetTrack;
}
