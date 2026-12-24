// Shared logic for heads-up: config + guardrails, alert history, volume
// safety and playback. Used by the MCP server, the settings page and the CLI.
// config.json and state.json are re-read on every call, so edits apply at once
// to every running Claude session. Everything the OS does (playback, volume, the
// detectors, locations) comes from platform/, so these rules are the same on
// macOS, Linux and Windows.

import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DATA, ROOT, claudeAppData } from "./paths.mjs";
import * as platform from "./platform/index.mjs";
import { Skip, cleanMessage, compose, composeStream, costOf, recordable, recording, spentToday, streamable, voiceInfo } from "./speech.mjs";
import { HEADPHONE_TUNINGS, headphoneFilter, tunedFile } from "./sound.mjs";
import { cleanTitle, SAY_LEVELS, sayLine } from "./say.mjs";
import { withFileLock, writeJson } from "./storage.mjs";
import { cachedSegment, pcmOf, pcmSeconds, segKey, silence, wavOf } from "./tts.mjs";

import { ConfigValueError, FALLBACK_VOICE, GREETING, STATUSES, TEMPLATES, builtinVoices, loadConfig, resolve as choose } from "./config.mjs";

export { DATA, ROOT, HEADPHONE_TUNINGS, SAY_LEVELS };
export { AGENT_INSTRUCTIONS_MAX, CHIMES, HARD_CAP, DEFAULTS, GREETING, STATUSES, TEMPLATES, builtinVoices, configProblem, libraryVoiceId, loadConfig, normalize, resolve as resolveChoices, saveConfig, updateConfig } from "./config.mjs";
export const { words: PLATFORM_WORDS, getVolume, outputDevice, currentNetworks, idleSeconds, mediaInUse, focusReadable, activeFocus } = platform;
const STATE = join(DATA, "state.json");
const VOICES = join(ROOT, "voices");
// The sound file of a chime: "system" is the computer's own, the rest ship in assets/chimes.
export const chimeFile = (name) => name === "off" ? null
  : name === "system" ? platform.chimes.find(existsSync) ?? null : join(ROOT, "assets", "chimes", `${name}.mp3`);
// What the MCP server adds to its instructions and the tool description, so every agent reads the
// user's instructions when a session starts. Empty when there are none.
export const agentInstructions = (c) =>
  c.agent_instructions
    ? "The user's own instructions for these alerts, from their Heads-up settings. Follow them when you decide whether to " +
      "call notify_user and what to say; where they differ from the general guidance, theirs win:\n" + c.agent_instructions
    : "";

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

// Every voice the user can pick: the built-in ones, then library voices they added.
export const listVoices = (c = null) => [...builtinVoices(), ...(c?.custom_voices ?? []).map((v) => v.id)];

export const findClip = (voice, status) =>
  ["mp3", "wav", "m4a", "aiff"].map((ext) => join(VOICES, voice, `${status}.${ext}`)).find(existsSync);
export const clipFor = (voice, status) => findClip(voice, status) ?? findClip(FALLBACK_VOICE, status);

export function currentLocation(c = loadConfig(), nets = currentNetworks()) {
  const match = c.locations.find((l) => nets.some((n) => n.mac === l.mac));
  return { networks: nets, location: match?.name ?? null };
}

export function loadHistory() {
  const history = readJson(STATE, null)?.history;
  return Array.isArray(history) ? history : [];
}

function updateHistory(change, until = Date.now() + 30_000) {
  try { withFileLock(`${STATE}.lock`, () => writeJson(STATE, { history: change(loadHistory()) }), 0); }
  catch (e) {
    if (e.code === "EBUSY" && Date.now() < until) return sleep(35).then(() => updateHistory(change, until));
  }
}

function record(entry) {
  const row = { t: new Date().toISOString(), ...entry };
  return updateHistory((history) => {
    const index = history.findIndex((h) => !h?.t || h.t <= row.t);
    history.splice(index < 0 ? history.length : index, 0, row);
    return history.slice(0, 100);
  });
}

function inQuietHours({ start, end }, now = new Date()) {
  const mins = now.getHours() * 60 + now.getMinutes();
  const [s, e] = [start, end].map((t) => t.split(":").reduce((h, m) => h * 60 + Number(m)));
  return s <= e ? mins >= s && mins < e : mins >= s || mins < e; // window may cross midnight
}

const DAY_OF = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// A quiet_times window. One that ends at or before its start runs into the next day, and
// belongs to the day it starts.
function inWindow({ days, start, end }, now) {
  const mins = now.getHours() * 60 + now.getMinutes();
  const [s, e] = [start, end].map((t) => t.split(":").reduce((h, m) => h * 60 + Number(m)));
  const today = days.includes(DAY_OF[now.getDay()]);
  if (s < e) return today && mins >= s && mins < e;
  return (today && mins >= s) || (mins < e && days.includes(DAY_OF[(now.getDay() + 6) % 7]));
}

const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// What the call and Focus detectors can see right now.
export const probeDetectors = () => ({ media: mediaInUse(), helper: platform.callsReady(), focus: focusReadable() });

// Switched-on detectors that can't work right now, as sentences. Empty when all is well.
// Without this, a missing helper or unreadable Focus setting just means alerts play during calls.
export function detectorProblems(c = loadConfig(), probe = probeDetectors()) {
  const problems = [];
  if ((c.calls.mic || c.calls.camera) && !probe.media) {
    problems.push(probe.helper ? "Call detection isn't working: the mic and camera check didn't answer." : `Call detection is off: ${platform.callsSetup}`);
  }
  if (c.calls.focus && !probe.focus) problems.push(`${platform.words.focus} detection isn't working: ${platform.focusUnreadable}`);
  return problems;
}

// The reason an alert is skipped while Focus (macOS) or Do Not Disturb (Linux, Windows) is on.
export const focusReason = (name) => (name === platform.words.focus ? `${name} is on` : `${platform.words.focus} is on (${name})`);

export const popupBlocked = (c, project) => platform.screenLocked?.() || blockedReason(null, c, Date.now(), project);

// Returns null if the alert may play, otherwise the reason it is blocked.
export function blockedReason(status, c = loadConfig(), now = Date.now(), project = null) {
  if (status !== null) {
    if (process.env.HEADS_UP_DISABLED === "1") return "disabled by HEADS_UP_DISABLED=1";
    if (!c.enabled) return "voice alerts are switched off";
    if (process.env.HEADS_UP_ASSUME_AUDIO !== "1" && !platform.audioReady()) return "no sound output on this machine (a remote or headless session)";
  }
  const mutedUntil = Math.max(Date.parse(c.muted_until) || 0, Date.parse(quietEnd(now)) || 0);
  if (mutedUntil > now) return `muted until ${hhmm(mutedUntil)}`;
  const { enabled, quiet_times } = choose(c, { alert: status, project });
  if (!enabled.value && (status !== null || enabled.from === "project")) {
    if (enabled.from === "project") return "this project is switched off";
    return `the "${status}" alert is switched off${enabled.from === "project alert" ? " for this project" : ""}`;
  }
  if (c.quiet_hours.enabled && inQuietHours(c.quiet_hours, new Date(now))) return `quiet hours (${c.quiet_hours.start}–${c.quiet_hours.end})`;
  const quiet = quiet_times.value.find((w) => inWindow(w, new Date(now)));
  if (quiet) return `quiet time (${quiet.start}–${quiet.end})`;
  if (c.location_lock) {
    if (!c.locations.length) return "location lock is on but no locations are saved";
    if (!currentLocation(c).location) return "not at a saved location";
  }
  if (c.calls.focus) {
    const focus = activeFocus(new Date(now));
    if (focus) return focusReason(focus);
  }
  if (c.calls.mic || c.calls.camera) {
    const m = mediaInUse();
    if (m && c.calls.camera && m.camera) return "you're on a call (camera in use)";
    if (m && c.calls.mic && m.mic) return "you're on a call (microphone in use)";
  }
  if (status === null) return null;
  if (c.away.enabled) {
    const idle = idleSeconds();
    if (idle !== null && idle < c.away.idle_seconds) return `you're at the keyboard (active ${Math.round(idle)}s ago)`;
  }
  const played = loadHistory().filter((h) => h.result === "played").map((h) => Date.parse(h.t));
  if (played[0] && now - played[0] < c.cooldown_seconds * 1000) return `cooldown (${c.cooldown_seconds}s between alerts)`;
  if (played.filter((t) => now - t < 3600_000).length >= c.max_per_hour) return `hourly limit reached (${c.max_per_hour}/hour)`;
  return null;
}

// Only a number and a boolean ever reach the OS, even from a tampered lock file.
const clamp = (n, lo, hi, fallback) => (Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : fallback);
const setVolume = (vol, muted) => platform.setVolume(clamp(vol, 0, 100, 0), muted === undefined ? undefined : muted === true);

// Returns the volume to use during the alert, or null to leave it alone.
export function alertVolume({ vol, muted }, limits, requested) {
  if (requested !== undefined) return Math.min(requested, limits.cap);
  if (muted || vol < limits.floor) return limits.target;
  if (vol > limits.cap) return limits.cap;
  return null;
}

// Shared per account (Mac helper uses ~/.headsup-playback, independent of HEADS_UP_HOME).
// playing.lock is JSON {pid, id?, before?, speaking?}; stop.json is JSON {id, t: Unix ms, quietUntil: ISO string|null}.
// <pid>_<stop id>_<uuid>.pending are empty files for queued/rendering alerts; id names the active one.
const accountHome = (() => { try { return userInfo().homedir; } catch { return ""; } })();
const RUNTIME = (() => {
  const path = process.env.HEADS_UP_RUNTIME || (accountHome && join(accountHome, ".headsup-playback"));
  try { return path && join(realpathSync(dirname(path)), basename(path)); } catch { return ""; }
})();
const stopFile = (dir) => join(dir, "stop.json");
const playbackLock = (dir) => join(dir, "playing.lock");
const owned = (s) => s.isDirectory() && (!process.getuid || (s.uid === process.getuid() &&
  !(s.mode & 0o002) && (!(s.mode & 0o020) || platform.privateGroup?.(s.gid))));
function trustedParent(path) {
  if (!process.getuid) return true;
  for (;;) {
    const s = statSync(path), parent = dirname(path);
    if (!owned(s) && !(s.uid === 0 && (!(s.mode & 0o022) || (s.mode & 0o1000)))) return false;
    if (parent === path) return true;
    path = parent;
  }
}
function localDir() {
  try {
    const dir = realpathSync(DATA);
    accessSync(dir, constants.W_OK | constants.X_OK);
    return owned(statSync(dir)) ? dir : null;
  } catch { return null; }
}
function playDir() {
  try {
    if (RUNTIME && trustedParent(dirname(RUNTIME))) {
      if (!existsSync(RUNTIME)) try { mkdirSync(RUNTIME, { mode: 0o700 }); } catch (e) { if (e.code !== "EEXIST") throw e; }
      const dir = lstatSync(RUNTIME);
      accessSync(RUNTIME, constants.W_OK | constants.X_OK);
      if (owned(dir) && (!process.getuid || (dir.mode & 0o777) === 0o700)) return RUNTIME;
    }
  } catch {}
  return localDir();
}
export function playbackPath(dir = playDir()) { return dir ? playbackLock(dir) : null; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

export async function withPlayLock(fn, { waitMs = 180_000, cancelled, id, dir = playDir() } = {}) {
  if (!dir) return fn(() => {});
  const owner = { pid: process.pid, id }, lock = playbackLock(dir);
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (cancelled?.()) return "you pressed Stop";
    try {
      const acquired = withFileLock(`${lock}.guard`, () => {
        const stat = lstatSync(lock, { throwIfNoEntry: false });
        const held = stat?.isFile() ? readJson(lock, null) : null;
        if (held ? alive(held.pid) : stat && Date.now() - stat.mtimeMs < 2000) return false;
        if (stat) rmSync(lock, { force: true });
        writeJson(lock, owner, (tmp, dest) => {
          try { linkSync(tmp, dest); }
          catch (e) {
            if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(e.code)) throw e;
            writeFileSync(dest, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
          }
          rmSync(tmp);
        });
        return held?.before ?? true;
      });
      if (acquired) {
        if (acquired !== true) await setVolume(acquired.vol, acquired.muted).catch(() => {});
        break;
      }
    } catch (e) {
      if (["EACCES", "ENOENT", "ENOTDIR", "ENOSPC", "EPERM", "EROFS"].includes(e.code)) return fn(() => {});
      if (!["EEXIST", "EBUSY"].includes(e.code)) throw e;
    }
    if (Date.now() > deadline) throw new Error("another alert is still playing");
    await sleep(200);
  }
  try {
    return await fn((before, speaking) => {
      try { writeJson(lock, { ...owner, before, speaking }); } catch {}
    });
  } finally {
    try { rmSync(lock, { force: true }); } catch {}
  }
}

let stopCurrent = null;

const stopState = (dir = playDir()) => dir ? readJson(stopFile(dir), null) : null;
const stopId = (marker) => typeof marker?.id === "string" && /^[a-f0-9-]{36}$/.test(marker.id)
  ? marker.id : Number.isFinite(marker?.t) ? String(marker.t) : "initial";
export const quietEnd = (now = Date.now(), stop = stopState()) => Date.parse(stop?.quietUntil) > now ? stop.quietUntil : null;
const quietMessage = (until) => `Quiet until ${new Date(until).toLocaleString()}. Run headsup unmute to resume.`;
export function resumePlayback() {
  const dir = playDir();
  if (dir) withFileLock(`${stopFile(dir)}.lock`, () => {
    const last = stopState(dir);
    if (last) writeJson(stopFile(dir), { ...last, pressed: null, quietUntil: null });
  });
}

export function stopPlaying({ quiet = false, minutes } = {}) {
  const pressed = Date.now();
  if (typeof quiet !== "boolean" || (minutes !== undefined && (!quiet || !Number.isInteger(minutes) || minutes < 1 || minutes > 240)))
    throw new ConfigValueError("Stop with quiet needs a whole number from 1 to 240 minutes.");
  const dir = playDir();
  if (!dir) throw new Error("The playback folders are unavailable or aren't private.");
  const { quietUntil, duration, player, stopped, dropped } = withFileLock(`${stopFile(dir)}.lock`, () => {
    const last = stopState(dir), t = Date.now(), duration = loadConfig().stop.quiet_minutes;
    const gap = last?.pressed == null ? Infinity : pressed - last.pressed;
    let quietUntil = quietEnd(t, last);
    if (!quiet && Math.abs(gap) < 1000 / 3) return { quietUntil, duration, stopped: false, dropped: 0 };
    const amount = quiet || (gap >= 0 && gap <= 10_000) ? minutes ?? duration : 0;
    if (amount > 0) quietUntil = new Date(Math.max(Date.parse(quietUntil) || 0, t + amount * 60_000)).toISOString();
    const local = localDir(), player = activePlayer(dir), legacy = dir === local ? player : activePlayer(local);
    const stopped = (player?.speaking && player.id?.split("_")[1] === stopId(last)) ||
      (!legacy?.id && legacy?.started > (stopState(local)?.t ?? 0));
    const dropped = waitingCount(dir, player, last);
    writeJson(stopFile(dir), { id: randomUUID(), t, pressed, quietUntil });
    if (local && dir !== local) try { writeJson(stopFile(local), { t }); } catch {}
    return { quietUntil, duration, player, stopped: Boolean(stopped), dropped };
  });
  if (player?.pid === process.pid) stopCurrent?.();
  const cleared = dropped ? `Dropped ${dropped} waiting or recording ${dropped === 1 ? "alert" : "alerts"}.` : "";
  const action = [stopped ? "Stopped the alert." : "", cleared].filter(Boolean).join(" ") || "No alerts to stop.";
  const next = duration ? `Press Stop again within 10 seconds to stay quiet for ${duration} ${duration === 1 ? "minute" : "minutes"}.` : "Quiet time after a second Stop is off.";
  return { stopped, dropped, quietUntil, message: `${action} ${quietUntil ? quietMessage(quietUntil) : next}${dir === RUNTIME ? "" : " Stop reached this settings folder only."}` };
}

const activePlayer = (dir = playDir()) => {
  try {
    const file = dir && playbackLock(dir), stat = file && lstatSync(file, { throwIfNoEntry: false });
    const held = stat?.isFile() && readJson(file, null);
    return alive(held?.pid) ? { ...held, started: stat.mtimeMs } : null;
  } catch { return null; }
};
const speaks = (player) => Boolean(player && (player.speaking || !player.id));
export const isPlaying = () => speaks(activePlayer()) || speaks(activePlayer(localDir()));

function waitingCount(dir, player, stop) {
  let waiting = 0;
  const generation = stopId(stop);
  try {
    for (const { name } of dir ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()) : []) {
      if (!name.endsWith(".pending") || (player?.speaking && name === player.id)) continue;
      const [pid, marker] = name.split("_");
      if (Number(pid) > 0 && alive(Number(pid))) waiting += Number(marker === generation);
      else try { rmSync(join(dir, name), { force: true }); } catch {}
    }
  } catch { /* The shared folder can disappear. */ }
  return waiting;
}

export function playbackState() {
  const dir = playDir(), player = activePlayer(dir), stop = stopState(dir);
  return { playing: speaks(player) || speaks(activePlayer(localDir())), waiting: waitingCount(dir, player, stop), quietUntil: quietEnd(Date.now(), stop) };
}

// The mic or camera opening while an alert speaks (dictation, a call): stop at once.
function watchCalls(c, stop) {
  if (!(c.calls.mic || c.calls.camera)) return () => {};
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const m = mediaInUse();
      if (!m) return; // detector unavailable: the start-of-alert check already reported it
      if (c.calls.camera && m.camera) stop("the camera came on");
      else if (c.calls.mic && m.mic) stop("the microphone came on");
    } catch {
      // detector unavailable: the start-of-alert check already reported it
    } finally {
      busy = false;
    }
  }, 700);
  return () => clearInterval(timer);
}

// items: clip paths (or { file, chime }) and pauses (ms), played in order; an async iterable
// when a long line is still being made. Resolves to null, or to why it was stopped.
// tune ("headphones" | "speakers"): test-only tone override (only with force); volume caps
// always follow the real output device.
const play = (items, c, requested, { cancelled, force = false, tune = null, id, dir, chosen = {} }) =>
  withPlayLock(async (remember) => {
    if (cancelled()) return "you pressed Stop";
    let before = null;
    let child = null;
    let why = null;
    let wake = null;
    let speaking = false;
    const markSpeaking = () => {
      if (speaking) return;
      speaking = true;
      remember(before, true);
    };
    const stop = (reason) => {
      why ??= reason;
      child?.abort();
      wake?.();
    };
    stopCurrent = () => { if (!why && cancelled()) stop("you pressed Stop"); return why; };
    let keyStart, endKeys;
    const startKeys = () => {
      if (dir && !keyStart && !why && c.stop.shortcut !== "off" && platform.stopKeys)
        keyStart = setImmediate(() => { if (!why) endKeys = platform.stopKeys(c.stop.shortcut, playbackPath(dir)); });
    };
    const unwatch = force ? () => {} : watchCalls(c, stop);
    // The marker works even when the player started from another plugin copy or settings folder.
    const stopPoll = setInterval(stopCurrent, 300);
    try {
      // Detect the output device once per alert (needed for headphone tuning even when
      // volume.auto is off). Volume caps always follow the real device, never the override.
      const needVol = c.volume.auto || requested !== undefined || Object.values(chosen).some((v) => v !== null);
      const override = force && (tune === "headphones" || tune === "speakers") ? tune : null;
      const needDevice = needVol || (c.sound.headphones !== "off" && !override);
      const [current, device] = await Promise.all([
        needVol ? getVolume().catch(() => null) : null,
        needDevice ? outputDevice().catch(() => ({ name: "unknown", headphones: true })) : null,
      ]);
      if (stopCurrent()) return why;
      const realHeadphones = device ? device.headphones : true;
      // A volume the user set for this alert or project beats the agent's.
      const kind = realHeadphones ? "headphones" : "speakers";
      const asked = chosen[kind] ?? requested;
      if (current && (c.volume.auto || asked !== undefined)) {
        const vol = alertVolume(current, c.volume[kind], asked);
        if (vol !== null) {
          const restore = { ...current, set: vol };
          remember(restore);
          if (stopCurrent()) return why;
          before = restore;
          await setVolume(vol, false);
        }
      }
      const tuning = (override ? override === "headphones" : realHeadphones) ? c.sound.headphones : "off";
      // One file, softened for earphones. A clip that won't play doesn't stop the rest; a softened
      // copy that won't play (a player that can't read WAV) is played as it was.
      const playFile = async (file, opts) => {
        const target = tuning === "off" ? file : await tunedFile(file, tuning, { ...opts, signal: child.signal });
        for (const f of new Set([target, file])) {
          if (stopCurrent() || !f) return;
          markSpeaking();
          if (stopCurrent()) return;
          const playing = platform.play(f, child.signal);
          startKeys();
          if (await playing.then(() => true, () => false)) return;
        }
      };
      // Stop must not wait for the next sentence of a long line to be made.
      const it = items[Symbol.asyncIterator]();
      const halted = new Promise((ok) => (wake = ok));
      // A long line's pieces (WAVs and pauses) as they're made: through one player where
      // the platform has one, so there's no gap between sentences; else what's ready is
      // joined into one file, so a slow computer pays a player's start-up as rarely as it can.
      const playPieces = async (pieces) => {
        if (stopCurrent()) return;
        const pi = pieces[Symbol.asyncIterator]();
        child = new AbortController();
        const out = platform.playStream(child.signal, headphoneFilter(tuning));
        let written = 0; // seconds handed to the player
        let began = 0;
        // If the next sentence is late, keep the player fed with silence: a player left
        // with nothing to play can drop what comes after.
        const keep = out && setInterval(() => {
          if (!stopCurrent() && began && written - (Date.now() - began) / 1000 < 0.35) (out.write(silence(200)), (written += 0.2));
        }, 100);
        try {
          while (!why) {
            const next = await Promise.race([pi.next(), halted]);
            if (stopCurrent() || !next || next.done) break;
            const batch = [next.value, ...pieces.drain()];
            const pcm = batch.map((x) => (typeof x === "number" ? silence(x) : pcmOf(readFileSync(x))));
            if (out && !out.failed && pcm.every(Boolean)) {
              const all = Buffer.concat(pcm);
              markSpeaking();
              if (stopCurrent()) break;
              out.write(all);
              startKeys();
              began ||= Date.now();
              written += pcmSeconds(all);
              continue;
            }
            if (pcm.every(Boolean)) {
              const f = join(DATA, "cache", "stream", `batch-${process.pid}-${Date.now()}.wav`);
              writeFileSync(f, wavOf(Buffer.concat(pcm)));
              await playFile(f);
              rmSync(f, { force: true });
            } else for (const x of batch) await (typeof x === "number" ? Promise.race([sleep(x), halted]) : playFile(x));
          }
          if (out && !stopCurrent()) await Promise.race([out.end(), halted]);
        } finally {
          clearInterval(keep);
          if (why) pi.return?.().catch(() => {});
          child?.abort();
          child = null;
        }
      };
      while (!why) {
        const next = await Promise.race([it.next(), halted]);
        if (stopCurrent() || !next || next.done) break;
        const item = next.value;
        if (typeof item === "number") await Promise.race([sleep(item), halted]);
        else if (item?.pieces) await playPieces(item.pieces);
        else {
          child = new AbortController();
          await playFile(item.file ?? item, { chime: item.chime });
          child = null;
        }
      }
      if (why) it.return?.().catch(() => {});
      return why;
    } finally {
      clearImmediate(keyStart);
      endKeys?.();
      unwatch();
      clearInterval(stopPoll);
      stopCurrent = null;
      if (before) {
        // Put the volume back, unless the user changed it while the alert played. Turning a
        // quieted alert up never leaves the computer quieter than it was.
        const now = await getVolume().catch(() => null);
        const same = now && !now.muted && Math.abs(now.vol - before.set) <= 3;
        const louder = now && !now.muted && !before.muted && now.vol > before.set && now.vol < before.vol;
        if (!now || same || louder) await setVolume(before.vol, before.muted).catch(() => {});
      }
    }
  }, { id, cancelled, dir });

// What one alert plays: the chime, then the clip (or a long line's pieces as they're
// made), repeated with 300 ms between.
async function* sequence(p, times, bell) {
  if (bell) yield* [{ file: bell, chime: true }, 300];
  let file = p.file;
  if (p.stream) {
    yield { pieces: p.stream };
    file = await p.done.catch(() => null); // the whole line, for repeats
    if (!file) yield p.rescue; // it broke off partway: the stock line still says what's needed
  } else yield file;
  for (; file && times > 1; times--) yield* [300, file];
}

// Pieces handed from the recorder to the player as they're made: push() adds one, end()
// says there are no more, and iterating waits for each.
function feed() {
  const items = [];
  let ended = false;
  let wake = null;
  return {
    used: false,
    push(x) {
      items.push(x);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    // Everything already made, without waiting.
    drain: () => items.splice(0),
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (items.length) yield items.shift();
        else if (ended) return;
        else await new Promise((ok) => (wake = ok));
      }
    },
  };
}

// Project names: "Hello from Kosh. I need your review."
const SEGMENTS = join(DATA, "segments");
const MAX_NEW_NAMES_PER_DAY = 20; // spending guard: new names synthesized per day
const GENERIC_DIRS = /^(scratch|scratchpad|tmp|temp|downloads|desktop|documents|dev|code|projects|src|repos)([-_].*)?$/i;
const ACRONYMS = new Set(["ai", "api", "ui", "ux", "ocr", "mcp", "cli", "sdk", "db", "ios", "css", "html", "seo", "llm", "pdf", "crm", "cms"]);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// The title of the chat an alert comes from, as the user sees it, so they can find the
// one that needs them. The Claude app keeps one file per Code session, named by the
// CLAUDE_CODE_HOST_SESSION_ID it gives the session's processes; plain Claude Code keeps
// a /rename title in the session's transcript. A file whose cliSessionId isn't this
// session (a `claude -p` run started inside another session) doesn't count. Null if unknown
// or generic ("Remote Control session (from a project)").
const GENERIC_TITLE = /\(from a project\)$|^(new|untitled)( (session|chat|thread))?$/i;
const tidyTitle = (t) => {
  const s = typeof t === "string" ? t.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return s && !GENERIC_TITLE.test(s) ? s : null;
};
// The session an alert comes from, so the Stop hook can tell its own alerts from other sessions'.
export const sessionKey = (env = process.env) => env.CLAUDE_CODE_HOST_SESSION_ID || env.CLAUDE_CODE_SESSION_ID || null;

export function sessionTitle(env = process.env, sessionId = env.CLAUDE_CODE_SESSION_ID, home = homedir()) {
  const id = /^[\w-]{8,80}$/;
  try {
    const host = env.CLAUDE_CODE_HOST_SESSION_ID;
    if (host && id.test(host)) {
      const base = join(claudeAppData(process.platform, env, home), "claude-code-sessions");
      const [acct, org] = [env.CLAUDE_CODE_ACCOUNT_UUID, env.CLAUDE_CODE_ORGANIZATION_UUID];
      const dirs = acct && org && id.test(acct) && id.test(org) && existsSync(join(base, acct, org))
        ? [join(base, acct, org)]
        : readdirSync(base).flatMap((a) => readdirSync(join(base, a)).map((o) => join(base, a, o)));
      for (const d of dirs) {
        const file = [`${host}.json`, `local_${host}.json`].map((f) => join(d, f)).find((f) => existsSync(f));
        const s = file && readJson(file, null);
        if (s && (!sessionId || !s.cliSessionId || s.cliSessionId === sessionId)) return tidyTitle(s.title);
      }
    }
    if (sessionId && id.test(sessionId)) {
      const projects = join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects");
      for (const d of readdirSync(projects)) {
        const f = join(projects, d, `${sessionId}.jsonl`);
        const size = statSync(f, { throwIfNoEntry: false })?.size;
        if (!size || size > 50_000_000) continue;
        let title = null;
        for (const line of readFileSync(f, "utf8").split("\n")) {
          if (!line.includes('"custom-title"')) continue;
          try {
            title = JSON.parse(line).customTitle ?? title;
          } catch {}
        }
        return tidyTitle(title);
      }
    }
  } catch {
    // no title is fine; the alert still names the project
  }
  return null;
}

// Project for a working directory: the git repo's name (worktrees resolve to their
// main repo), else the folder name. Null for home, and for temp and scratch folders unless
// the user has given that name settings of its own.
export function projectFor(cwd) {
  if (!cwd || cwd === homedir()) return null;
  let name = basename(cwd);
  try {
    let dir = realpathSync(cwd);
    for (;;) {
      let git = join(dir, ".git");
      const marker = statSync(git, { throwIfNoEntry: false });
      if (marker) {
        if (marker.isFile() && marker.size < 8192) {
          const pointer = readFileSync(git, "utf8").match(/^gitdir: (.+)/)?.[1].trim();
          if (!pointer) break;
          git = resolve(dir, pointer);
        } else if (!marker.isDirectory()) break;
        const commonFile = join(git, "commondir");
        const commonInfo = statSync(commonFile, { throwIfNoEntry: false });
        const common = commonInfo?.isFile() && commonInfo.size < 8192 ? resolve(git, readFileSync(commonFile, "utf8").trim()) : git;
        if (basename(common) === ".git" && existsSync(join(common, "HEAD"))) name = basename(dirname(common));
        break;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // Missing or unreadable Git metadata: use the folder name.
  }
  return isProjectName(name) || hasChoices(name) ? name : null;
}
const hasChoices = (name) => { try { return Object.hasOwn(loadConfig().projects ?? {}, name); } catch { return false; } };

// False for names that aren't worth announcing (temp, scratch, generic, hash-like or dated folders).
export const isProjectName = (name) => Boolean(name) && !/[:$=]/.test(name) && !GENERIC_DIRS.test(name) && !/^[0-9a-f-]{16,}$/i.test(name) && !/^\d{4}-\d{2}(-\d{2})?\b/.test(name);

// How a project's name is spoken: the user's alias, else "brand-bakery-hub" -> "Brand Bakery Hub".
export function spokenName(project, c = loadConfig()) {
  if (Object.hasOwn(c.project_names.aliases, project)) return c.project_names.aliases[project];
  return project
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

// A generic folder that has settings of its own still isn't announced, unless it has an alias.
const worthSaying = (project, c) => isProjectName(project) || Object.hasOwn(c.project_names.aliases, project);
const namesProject = (project, c) => Boolean(project && c.project_names.enabled && !c.project_names.muted.includes(project) && worthSaying(project, c));
const nameId = (project) => `hello-from-${slug(project)}`;
const spoken = (text) => cleanMessage(text, Infinity);

// The words before an alert. The greeting for everything gets the project's name added
// (just the name when it's empty); a project's or alert's own greeting is said as written.
export function greetingFor(status, c, project) {
  const { value, from } = choose(c, { alert: status, project }).greeting;
  const named = from === "everything" && namesProject(project, c);
  const text = !named ? value : value ? `${value} from ${spokenName(project, c)}` : spokenName(project, c);
  return { greet: spoken(text), greetId: named ? nameId(project) : "greeting", named };
}

// Whether the greeting with this project is already recorded in this voice (no credits needed).
export function nameRecorded(voice, project, c = loadConfig(), status) {
  const { greet, greetId } = greetingFor(status, c, project);
  return Boolean(cachedSegment(join(SEGMENTS, voice), segKey(greetId, greet)));
}

function namesMadeToday() {
  const start = new Date().setHours(0, 0, 0, 0);
  let n = 0;
  if (!existsSync(SEGMENTS)) return 0;
  for (const v of readdirSync(SEGMENTS)) {
    const dir = join(SEGMENTS, v);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) if (f.startsWith("hello-from-") && statSync(join(dir, f)).mtimeMs >= start) n++;
  }
  return n;
}

// The alert's words: the user's own wording if they changed it, else the built-in line.
export const textFor = (status, c = loadConfig(), project = null) => choose(c, { alert: status, project }).words.value;

// The clip to play and the words in it: { file, line, live, note }. Tries what was asked for
// first (Claude's own message, a project name, edited wording, a library voice), then the
// same without the message, then without the project name, and finally the built-in track.
// Anything that needs recording uses the user's key and, unless force, the daily budget.
// The local voice needs neither, so it has no daily cap on new names either.
// note says why the first choice wasn't possible ("no ElevenLabs key").
// stream (a feed from alert): lets a long local line start playing after its first sentence;
// the result then has stream (the pieces) and done (the finished clip) instead of file.
// dry: work out the line without recording or playing anything; chars is then what the
// first choice still needs.
export async function prepare(voice, status, { project = null, message = null, force = false, kind = null, stream = null, signal, dry = false } = {}, c = loadConfig()) {
  const t = TEMPLATES.find((x) => x.id === status);
  const builtin = findClip(voice, status); // null for library voices
  const fallback = builtin ?? clipFor(voiceInfo(voice, c)?.fallback ?? FALLBACK_VOICE, status);
  const free = voiceInfo(voice, c)?.provider === "local";
  let note = null;
  // Best first: the chosen greeting (with the name, then without), then the built-in "Hello.".
  const greetings = [];
  const best = greetingFor(status, c, project);
  if (!best.named) greetings.push(best);
  else {
    if (free || nameRecorded(voice, project, c, status) || namesMadeToday() < MAX_NEW_NAMES_PER_DAY) greetings.push(best);
    else note = `the daily limit of ${MAX_NEW_NAMES_PER_DAY} new project names is reached`;
    greetings.push(greetingFor(status, c, null));
  }
  if (!greetings.some((g) => g.greet === GREETING)) greetings.push({ greet: GREETING, greetId: "greeting" });
  for (const g of greetings) if (g.greet === GREETING) g.greetTrack = builtin;
  const wording = textFor(status, c, project);
  const messages = [{ text: wording, msgId: status, msgTrack: wording === t.text ? builtin : null }];
  if (message && (c.live.enabled || force)) messages.unshift({ text: message, msgId: "live", fast: c.live.fast, live: true });
  else if (message) note = "live messages are switched off";
  // What the characters are logged as on the page: tests, Claude's lines, names, wording or new voices.
  const kindOf = (g, m) => kind ?? (force ? "test" : m.live ? "live" : g.greetId !== "greeting" ? "names" : builtin ? "wording" : "voices");
  const budget = force ? undefined : c.live.daily_chars;
  let chars;
  for (const m of messages) {
    for (const g of greetings) {
      signal?.throwIfAborted();
      const line = [g.greet, m.text].filter(Boolean).join(" ");
      if (g.greetTrack && m.msgTrack) return { file: builtin, line, live: false, note, ...(dry && { chars: chars ?? 0 }) };
      const o = { ...g, ...m, budget, kind: kindOf(g, m), signal };
      if (dry) {
        chars ??= recording(voice, c, o).cost;
        try {
          recordable(voice, c, o);
          return { line, live: Boolean(m.live), note, chars };
        } catch (e) {
          note ??= e.message;
          continue;
        }
      }
      if (stream && !stream.used && m.live && streamable(voice, c, o)) {
        stream.used = true; // one try: a failure falls back to the clips below
        let started;
        const first = new Promise((ok) => (started = ok));
        let playing = false;
        const done = composeStream(voice, c, o, (x) => ((playing = true), started(), stream.push(x))).finally(() => stream.end());
        done.catch(() => {}); // after playback started, sequence plays the stock line instead
        try {
          await Promise.race([first, done]);
          if (playing) return { stream, done, line, live: true, note, rescue: fallback };
        } catch (e) {
          note ??= `recording failed (${String(e.message).slice(0, 120)})`;
          continue;
        }
      }
      try {
        const file = await compose(voice, c, o);
        return { file, line, live: Boolean(m.live), note };
      } catch (e) {
        note ??= e instanceof Skip ? e.message : `recording failed (${String(e.message).slice(0, 120)})`;
      }
    }
  }
  return { file: fallback, line: STATUSES[status], live: false, note, ...(dry && { chars: chars ?? 0 }) };
}

// Characters needed to record these alerts in a voice ("Hello." + each line); 0 when
// they're built in or already recorded.
export function recordingCost(voice, c = loadConfig(), ids = Object.keys(STATUSES)) {
  const parts = ids.flatMap((id) => {
    const { greet, greetId } = greetingFor(id, c, null), text = textFor(id, c), track = findClip(voice, id);
    return [
      ...(greet ? [{ id: greetId, text: greet, track: greet === GREETING ? track : null }] : []),
      { id, text, track: text === TEMPLATES.find((t) => t.id === id).text ? track : null },
    ];
  });
  return costOf(voice, [...new Map(parts.map((p) => [`${p.id}\n${p.text}`, p])).values()]);
}

// Records these alerts in a voice now (a page action, so no daily budget). Returns the
// characters used and the first reason something couldn't be recorded.
export async function recordAlerts(voice, c = loadConfig(), ids = Object.keys(STATUSES), kind = "voices") {
  const before = recordingCost(voice, c, ids);
  let note = null;
  for (const id of ids) {
    const p = await prepare(voice, id, { force: true, kind }, c);
    if (p.note) {
      note = p.note;
      break;
    }
  }
  return { spent: before - recordingCost(voice, c, ids), note };
}

// Alerts are queued so overlapping calls never fight over the volume restore.
let queue = Promise.resolve();

// The words an agent's alert adds to the alert's own line: its where/need/why/more, or for
// the local voice the chat title or project. "" when there are none. Without live words only
// what the agent sent stays, for prepare() to play in a test or to say why it didn't.
function saidFor(c, status, voice, { project, title = null, where, need, why, more, message, detail, force = false, hook = false }) {
  const free = voiceInfo(voice, c)?.provider === "local";
  const level = force && SAY_LEVELS.includes(detail) ? detail : c.say.detail;
  const thread = cleanTitle(title);
  const knownProject = free && project && !greetingFor(status, c, project).named && !c.project_names.muted.includes(project) && worthSaying(project, c)
    ? spokenName(project, c) : "";
  const script = { detail: level, limit: maxChars(voice, c), place: c.say.place, title: thread };
  // The voice or live switch may have changed since the hook queued this alert.
  const said = !hook || (free && c.live.enabled) ? sayLine({ ...script, where, project: knownProject, need, why, more, message }) : "";
  // Keep the existing local title for stock hook alerts. A missing hook payload
  // falls back to the same status wording, even if a project is known.
  const fallbackProject = hook ? "" : knownProject;
  const placed = !said && c.live.enabled && c.say.place && free && (thread || fallbackProject)
    ? sayLine({ ...script, project: fallbackProject, message: textFor(status, c, project) }) : "";
  return { said: said || placed, thread, level };
}

const whyNot = (status, c, project, now, stop) => {
  const until = quietEnd(now, stop);
  return until ? quietMessage(until) : blockedReason(status, c, now, project);
};

// Where sound comes out and how loud, kept for 5 seconds: the page asks on every edit, and
// each look starts a system tool.
let output = { at: 0 };
function currentOutput() {
  if (Date.now() - output.at > 5000)
    output = { at: Date.now(), now: Promise.all([getVolume().catch(() => null), outputDevice().catch(() => ({ headphones: true }))]) };
  return output.now;
}

// What a paid voice still has to record for a line, and what is left of today's budget. Null for the free voice.
function paidRecording(voice, chars, c) {
  const { provider } = voiceInfo(voice, c) ?? {};
  return provider && provider !== "local" ? { provider, chars, left: Math.max(0, c.live.daily_chars - spentToday(provider)) } : null;
}

// The same for a test, which alert() below would record without asking.
export async function testRecording(status, { voice, project = null, ...opts }, c = loadConfig()) {
  const use = voice && listVoices(c).includes(voice) ? voice : choose(c, { alert: status, project }).voice.value;
  const message = saidFor(c, status, use, { ...opts, project }).said;
  const { chars } = await prepare(use, status, { project, message, force: true, dry: true }, c);
  return { voice: use, ...paidRecording(use, chars, c) };
}

// What an alert for this project would say right now and whether it would play, for the
// settings page. Records nothing and plays nothing.
// c: settings to try out before they're saved.
export async function preview(status, project = null, c = loadConfig()) {
  const now = Date.now(), fields = choose(c, { alert: status, project });
  const voice = fields.voice.value;
  const message = saidFor(c, status, voice, { project }).said;
  const { line, note, chars } = await prepare(voice, status, { project, message, dry: true }, c);
  const reason = whyNot(status, c, project, now, stopState());
  const [current, out] = await currentOutput();
  const device = out.headphones ? "headphones" : "speakers", asked = fields.volume[device].value ?? undefined;
  const set = current && (c.volume.auto || asked !== undefined) ? alertVolume(current, c.volume[device], asked) : null;
  return { alert: status, project, fields, line, note: note ?? null, plays: !reason, reason: reason ?? null, recording: paidRecording(voice, chars, c),
    output: { device, volume: set ?? current?.vol ?? null } };
}

// Checks guardrails, records the outcome and starts playback in the background.
// force=true (test buttons) skips the guardrails but never the volume caps.
// project: name to announce ("Hello from <project>."); message: Claude's own words to say
// instead of the alert's line (falls back to the line); meta: extra log fields.
// Returns at once; prepared resolves to what will actually play ({ line, live, note }).
// The longest line Claude may say in a voice: the local voice's own limit, else the paid one.
export const maxChars = (voice, c) => (voiceInfo(voice, c)?.provider === "local" ? c.local.max_chars : c.live.max_chars);

export function alert(status, { repeat = 1, volume, force = false, preview: previewing = false, since = Date.now(), source = "claude", app = "other", voice, project = null, title = null, where, need, why, more, message, detail, tune = null, meta = {} } = {}) {
  if (!Object.hasOwn(STATUSES, status)) return { ok: false, error: `Unknown status "${status}". Use one of: ${Object.keys(STATUSES).join(", ")}.` };
  const dir = playDir(), stop = stopState(dir);
  const c = loadConfig();
  const chosen = choose(c, { alert: status, project });
  const useVoice = voice && listVoices(c).includes(voice) ? voice : chosen.voice.value;
  if (!clipFor(voiceInfo(useVoice, c)?.fallback ?? useVoice, status)) return { ok: false, error: `Voice "${useVoice}" has no clip for "${status}".` };
  const { said, thread, level } = saidFor(c, status, useVoice, { project, title, where, need, why, more, message, detail, force, hook: source.startsWith("hook:") });
  const now = Date.now(), until = previewing ? null : quietEnd(now, stop);
  const reason = until ? quietMessage(until) : (stop?.t > since && stop.t <= now) ? "you pressed Stop"
    : process.env.HEADS_UP_DISABLED === "1" ? "disabled by HEADS_UP_DISABLED=1" : force ? null : blockedReason(status, c, now, project);
  // Record before synthesis so Stop can see that notify_user already alerted.
  const id = reason ? undefined : randomUUID();
  const row = { status, source, app, voice: useVoice, ...(project && { project }), ...(thread && { thread }), ...meta, detail: level };
  const ticket = `${process.pid}_${stopId(stop)}_${id}.pending`;
  try { if (id && dir) writeFileSync(join(dir, ticket), "", { flag: "wx", mode: 0o600 }); } catch {}
  const logged = record({ ...row, ...(said && { message: said }), ...(id && { id }), result: reason ? "skipped" : "played", ...(reason && { reason }) });
  if (reason) return { ok: true, played: false, reason, done: logged };
  const cancelled = () => {
    const current = playDir(), marker = stopState(current), now = Date.now();
    return (current === dir ? marker && stopId(marker) !== stopId(stop) : marker?.t > since && marker.t <= now) ||
      (!previewing && quietEnd(now, marker));
  };
  const vol = Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : undefined;
  const times = Math.max(chosen.repeat.value, clamp(repeat, 1, 3, 1));
  // Recording starts now, in parallel with any alert still playing; playback waits its turn.
  const stream = feed(), render = new AbortController();
  const recording = prepare(useVoice, status, { project, message: said, force, stream, signal: render.signal }, c).catch((e) => ({
    file: clipFor(FALLBACK_VOICE, status),
    line: STATUSES[status],
    live: false,
    note: e.message,
  }));
  let poll;
  const stopped = new Promise((ok) => {
    poll = setInterval(() => {
      if (cancelled()) { ok({ stopped: "you pressed Stop" }); render.abort(); }
    }, 300);
  });
  let described, stoppedLog;
  const prepared = Promise.race([recording, stopped]).then((p) => {
    if (!p.stream) clearInterval(poll);
    if (p.stopped) return p;
    const describe = () => updateHistory((history) => {
      const entry = history.find((h) => h?.id === id);
      if (entry) { entry.message = p.line; delete entry.id; }
      return history;
    });
    described = logged ? logged.then(describe) : describe();
    return p;
  });
  queue = queue
    .then(async () => {
      const p = await prepared;
      const bell = chimeFile(chosen.chime.value);
      const own = { speakers: chosen.volume.speakers.value, headphones: chosen.volume.headphones.value };
      const stopped = p.stopped ?? await play(sequence(p, times, bell), c, vol, { cancelled, force, tune, id: ticket, dir, chosen: own });
      if (stopped) stoppedLog = record({ status, source, app, voice: useVoice, ...(project && { project }), result: "stopped", reason: stopped });
    })
    .catch((e) => process.stderr.write(`heads-up: ${e.message}\n`))
    .finally(() => {
      clearInterval(poll);
      if (cancelled()) render.abort();
      try { if (dir) rmSync(join(dir, ticket), { force: true }); } catch {}
    });
  const line = [greetingFor(status, c, project).greet, said && (c.live.enabled || force) ? said : chosen.words.value].filter(Boolean).join(" ");
  return { ok: true, played: true, line, prepared, done: queue.then(() => Promise.all([described ?? logged, stoppedLog])) };
}
