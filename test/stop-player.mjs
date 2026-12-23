import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
export * from "../platform/index.mjs";
export * from "../speech.mjs";

export const playStream = () => null;
export async function play(file, signal) {
  appendFileSync(join(process.env.HEADS_UP_HOME, "heard"), process.pid + "\n");
  await setTimeout(Number(process.env.HEADS_UP_TEST_PLAY_MS ?? 100), null, { signal });
}

export const streamable = () => false;
export async function compose(voice, config, options) {
  appendFileSync(join(process.env.HEADS_UP_HOME, "rendering"), "started");
  await setTimeout(40000, null, { signal: options.signal });
  return options.greetTrack;
}
