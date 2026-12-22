// Recorded speech beyond the 140 built-in clips: edited wording, voices from the
// user's own provider library, project names and Claude's own lines (live
// messages). Every recording goes through compose(): segments are cached by their
// text, so a line is paid for once, and every character spent is logged in
// DATA/usage.json so the page can show what it cost. The local voice costs nothing,
// so it has no budget and isn't logged.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA } from "./paths.mjs";
import { PAUSE_MS, PROVIDERS, PROVIDER_NAMES, VOICES, cachedSegment, concatClips, extractGreeting, extractMessage, hasKey, joinClips, joinClipsAsync, levelClip, localParts, pcmOf, pcmSeconds, segKey, synth } from "./tts.mjs";

const SEGMENTS = join(DATA, "segments");
const CLIPS = join(DATA, "cache", "clips");
const USAGE = join(DATA, "usage.json");
const KEEP_LIVE = 300; // live lines kept per voice; older ones are re-recorded if Claude says them again

// A reason to fall back to another clip (no key, budget used up), as opposed to a failure.
export class Skip extends Error {}

// Provider details for a built-in voice or a library voice the user added.
export const voiceInfo = (voice, c) => VOICES[voice] ?? c.custom_voices.find((v) => v.id === voice) ?? null;

// A word that shouldn't be read out or sent to a voice provider, said plainly instead:
// email addresses, file paths, and keys, tokens or hashes. Everything else stays as it is.
function plainWord(word) {
  const [, lead, core, tail] = word.match(/^([("'“‘]*)(.*?)([)"'”’.,;:!?]*)$/s);
  if (/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(core)) return `${lead}an email address${tail}`;
  const slashes = core.split("/").length - 1;
  if (slashes && (/^(~|\.{1,2})?\//.test(core) || slashes > 1 || /\/[^/]*\.\w{1,5}$/.test(core))) return `${lead}a file${tail}`;
  if (looksLikeKey(core)) return `${lead}a code${tail}`;
  return word;
}

// A key, token or hash: a long run of word characters with a part that mixes letters and digits.
function looksLikeKey(core) {
  const mixed = (part) => part.length >= 6 && /\d/.test(part) && /[A-Za-z]/.test(part);
  return core.length >= 20 && /^[\w+/=.-]+$/.test(core) && core.split(/[-_.]/).some(mixed);
}

// Text kept as written (the user's instructions for agents), minus anything that looks like a key.
export const withoutKeys = (text) =>
  String(text ?? "").replace(/\S+/g, (word) => {
    const [, lead, core, tail] = word.match(/^([("'“‘]*)(.*?)([)"'”’.,;:!?]*)$/s);
    return looksLikeKey(core) ? `${lead}[removed]${tail}` : word;
  });

// Claude's text made speakable: no code, links, paths, keys or markdown, one line, at most
// max characters (cut at a word), ending in punctuation. Empty if nothing speakable is left.
export function cleanMessage(text, max = 160) {
  let s = String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/\S+/g, plainWord)
    .replace(/[*#>~|[\]{}<>\\^=]/g, " ")
    .replace(/(^|\s)_+|_+(\s|$)/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return "";
  if (s.length > max) {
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
  const tmp = `${USAGE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(u, null, 2) + "\n");
  renameSync(tmp, USAGE);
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

async function segment(voice, info, { id, text, track, part, fast, speed }, kind) {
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
  const { data, ext } = await synth(info, text, { fast, speed });
  if (info.provider !== "local") spend(info.provider, text.length, kind); // the local voice is free
  const out = join(dir, `${key}.${ext}`);
  writeFileSync(out, data);
  return out;
}

// Greeting + 0.6s + message in a voice, cached as one clip. o: { greet, greetId, greetTrack,
// text, msgId, msgTrack, fast, budget, kind }. budget: today's character limit for this
// provider (leave out for things the user asked for on the page; the local voice has none).
// Throws Skip when it can't record without breaking a limit, or the provider's error.
export async function compose(voice, c, o) {
  const speed = speedOf(voice, c);
  const out = clipPath(voice, { ...o, speed });
  if (existsSync(out)) return out;
  const info = voiceInfo(voice, c);
  if (!info) throw new Skip(`unknown voice ${voice}`);
  const parts = [
    { id: o.greetId, text: o.greet, track: o.greetTrack, part: "greeting", speed },
    { id: o.msgId, text: o.text, track: o.msgTrack, part: "message", fast: o.fast, speed },
  ];
  const cost = costOf(voice, parts);
  if (cost) {
    const name = PROVIDER_NAMES[info.provider];
    if (!hasKey(info.provider)) throw new Skip(info.provider === "local" ? "the local voice isn't downloaded" : `no ${name} key`);
    if (info.provider !== "local" && o.budget !== undefined && spentToday(info.provider) + cost > o.budget) throw new Skip(`it would go over today's ${name} budget of ${o.budget} characters`);
  }
  const [g, m] = [await segment(voice, info, parts[0], o.kind), await segment(voice, info, parts[1], o.kind)];
  mkdirSync(dirname(out), { recursive: true });
  joinClips(g, m, out, { local: info.provider === "local" });
  if (o.msgId === "live") {
    prune(join(SEGMENTS, voice), "live-");
    prune(dirname(out), "live-");
  }
  return out;
}

// A short sentence is joined to the next unless it is the reusable thread opening.
const sentenceList = (text) => text.split(/(?<!\b(?:e\.g|i\.e|vs|Mr|Mrs|Ms|Dr)\.)(?<=[.!?][)"'\]”’]*)\s+/).map((s) => s.trim()).filter(Boolean);

export function sentences(text) {
  const out = [];
  for (const s of sentenceList(text)) {
    if (out.length && out[out.length - 1].length < 40) out[out.length - 1] += " " + s;
    else out.push(s);
  }
  return out;
}

function opening({ text, lead }) {
  const first = sentenceList(text)[0];
  const explicit = typeof lead === "string" ? lead.trim() : "";
  if (explicit && (text === explicit || text.startsWith(`${explicit} `))) return explicit;
  return /^(?:Thread:\s+|This is (?:the |your ).+\bthread[.!?]$)/i.test(first ?? "") ? first : "";
}

export const streamable = (voice, c, o) =>
  voiceInfo(voice, c)?.provider === "local" && !composed(voice, o, c) && hasKey("local") &&
  (Boolean(opening(o)) || sentences(o.text).length > 1);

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
  const lead = opening(o);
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
const PAUSE_CHECK_S = 0.45;
const MAX_EXTRA_PAUSE_MS = 500;
const realClock = {
  now: () => performance.now() / 1000,
  after: (seconds, fn) => {
    const id = setTimeout(fn, seconds * 1000);
    return () => clearTimeout(id);
  },
};

// All durations here are in seconds. Generated clauses update pace immediately, while only
// complete sentences enter the player. The clock starts at the earliest possible playback.
export function streamTiming(units, push, clock = realClock) {
  const remaining = units.map(({ hit, parts }) => hit ? 0 : parts.reduce((n, text) => n + text.length, 0));
  const held = [];
  const rates = [];
  const generatedAt = [];
  let ready = 0;
  let lastReady = 0;
  let ahead = 0;
  let audioEnd = null;
  let spokenChars = 0;
  let spokenSeconds = 0;
  let lastGenerated = 0;
  let extraPause = MAX_EXTRA_PAUSE_MS;
  let cancelStart;
  let cancelPause;

  function prediction() {
    const slow = Math.max(...rates);
    const fast = Math.min(...rates);
    return slow * (1.18 + (slow > 0 ? (slow - fast) / slow : 0));
  }

  function maybeStart() {
    cancelStart?.();
    if (audioEnd !== null || !held.length) return;
    if (ready < units.length) {
      if (!rates.length || (units[1]?.hit && ready < 2)) return;
      const pace = prediction();
      const spokenPace = spokenSeconds / Math.max(1, spokenChars);
      const next = remaining.findIndex((chars) => chars > 0);
      let deadline = ahead;
      let needed = PLAYER_MARGIN_S;
      let deficit = 0;
      for (let i = ready; i < units.length; i++) {
        needed += remaining[i] * pace + LEVEL_S * units[i].parts.length;
        if (needed > deadline && (next < 0 || i < next)) return;
        deficit = Math.max(deficit, needed - deadline);
        deadline += units[i].text.length * spokenPace + units[i].pause / 1000;
      }
      if (deficit > 0) {
        // The next render is already running. Credit some elapsed time while
        // retaining a reserve for an unusually slow piece.
        const next = remaining.findIndex((chars) => chars > 0);
        const limit = remaining[next] * pace * 0.75;
        if (deficit > limit) return;
        const wait = deficit - (clock.now() - lastGenerated);
        if (wait > 0.001) {
          cancelStart = clock.after(wait, maybeStart);
          return;
        }
      }
    }
    release();
  }

  function watchBoundary() {
    cancelPause?.();
    if (!extraPause || audioEnd === null || ready === units.length) return;
    cancelPause = clock.after(Math.max(0, audioEnd - clock.now() - PAUSE_CHECK_S), () => {
      const timeLeft = audioEnd - clock.now();
      const rendering = remaining[ready] > 0;
      const level = LEVEL_S * units[ready].parts.length;
      const elapsed = clock.now() - (rendering ? lastGenerated : Math.max(lastReady, generatedAt[ready] ?? 0));
      const expected = rendering ? remaining[ready] * prediction() : level;
      // An overdue render has no reliable finish estimate. Use the remaining allowance.
      const shortfall = expected - elapsed + (rendering ? level : 0) + PLAYER_MARGIN_S - timeLeft;
      const pause = elapsed >= expected ? extraPause : Math.min(extraPause, Math.max(0, Math.ceil(shortfall * 1000)));
      if (pause > 0) {
        push(pause);
        audioEnd += pause / 1000;
        extraPause -= pause;
      }
    });
  }

  function release() {
    if (audioEnd === null) {
      audioEnd = clock.now() + ahead;
      for (const value of held.splice(0)) push(value);
    }
    watchBoundary();
  }

  return {
    generated(i, text, seconds) {
      remaining[i] -= text.length;
      lastGenerated = clock.now();
      if (!remaining[i]) generatedAt[i] = lastGenerated;
      if (text.length >= 20) {
        rates.push(seconds / text.length);
        if (rates.length > 3) rates.shift();
      }
      maybeStart();
    },
    ready(value, seconds) {
      const { text, pause } = units[ready];
      if (ready > 0) {
        spokenChars += text.length;
        spokenSeconds += seconds;
      }
      ready++;
      lastReady = clock.now();
      const values = pause ? [value, pause] : [value];
      const duration = seconds + pause / 1000;
      if (audioEnd === null) {
        held.push(...values);
        ahead += duration;
        maybeStart();
      } else {
        audioEnd = Math.max(audioEnd, clock.now()) + duration;
        for (const item of values) push(item);
        watchBoundary();
      }
    },
    finish() {
      if (held.length) release();
      cancelStart?.();
      cancelPause?.();
    },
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
  const lead = opening(o);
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
      if (files.length > 1) await concatClips(files, file, { joinClauses: true });
      const leveled = join(tmp, `${i}.wav`);
      await levelClip(file, leveled);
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
      });
    }
    await chain;
    const msg = join(tmp, "message.wav");
    await concatClips(raw.slice(1), msg);
    mkdirSync(dirname(out), { recursive: true });
    const clip = join(tmp, "clip.mp3");
    await joinClipsAsync(raw[0], msg, clip, { local: true });
    renameSync(msg, join(dir, `${msgKey}.wav`));
    renameSync(clip, out);
  } finally {
    await chain.catch(() => {});
    timing.finish();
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
