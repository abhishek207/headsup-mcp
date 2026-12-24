// Text-to-speech for heads-up, shared by tools/generate.mjs and runtime clips
// (project names, edited wording, library voices, Claude's own lines). Uses the
// user's own ElevenLabs or Sarvam key: from the environment (ELEVENLABS_API_KEY,
// SARVAM_API_KEY) or the OS key store (macOS Keychain, the Secret Service keyring on
// Linux, Credential Manager on Windows). Keys are never written to config files and
// never returned to the page. The free local voice (local.mjs) needs no key.
// HEADS_UP_FAKE_TTS=1 (tests) returns a short generated tone instead of calling a provider.

import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { LOCAL_VOICES, localReady, speakLocal, speakLocalParts } from "./local.mjs";
import { DATA, ROOT } from "./paths.mjs";
import { extraPath, secretDelete, secretRead, secretSave, words } from "./platform/index.mjs";
const STREAM_DIR = join(DATA, "cache", "stream"); // pieces of lines being streamed

// MCP servers and hooks can start with a minimal PATH; make system tools (and Homebrew) findable.
process.env.PATH = [...new Set([...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...extraPath])].join(delimiter);

export const VOICES = JSON.parse(readFileSync(join(ROOT, "voices.json"), "utf8"));
export const PROVIDERS = ["elevenlabs", "sarvam"]; // the ones that need the user's key
export const VOICE_PROVIDERS = [...PROVIDERS, "local"];
const PAUSE_S = 0.6;

const ENV = { elevenlabs: "ELEVENLABS_API_KEY", sarvam: "SARVAM_API_KEY" };
// Our own key store entry first, then the generic names other tools use.
export const KEYCHAIN = { elevenlabs: ["heads-up-elevenlabs", "elevenlabs-api-key"], sarvam: ["heads-up-sarvam", "sarvam-api-key"] };

function keychainRead(service) {
  if (process.env.HEADS_UP_NO_KEYCHAIN === "1") return null; // tests: never touch real keys or credits
  return secretRead(service);
}

// Where a provider's key comes from ("env" | "keychain" | "shared keychain"), or null.
// "keychain" means the OS key store on any platform (words.keyStore names it).
export function keySource(provider) {
  if (process.env[ENV[provider]]) return "env";
  const [own, shared] = KEYCHAIN[provider];
  if (keychainRead(own)) return "keychain";
  if (keychainRead(shared)) return "shared keychain";
  return null;
}

const fake = () => process.env.HEADS_UP_FAKE_TTS === "1";
// Whether a provider can record right now: a key, or for the local voice, the download.
export const hasKey = (provider) => fake() || (provider === "local" ? localReady() : keySource(provider) !== null);

function getKey(provider) {
  if (fake()) return "fake";
  return process.env[ENV[provider]] || KEYCHAIN[provider].map(keychainRead).find(Boolean) || null;
}

// Save to the OS key store. The key reaches it on stdin, never in a process list, and the
// key is checked first, so it can't carry anything but key characters.
export function saveKey(provider, key) {
  if (!PROVIDERS.includes(provider)) throw new Error("unknown provider");
  if (!/^[A-Za-z0-9_\-.:]{10,200}$/.test(key)) throw new Error("That doesn't look like an API key");
  if (process.env.HEADS_UP_NO_KEYCHAIN === "1") throw new Error(`The ${words.keyStore} is off (HEADS_UP_NO_KEYCHAIN=1)`);
  secretSave(KEYCHAIN[provider][0], `Heads-up ${provider} API key`, key);
}

export function deleteKey(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error("unknown provider");
  if (process.env.HEADS_UP_NO_KEYCHAIN === "1") return;
  secretDelete(KEYCHAIN[provider][0]);
}

const EL = "https://api.elevenlabs.io";
const TIMEOUT_MS = 20_000;

// fast: Flash v2.5, quicker and half the credits per character; otherwise Multilingual v2,
// which the built-in clips were made with.
const requestSignal = (signal) => signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
async function elevenlabs(voiceId, text, key, { fast = false, signal } = {}) {
  const r = await fetch(`${EL}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: "POST",
    signal: requestSignal(signal),
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: fast ? "eleven_flash_v2_5" : "eleven_multilingual_v2",
      voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0.25, use_speaker_boost: true },
    }),
  });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { data: Buffer.from(await r.arrayBuffer()), ext: "mp3" };
}

// Sarvam has one model speed, so the fast option doesn't apply.
async function sarvam(speaker, text, key, { signal } = {}) {
  const r = await fetch("https://api.sarvam.ai/text-to-speech", {
    method: "POST",
    signal: requestSignal(signal),
    headers: { "api-subscription-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text, target_language_code: "en-IN", speaker, model: "bulbul:v3", speech_sample_rate: 24000 }),
  });
  if (!r.ok) throw new Error(`Sarvam ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const { audios } = await r.json();
  return { data: Buffer.from(audios[0], "base64"), ext: "wav" };
}

export const PROVIDER_NAMES = { elevenlabs: "ElevenLabs", sarvam: "Sarvam", local: "local voice" };

// Synthesize text in a voice: a built-in voice name, or any { provider, provider_id }
// (a voice from the user's own library). Throws if the provider has no key.
export async function synth(voice, text, opts = {}) {
  const v = typeof voice === "string" ? VOICES[voice] : voice;
  if (!v || !VOICE_PROVIDERS.includes(v.provider)) throw new Error(`unknown voice ${typeof voice === "string" ? voice : v?.provider_id}`);
  if (v.provider === "local") return { data: fake() ? tone(0.2 + text.length / 40) : await speakLocal(v.provider_id, text, opts.speed, opts.signal), ext: "wav" };
  const key = getKey(v.provider);
  if (!key) throw new Error(`no ${PROVIDER_NAMES[v.provider]} key`);
  if (fake()) return { data: tone(0.2 + text.length / 40), ext: "wav" };
  return (v.provider === "elevenlabs" ? elevenlabs : sarvam)(v.provider_id, text, key, opts);
}

// A quiet 440 Hz tone as a WAV file, standing in for speech in tests.
function tone(seconds, rate = 24000) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return b;
}

// Sarvam Bulbul v3 speakers (Sarvam has no list endpoint). Tone notes from Sarvam's docs.
export const SARVAM_SPEAKERS = [
  ["aditya", "Male", "professional, news anchor"], ["ritu", "Female", "calm, professional"], ["priya", "Female", "warm, friendly"],
  ["neha", "Female", "warm, conversational"], ["rahul", "Male", "professional, conversational"], ["pooja", "Female", "warm, friendly"],
  ["kavya", "Female", "calm, professional"], ["shreya", "Female", "calm, narration"], ["kabir", "Male", "professional, warm"],
  ["shubh", "Male", "Sarvam's default voice"], ["anand", "Male", "mature, professional"], ["tanya", "Female", "young, energetic"],
  ["gokul", "Male", "mature, narration"], ["vijay", "Male", "mature, authoritative"], ["suhani", "Female", "young, energetic"],
  ...["ashutosh", "rohan", "simran", "amit", "dev", "ishita", "ratan", "varun", "manan", "sumit", "roopa", "aayan", "advait", "tarun", "sunny", "mani", "shruti", "mohit", "kavitha", "rehan", "soham", "rupali"].map((id) => [id, "", ""]),
].map(([id, gender, about]) => ({ provider: "sarvam", provider_id: id, name: id[0].toUpperCase() + id.slice(1), accent: "Indian", gender, about, preview: null }));

// Voices the user can pick from their provider: for ElevenLabs, everything in their own
// account (premade voices plus any they added from the Voice Library). Costs nothing.
// Local voices preview through the settings page, from shipped samples until downloaded.
export async function providerVoices(provider) {
  if (provider === "sarvam") return SARVAM_SPEAKERS;
  if (provider === "local") {
    return LOCAL_VOICES.map((v) => ({ provider, provider_id: v.id, name: v.name, accent: v.accent, gender: v.gender, about: v.about, preview: `/api/local/preview?voice=${v.id}` }));
  }
  if (provider !== "elevenlabs") throw new Error("unknown provider");
  const key = getKey(provider);
  if (!key) throw new Error("no ElevenLabs key");
  if (fake()) return [{ provider, provider_id: "fakeVoice123", name: "Test voice", accent: "American", gender: "Male", about: "", preview: null }];
  const voices = [];
  let token = null;
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ page_size: "100", ...(token && { next_page_token: token }) });
    const r = await fetch(`${EL}/v2/voices?${q}`, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const j = await r.json();
    for (const v of j.voices ?? []) {
      const l = v.labels ?? {};
      const cap = (s) => (s ? String(s)[0].toUpperCase() + String(s).slice(1) : "");
      // Library names often carry a tagline: "Pari M (Regional Bank Support)", "Brian - Deep". Keep it as a description.
      const [, name, tagline] = String(v.name ?? v.voice_id).match(/^(.*?)(?:\s+-\s+|\s*\()(.*?)\)?$/) ?? [null, String(v.name ?? v.voice_id), ""];
      voices.push({
        provider,
        provider_id: v.voice_id,
        name: name.slice(0, 40),
        accent: cap(l.accent),
        gender: cap(l.gender),
        about: [tagline, l.age, l.descriptive ?? l.description, l.use_case].filter(Boolean).join(", ").replace(/_/g, " "),
        preview: /^https:\/\//.test(v.preview_url ?? "") ? v.preview_url : null,
      });
    }
    if (!j.has_more || !j.next_page_token) break;
    token = j.next_page_token;
  }
  return voices;
}

// ElevenLabs' plan endpoint: free to call, and the cheapest way to see whether a key works.
const subscription = (key) => fetch(`${EL}/v1/user/subscription`, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(8000) });

// The user's ElevenLabs plan usage: { used, limit, resets } in credits, or null if the key
// can't read it (keys can be restricted).
export async function elevenUsage() {
  const key = getKey("elevenlabs");
  if (!key || fake()) return null;
  try {
    const r = await subscription(key);
    if (!r.ok) return null;
    const j = await r.json();
    const resets = j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000).toISOString() : null;
    return { used: j.character_count, limit: j.character_limit, resets };
  } catch {
    return null;
  }
}

// Whether ElevenLabs accepts a key, without spending credits. Restricted keys that just
// lack the "user" permission still count as valid. Sarvam has no free check: "unknown".
export async function checkKey(provider, key) {
  if (provider !== "elevenlabs" || fake()) return "unknown";
  try {
    const r = await subscription(key);
    if (r.ok) return "valid";
    const body = await r.text();
    if (/missing_permission/i.test(body)) return "valid";
    return r.status === 401 ? "invalid" : "unknown";
  } catch {
    return "unknown";
  }
}

export const hash = (text) => createHash("sha1").update(text).digest("hex").slice(0, 8);
export const segKey = (id, text) => `${id}-${hash(text)}`;

// Cached raw segment for a key (extension depends on the provider), or null.
export function cachedSegment(segDir, key) {
  if (!existsSync(segDir)) return null;
  const f = readdirSync(segDir).find((n) => n.startsWith(`${key}.`));
  return f ? join(segDir, f) : null;
}

// greeting + fixed pause + message, edge silence trimmed, mono 44.1k, loudness -16 LUFS.
// Kokoro's raw output has peaks about 20 dB over its average loudness, so lifting it to
// -16 LUFS made loudnorm's limiter squash every consonant (heard as "not clear"). A gentle
// speech compressor first brings the peaks in, so the limiter has almost nothing to do.
export const LOCAL_FX = "acompressor=threshold=-34dB:ratio=4:attack=3:release=60:knee=4,";

const joinArgs = (greetFile, msgFile, out, local) => {
  const trim = "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse";
  const fmt = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono";
  const master = `${local ? LOCAL_FX : ""}loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=0.15[o]`;
  return [
    "-y", "-loglevel", "error",
    ...(greetFile ? ["-i", greetFile] : []), "-i", msgFile,
    "-filter_complex",
    // No greeting file: the message alone, trimmed and levelled the same way.
    greetFile ? `[0:a]${fmt},${trim}[g];[1:a]${fmt},${trim}[m];anullsrc=r=44100:cl=mono,atrim=0:${PAUSE_S}[p];[g][p][m]concat=n=3:v=0:a=1,${master}`
      : `[0:a]${fmt},${trim},${master}`,
    "-map", "[o]", "-ar", "44100", "-ac", "1", "-b:a", "128k", out,
  ];
};
export function joinClips(greetFile, msgFile, out, { local = false } = {}) {
  execFileSync("ffmpeg", joinArgs(greetFile, msgFile, out, local), { windowsHide: true });
}

// The streaming path runs ffmpeg without blocking: a synchronous call there froze the
// player between sentences (the next piece couldn't start until ffmpeg finished).
const ffmpegAsync = promisify(execFile);
const ffmpeg = (args) => ffmpegAsync("ffmpeg", args, { windowsHide: true });
export const joinClipsAsync = (greetFile, msgFile, out, { local = false } = {}) => ffmpeg(joinArgs(greetFile, msgFile, out, local));

export const PAUSE_MS = PAUSE_S * 1000;

// One piece of a streamed line, at the same loudness as a finished clip: WAV, 16-bit mono
// at 44.1 kHz (the format the player streams, see pcmOf).
export function levelClip([file, tail], out, joined) {
  const fx = `aresample=44100,${LOCAL_FX}loudnorm=I=-16:TP=-1.5:LRA=11`;
  const wav = ["-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", out];
  const input = ["-y", "-loglevel", "error", "-i", file];
  if (!tail) return ffmpeg([...input, "-af", fx, ...wav]);
  // Trim the internal edges and crossfade before applying one loudness pass.
  // Write the joined raw WAV for the finished clip in the same ffmpeg process.
  const trim = "silenceremove=start_periods=1:start_threshold=-50dB";
  const filter = `[0:a]areverse,${trim},areverse[a];[1:a]${trim}[b];[a][b]acrossfade=d=0.005,asplit[raw][speech];[speech]${fx}[leveled]`;
  return ffmpeg([...input, "-i", tail, "-filter_complex", filter,
    "-map", "[raw]", "-c:a", "pcm_s16le", joined, "-map", "[leveled]", ...wav]);
}

// Pieces of one recording back to back, as WAV (a streamed line's sentences).
export function concatClips(files, out) {
  const inputs = files.flatMap((f) => ["-i", f]);
  const labels = files.map((_, i) => `[${i}:a]aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono[a${i}]`).join(";");
  const filter = `${labels};${files.map((_, i) => `[a${i}]`).join("")}concat=n=${files.length}:v=0:a=1[o]`;
  return ffmpeg(["-y", "-loglevel", "error", ...inputs, "-filter_complex", filter, "-map", "[o]", "-c:a", "pcm_s16le", out]);
}

// Streamed pieces as raw audio: 16-bit mono samples at 44.1 kHz, so pieces and pauses can
// go to one player back to back with no gap between them.
export const PCM_RATE = 44100;
export const pcmSeconds = (pcm) => pcm.length / (2 * PCM_RATE);
export const silence = (ms) => Buffer.alloc(2 * Math.round((PCM_RATE * ms) / 1000));
// The samples of a WAV in that format, or null for anything else.
export function pcmOf(wav) {
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") return null;
  let fmt = null;
  for (let at = 12; at + 8 <= wav.length; ) {
    const id = wav.toString("ascii", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") fmt = { tag: wav.readUInt16LE(body), channels: wav.readUInt16LE(body + 2), rate: wav.readUInt32LE(body + 4), bits: wav.readUInt16LE(body + 14) };
    if (id === "data") return fmt && fmt.tag === 1 && fmt.channels === 1 && fmt.rate === PCM_RATE && fmt.bits === 16 ? wav.subarray(body, Math.min(wav.length, body + size)) : null;
    at = body + size + (size % 2);
  }
  return null;
}
// Samples in that format as a WAV file.
export function wavOf(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(PCM_RATE, 24);
  h.writeUInt32LE(2 * PCM_RATE, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Several pieces in a local voice from one model load, each handed to onPart(file, i) as
// soon as it's ready: { files, dir } (the caller removes dir). Fake TTS makes tones.
export async function localParts(voiceId, texts, speed, onPart, signal) {
  if (!fake()) return speakLocalParts(voiceId, texts, speed, onPart, signal);
  mkdirSync(STREAM_DIR, { recursive: true });
  const dir = mkdtempSync(join(STREAM_DIR, "fake-"));
  const files = [];
  // HEADS_UP_FAKE_TTS_MS: milliseconds per character, to test a slow (busy) computer.
  const slow = Number(process.env.HEADS_UP_FAKE_TTS_MS) || 0;
  for (const [i, t] of texts.entries()) {
    if (slow) await new Promise((r) => setTimeout(r, slow * t.length));
    files.push(join(dir, `${i}.wav`));
    writeFileSync(files[i], tone(0.2 + t.length / 40));
    onPart(files[i], i, (slow * t.length) / 1000);
  }
  return { files, dir };
}

// Where a built-in track's 0.6s gap starts and ends.
function gapOf(track) {
  const { stderr } = spawnSync("ffmpeg", ["-hide_banner", "-i", track, "-af", "silencedetect=noise=-45dB:d=0.5", "-f", "null", "-"], { encoding: "utf8", windowsHide: true });
  const start = Number(stderr.match(/silence_start: ([0-9.]+)/)?.[1]);
  const end = Number(stderr.match(/silence_end: ([0-9.]+)/)?.[1]);
  if (!end || !(start > 0)) throw new Error(`no gap found in ${track}`);
  return { start, end };
}

// The message part of a built-in track: everything after its 0.6s gap, as WAV.
export function extractMessage(track, out) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(gapOf(track).end), "-i", track, "-c:a", "pcm_s16le", out], { windowsHide: true });
}

// The greeting part of a built-in track ("Hello."): everything before its gap, as WAV.
export function extractGreeting(track, out) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", track, "-t", String(gapOf(track).start), "-c:a", "pcm_s16le", out], { windowsHide: true });
}
