// Recorded speech beyond the 140 built-in clips: edited wording, voices from the
// user's own provider library, project names and Claude's own lines (live
// messages). Every recording goes through compose(): segments are cached by their
// text, so a line is paid for once, and every character spent is logged in
// DATA/usage.json so the page can show what it cost. The local voice costs nothing,
// so it has no budget and isn't logged.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { DATA, writeJson } from "./paths.mjs";
import { PAUSE_MS, PROVIDERS, PROVIDER_NAMES, VOICES, cachedSegment, concatClips, extractGreeting, extractMessage, hasKey, joinClips, joinClipsAsync, levelClip, localParts, pcmOf, pcmSeconds, segKey, synth } from "./tts.mjs";

const SEGMENTS = join(DATA, "segments");
const CLIPS = join(DATA, "cache", "clips");
const USAGE = join(DATA, "usage.json");
const KEEP_LIVE = 300; // live lines kept per voice; older ones are re-recorded if Claude says them again

// A reason to fall back to another clip (no key, budget used up), as opposed to a failure.
export class Skip extends Error {}

// Provider details for a built-in voice or a library voice the user added.
export const voiceInfo = (voice, c) => VOICES[voice] ?? c.custom_voices.find((v) => v.id === voice) ?? null;

const wordParts = /^([("'“‘]*)(.*?)([)"'”’.,;:!?]*)$/s;
function plainWord(word) {
  const [, lead, core, tail] = word.match(wordParts);
  if (/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(core)) return `${lead}an email address${tail}`;
  if (/^[A-Za-z]:\\|^\\\\|\\[^\\]*\\/.test(core)) return `${lead}a file${tail}`;
  const slashes = core.split("/").length - 1;
  return slashes && (/^(~|\.{1,2})?\//.test(core) || slashes > 1 || /\/[^/]*\.\w{1,5}$/.test(core)) ? `${lead}a file${tail}` : word;
}

function looksLikeKey(value) {
  if (/^(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA)[\w-]{8,}$/.test(value)) return true;
  return value.length >= 20 && /^[\w+/$=.-]+$/.test(value) &&
    value.split(/[-_.]/).some((part) => part.length >= 6 && /\d/.test(part) && /[A-Za-z]/.test(part));
}

function scrubKeys(text, replacement) {
  return String(text ?? "")
    .replace(/\b(Bearer[ \t]+|(?:[\w.-]+[_-])?(?:token|password|key)[ \t]*=[ \t]*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;!?<>]+)/gi,
      (_, label, value) => label + replacement + value.match(wordParts)[3].replace(/["'”’]/g, ""))
    .replace(/\S+/g, (word) => {
      const [, lead, core, tail] = word.match(wordParts);
      const [, label = "", value = core] = core.match(/^([^:=]+[:=])(.+)$/) ?? [];
      return looksLikeKey(value) ? lead + label + replacement + tail : word;
    });
}
export const withoutKeys = (text) => scrubKeys(text, "[removed]");

// Claude's text made speakable: no code, links, paths, keys or markdown, one line, at most
// max characters (cut at a word), ending in punctuation. Empty if nothing speakable is left.
export function cleanMessage(text, max = 160) {
  let s = scrubKeys(String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link"), "a code")
    .replace(/\S+/g, plainWord)
    .replace(/[*#>~|[\]{}<>\\^]/g, " ")
    .replace(/(^|\s)_+|_+(\s|$)/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return "";
  if (s.length > max || (s.length === max && !/[.!?]$/.test(s))) {
    s = s.slice(0, max - 1);
    const cut = s.lastIndexOf(" ");
    s = (cut > max * 0.6 ? s.slice(0, cut) : s).replace(/[\s,;:–-]+$/, "");
  }
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

// Usage log: characters sent to each provider per local day, and what for.
const day = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD

function readUsage() {
  try {
    return JSON.parse(readFileSync(USAGE, "utf8"));
  } catch {
    return { days: {} };
  }
}

export function spend(provider, chars, kind = "other") {
  const u = readUsage();
  const d = (u.days[day()] ??= { by: {} });
  d[provider] = (d[provider] ?? 0) + chars;
  d.by[kind] = (d.by[kind] ?? 0) + chars;
  const keep = Object.keys(u.days).sort().slice(-62);
  u.days = Object.fromEntries(keep.map((k) => [k, u.days[k]]));
  writeJson(USAGE, u);
}

export const spentToday = (provider) => readUsage().days[day()]?.[provider] ?? 0;

// { today, month } per provider, plus today's split by kind (live, names, wording, voices, test).
export function usageSummary() {
  const { days } = readUsage();
  const month = day().slice(0, 7);
  const sum = (keys) => Object.fromEntries(PROVIDERS.map((p) => [p, keys.reduce((n, k) => n + (days[k]?.[p] ?? 0), 0)]));
  return { today: sum([day()]), month: sum(Object.keys(days).filter((k) => k.startsWith(month))), by: days[day()]?.by ?? {} };
}

// Cache key of a segment. Lines in the local voice at another speed are kept apart.
const keyOf = (id, text, fast, speed = 1) => segKey(id, text) + (fast ? "-fast" : "") + (speed !== 1 ? `-x${speed}` : "");
// The speed a voice speaks at: the local voice's setting, 1 for everything else.
const speedOf = (voice, c) => (voiceInfo(voice, c)?.provider === "local" ? (c.local?.speed ?? 1) : 1);

// Characters a recording would cost: the parts not already cached or cut from a built-in track.
export function costOf(voice, parts) {
  const dir = join(SEGMENTS, voice);
  return parts
    .filter((p) => !(p.track && existsSync(p.track)) && !cachedSegment(dir, keyOf(p.id, p.text, p.fast, p.speed)))
    .reduce((n, p) => n + p.text.length, 0);
}

const clipPath = (voice, o) => join(CLIPS, voice, keyOf(o.greetId, o.greet, false, o.speed), `${keyOf(o.msgId, o.text, o.fast, o.speed)}.mp3`);
// The clip if it's already made (c: config, for the local voice's speed).
export function composed(voice, o, c) {
  const out = clipPath(voice, c ? { ...o, speed: speedOf(voice, c) } : o);
  return existsSync(out) ? out : null;
}

async function segment(voice, info, { id, text, track, part, fast, speed }, kind, signal) {
  signal?.throwIfAborted();
  const dir = join(SEGMENTS, voice);
  const key = keyOf(id, text, fast, speed);
  const hit = cachedSegment(dir, key);
  if (hit) return hit;
  mkdirSync(dir, { recursive: true });
  if (track && existsSync(track)) {
    const out = join(dir, `${key}.wav`);
    (part === "greeting" ? extractGreeting : extractMessage)(track, out);
    return out;
  }
  const { data, ext } = await synth(info, text, { fast, speed, signal });
  if (info.provider !== "local") spend(info.provider, text.length, kind); // the local voice is free
  const out = join(dir, `${key}.${ext}`);
  writeFileSync(out, data);
  return out;
}

// What compose() would record for this line: the clip, the voice, the pieces and their cost
// in characters. An empty greeting means the message alone.
export function recording(voice, c, o) {
  const speed = speedOf(voice, c);
  const out = clipPath(voice, { ...o, speed });
  const parts = [
    ...(o.greet ? [{ id: o.greetId, text: o.greet, track: o.greetTrack, part: "greeting", speed }] : []),
    { id: o.msgId, text: o.text, track: o.msgTrack, part: "message", fast: o.fast, speed },
  ];
  return { out, parts, info: voiceInfo(voice, c), cost: existsSync(out) ? 0 : costOf(voice, parts) };
}

// Throws Skip when that recording can't be made without breaking a limit.
export function recordable(voice, c, o) {
  const r = recording(voice, c, o);
  if (existsSync(r.out)) return r;
  if (!r.info) throw new Skip(`unknown voice ${voice}`);
  if (r.cost) {
    const name = PROVIDER_NAMES[r.info.provider];
    if (!hasKey(r.info.provider)) throw new Skip(r.info.provider === "local" ? "the local voice isn't downloaded" : `no ${name} key`);
    if (r.info.provider !== "local" && o.budget !== undefined && spentToday(r.info.provider) + r.cost > o.budget) throw new Skip(`it would go over today's ${name} budget of ${o.budget} characters`);
  }
  return r;
}

// Greeting + 0.6s + message in a voice, cached as one clip. o: { greet, greetId, greetTrack,
// text, msgId, msgTrack, fast, budget, kind }. budget: today's character limit for this
// provider (leave out for things the user asked for on the page; the local voice has none).
// Throws Skip when it can't record without breaking a limit, or the provider's error.
export async function compose(voice, c, o) {
  const { out, info, parts } = recordable(voice, c, o);
  if (existsSync(out)) return out;
  const files = [];
  for (const part of parts) files.push(await segment(voice, info, part, o.kind, o.signal));
  mkdirSync(dirname(out), { recursive: true });
  joinClips(files.length > 1 ? files[0] : null, files.at(-1), out, { local: info.provider === "local" });
  if (o.msgId === "live") {
    prune(join(SEGMENTS, voice), "live-");
    prune(dirname(out), "live-");
  }
  return out;
}

// A short sentence is joined to the next unless it is the reusable thread opening.
export const sentenceList = (text) => text.split(/(?<!\b(?:e\.g|i\.e|vs|Mr|Mrs|Ms|Dr)\.)(?<=[.!?][)"'\]”’]*)\s+/).map((s) => s.trim()).filter(Boolean);

export function sentences(text) {
  const out = [];
  for (const s of sentenceList(text)) {
    if (out.length && out[out.length - 1].length < 40) out[out.length - 1] += " " + s;
    else out.push(s);
  }
  return out;
}

// The place line say.mjs opens with ("Thread: Fix pricing page, in Kosh."), when a line has one.
// It repeats for every alert from the same thread, so it's a piece of its own and cached.
const opening = (text) => sentenceList(text).find((s, i) => i === 0 && /^(?:Thread: |This is )/.test(s) && s.length < text.length) ?? "";

export const streamable = (voice, c, o) =>
  voiceInfo(voice, c)?.provider === "local" && Boolean(o.greet) && !composed(voice, o, c) && hasKey("local") &&
  (Boolean(opening(o.text)) || sentences(o.text).length > 1);

// A split can advance the first pace measurement when the cached opening is ready to play.
// Use a single strong clause boundary, and keep both clauses in one playback unit.
function firstClauses(text) {
  if (text.length < 65 || /["“”()\[\]]/.test(text)) return [text];
  for (const { index } of text.matchAll(/(?<=[;:])\s+(?=[\p{L}])|(?<=,)\s+(?=(?:and|but|so|because)\s)/giu)) {
    const left = text.slice(0, index);
    const right = text.slice(index).trimStart();
    if (left.length >= 25 && right.length >= 25) return [left, right];
  }
  return [text];
}

export function streamPlan(o, { greetHit, leadHit } = {}) {
  const lead = opening(o.text);
  const body = sentences(o.text.slice(lead.length).trimStart());
  const unit = (text, hit, pause = 0, parts = [text]) => ({ text, hit, pause, parts });
  return [
    unit(o.greet, greetHit, PAUSE_MS),
    ...(lead ? [unit(lead, leadHit)] : []),
    ...body.map((text, i) => unit(text, null, 0, i === 0 && greetHit && leadHit ? firstClauses(text) : [text])),
  ];
}

const STREAM = join(DATA, "cache", "stream");
const LEVEL_S = 0.15;
const PLAYER_MARGIN_S = 0.35;
const realClock = {
  now: () => performance.now() / 1000,
  after: (seconds, fn) => {
    const id = setTimeout(fn, seconds * 1000);
    return () => clearTimeout(id);
  },
  load: () => loadavg()[0] / availableParallelism(), // 0 on Windows, which doesn't report it
};

// Estimate each sentence's deadline from the audio already buffered and the
// speech that will play before it. All times here are in seconds.
export function streamTiming(units, push, clock = realClock) {
  const remaining = units.map(({ hit, parts }) => hit ? 0 : parts.reduce((n, text) => n + text.length, 0));
  const held = [];
  let ready = 0;
  let ahead = 0;
  let spokenChars = 0;
  let spokenSeconds = 0;
  let latest = null;
  let previous = 0;
  let lastGenerated = 0;
  let started = false;
  let cancelStart;

  function release() {
    cancelStart?.();
    started = true;
    for (const value of held.splice(0)) push(value);
  }

  function maybeStart() {
    cancelStart?.();
    if (started || !held.length) return;
    if (ready === units.length) return release();
    if (latest === null || (units[1]?.hit && ready < 2)) return;

    // The slower of two renders leaves more headroom when their rates diverge, and a
    // computer with more work than cores may slow down again partway.
    const pace = 1.35 * Math.min(1.25, Math.max(1, clock.load?.() ?? 1)) * Math.max(latest, previous);
    const audioPerChar = spokenSeconds / Math.max(1, spokenChars);
    let deadline = ahead;
    let needed = PLAYER_MARGIN_S;
    let deficit = 0;
    let credit = 0;
    for (let i = ready; i < units.length; i++) {
      const synth = remaining[i] * pace;
      credit ||= synth * 0.75;
      needed += synth + LEVEL_S;
      deficit = Math.max(deficit, needed - deadline);
      if (deficit > credit) return;
      deadline += units[i].text.length * audioPerChar + units[i].pause / 1000;
    }
    // Credit elapsed time in the active render, with a quarter of its estimate
    // held in reserve. The timer lets a cold opening start during that render.
    if (deficit > 0) {
      const wait = deficit - (clock.now() - lastGenerated);
      if (wait > 0.001) {
        cancelStart = clock.after(wait, maybeStart);
        return;
      }
    }
    release();
  }

  return {
    generated(i, text, seconds) {
      if (started) return;
      remaining[i] -= text.length;
      lastGenerated = clock.now();
      if (text.length >= 20) {
        previous = latest ?? 0;
        latest = seconds / text.length;
      }
      maybeStart();
    },
    ready(value, seconds) {
      const { text, pause } = units[ready++];
      if (started) {
        push(value);
        if (pause) push(pause);
        return;
      }
      if (ready > 1) {
        spokenChars += text.length;
        spokenSeconds += seconds;
      }
      held.push(value);
      if (pause) held.push(pause);
      ahead += seconds + pause / 1000;
      maybeStart();
    },
    finish: release,
  };
}

// One local model per alert. Level each sentence in order while the model makes the next.
// The player may still be reading the leveled files when the complete clip is cached.
export async function composeStream(voice, c, o, push) {
  const speed = speedOf(voice, c);
  const info = voiceInfo(voice, c);
  const out = clipPath(voice, { ...o, speed });
  const dir = join(SEGMENTS, voice);
  const greetKey = keyOf(o.greetId, o.greet, false, speed);
  const msgKey = keyOf(o.msgId, o.text, o.fast, speed);
  const lead = opening(o.text);
  const leadKey = lead && keyOf("lead", lead, false, speed);
  const greetHit = cachedSegment(dir, greetKey);
  const leadHit = leadKey && cachedSegment(dir, leadKey);
  const units = streamPlan(o, { greetHit, leadHit });
  mkdirSync(STREAM, { recursive: true });
  for (const d of readdirSync(STREAM)) {
    const p = join(STREAM, d);
    const stat = statSync(p, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > 600_000) rmSync(p, { recursive: true, force: true });
  }
  const tmp = mkdtempSync(join(STREAM, "play-"));
  mkdirSync(dir, { recursive: true });

  const timing = streamTiming(units, push);
  const raw = [];
  const job = [];
  let chain = Promise.resolve();
  const send = (i, files, key) => {
    chain = chain.then(async () => {
      const file = files.length === 1 ? files[0] : join(tmp, `clauses-${i}.wav`);
      const leveled = join(tmp, `${i}.wav`);
      await levelClip(files, leveled, file);
      const pcm = pcmOf(readFileSync(leveled));
      if (!pcm) throw new Error("the local voice produced an invalid WAV");
      if (key) {
        const staged = join(tmp, `cache-${i}.wav`);
        copyFileSync(file, staged);
        raw[i] = join(dir, `${key}.wav`);
        renameSync(staged, raw[i]);
      } else raw[i] = file;
      timing.ready(leveled, pcmSeconds(pcm));
    });
    chain.catch(() => {}); // observed below, even if leveling fails before generation ends
  };
  let next = 0;
  const sendHits = () => {
    while (units[next]?.hit) {
      send(next, [units[next].hit]);
      next++;
    }
  };
  sendHits();
  for (const [i, { hit, parts }] of units.entries()) {
    if (!hit) for (const text of parts) job.push({ i, text });
  }

  let made;
  let files = [];
  try {
    if (job.length) {
      made = await localParts(info.provider_id, job.map(({ text }) => text), speed, (file, j, seconds) => {
        const { i, text } = job[j];
        files.push(file);
        timing.generated(i, text, seconds);
        if (job[j + 1]?.i !== i) {
          send(i, files, i === 0 ? greetKey : i === 1 ? leadKey : null);
          files = [];
          next = i + 1;
          sendHits();
        }
      }, o.signal);
    }
    await chain;
    o.signal?.throwIfAborted();
    const msg = join(tmp, "message.wav");
    await concatClips(raw.slice(1), msg);
    mkdirSync(dirname(out), { recursive: true });
    const clip = join(tmp, "clip.mp3");
    await joinClipsAsync(raw[0], msg, clip, { local: true });
    renameSync(msg, join(dir, `${msgKey}.wav`));
    renameSync(clip, out);
    timing.finish(); // all of it is ready, however short
  } finally {
    await chain.catch(() => {});
    if (made) rmSync(made.dir, { recursive: true, force: true });
  }
  if (o.msgId === "live") {
    prune(dir, "live-");
    prune(dirname(out), "live-");
  }
  if (leadKey && !leadHit) prune(dir, "lead-");
  return out;
}

function prune(dir, prefix) {
  try {
    const files = readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => join(dir, f));
    if (files.length <= KEEP_LIVE) return;
    files.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
    for (const f of files.slice(0, files.length - KEEP_LIVE)) rmSync(f, { force: true });
  } catch {
    // pruning is housekeeping; never fail a clip over it
  }
}
