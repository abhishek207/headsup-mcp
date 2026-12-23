// Every test file gets its own empty DATA folder, nothing ever plays, and no provider is called.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HEADS_UP_HOME = mkdtempSync(join(tmpdir(), "heads-up-test-"));
export const DATA = process.env.HEADS_UP_HOME;
export const RUNTIME = process.env.HEADS_UP_RUNTIME = join(DATA, "playback");
process.on("exit", () => rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); // Windows can hold a just-ended program for a moment
// Never read the real Keychain or environment keys: no test may spend the user's credits.
process.env.HEADS_UP_NO_KEYCHAIN = "1";
delete process.env.ELEVENLABS_API_KEY;
delete process.env.SARVAM_API_KEY;
delete process.env.HEADS_UP_FAKE_TTS;
// Tests run over SSH and in containers too: don't let "no sound output" hide the other guardrails.
process.env.HEADS_UP_ASSUME_AUDIO = "1";
// Streamed lines play as files through the stand-in players, never through a real one.
process.env.HEADS_UP_NO_STREAM = "1";

// Config with every live detector off, so results don't depend on the computer running the tests.
export const quiet = { calls: { mic: false, camera: false, focus: false }, away: { enabled: false } };
// quiet, with the key-only features (project names, the model's own lines) switched on.
export const optedIn = { ...quiet, project_names: { enabled: true }, live: { enabled: true } };
