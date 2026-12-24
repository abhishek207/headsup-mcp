#!/usr/bin/env node
// Local settings page for heads-up: http://127.0.0.1:4777
// Started by `headsup settings`; shuts itself down after 30 idle minutes.

import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BANNED, CHIMES, ConfigValueError, DEFAULTS, inspectConfig, normalize, patchConfig, resetSetting, setOverrides } from "./config.mjs";
import { AGENT_INSTRUCTIONS_MAX, GREETING, HARD_CAP, PLATFORM_WORDS, ROOT, SAY_LEVELS, TEMPLATES, activeFocus, agentInstructions, alert, blockedReason, builtinVoices, chimeFile, clipFor, currentLocation, detectorProblems, findClip, getVolume, greetingFor, idleSeconds, isProjectName, libraryVoiceId, listVoices, loadConfig, loadHistory, nameRecorded, outputDevice, playbackState, preview, probeDetectors, recordAlerts, recordingCost, resolveChoices, configProblem, updateConfig, resumePlayback, spokenName, stopPlaying, textFor } from "./core.mjs";
import { LOCAL_DIR, LOCAL_VOICES, MODELS, installLocal, installedModel, isModel, localReady, localStatus, removeLocal } from "./local.mjs";
import { MAC } from "./platform/common.mjs";
import { buildReport, formatIssueBody, isIssueUrl, issueUrl } from "./report.mjs";
import { composed, usageSummary, voiceInfo } from "./speech.mjs";
import { PROVIDERS, cachedSegment, checkKey, deleteKey, elevenUsage, keySource, providerVoices, saveKey, segKey, synth } from "./tts.mjs";
import { confirmPopup, mac, popupApproved, revokePopup, trayReady } from "./popup.mjs";
import { setTray, trayRunning } from "./tray.mjs";

let approvalPrompt;

export const PORT = Number(process.env.HEADS_UP_PORT) || 4777; // HEADS_UP_PORT: tests only
const IDLE_MS = 30 * 60 * 1000;
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(join(ROOT, file), "utf8"));
  } catch {
    return fallback;
  }
};

// ElevenLabs plan usage, refreshed at most every 5 minutes (it's a network call).
let account = { at: 0, value: null };
async function elevenAccount(fresh = false) {
  if (fresh || Date.now() - account.at > 5 * 60_000) account = { at: Date.now(), value: await elevenUsage() };
  return account.value;
}

function bannerFor({ recovery, problems }) {
  if (recovery || !problems.length) return recovery;
  return { message: problems.map((p) => `${p.name}: ${p.message}`).join(" "), problems, using: null, kept: [] };
}

async function state() {
  const checked = inspectConfig();
  const { config } = checked, config_problem = bannerFor(checked);
  const playback = playbackState();
  if (playback.quietUntil && !(Date.parse(config.muted_until) > Date.parse(playback.quietUntil))) config.muted_until = playback.quietUntil;
  const approval = popupApproved(config);
  const keys = Object.fromEntries(PROVIDERS.map((p) => [p, keySource(p)]));
  const [volume, device] = await Promise.all([getVolume().catch(() => null), outputDevice()]);
  const probe = probeDetectors();
  // Overall state: ignore per-alert switches (shown separately) and away
  // detection (you're always at the keyboard while using this page).
  const allOn = Object.fromEntries(Object.keys(config.statuses).map((s) => [s, true]));
  const reason = blockedReason("completed", { ...config, statuses: allOn, alerts: undefined, away: { ...config.away, enabled: false } });
  return {
    config,
    // What every setting is until someone changes it, in the shape of config.
    defaults: DEFAULTS,
    popup: { mac: mac(), ready: trayReady(), approval, running: config.tray.enabled && trayRunning(),
      warning: config.answer.popup && !approval ? "Something changed your approval settings" : null },
    // What this OS calls things: "Mac" or "computer", "Focus" or "Do Not Disturb", "Keychain" or "keyring".
    words: PLATFORM_WORDS,
    voices: listVoices(),
    voiceInfo: readJson("voices.json", {}),
    templates: TEMPLATES,
    hardCap: HARD_CAP,
    chimes: CHIMES,
    // The names of the per-alert and per-project settings that are set, and what each one
    // would be without it.
    set: setOverrides(config).map((row) => row[0]),
    was: valuesBehind(config),
    here: currentLocation(config),
    // Cooldown is pacing between alerts, not a reason the page should look "silent".
    blocked: reason && !reason.startsWith("cooldown") ? reason : null,
    history: loadHistory().slice(0, 25),
    ...playback,
    volume,
    device,
    idle: idleSeconds(),
    media: probe.media,
    focus: activeFocus(),
    focusReadable: probe.focus,
    // Switched-on detectors that can't see anything (helper not built, Focus setting unreadable).
    detectorProblems: detectorProblems(config, probe),
    projects: projects(config),
    // Where each provider's key comes from; the key itself never leaves the server.
    keys,
    // The free local voice: downloaded or not, download progress, sizes.
    local: localStatus(),
    greeting: GREETING,
    // What recording costs: characters spent per provider (today, this month) and, for
    // ElevenLabs, the plan's own counter.
    usage: usageSummary(),
    account: { elevenlabs: keys.elevenlabs ? await elevenAccount() : null },
    // Characters still needed to record every alert in each voice (built-in voices: only edited lines).
    recordCost: Object.fromEntries(listVoices(config).map((v) => [v, recordingCost(v, config)])),
    // The user's instructions for agents, exactly as agents will read them.
    agents: { max: AGENT_INSTRUCTIONS_MAX, preview: agentInstructions(config) },
    config_problem,
  };
}

// What every alert and project setting stands in for: the value it would go back to on reset.
function valuesBehind(c) {
  return Object.fromEntries(setOverrides(c).map(([name, , , , , path]) => {
    const [top, id, next, inner] = path, both = next === "alerts";
    const alert = top === "alerts" ? id : both ? inner : undefined, project = top === "projects" ? id : undefined;
    const { [alert]: _, ...others } = (project ? c.projects[project].alerts : c.alerts) ?? {};
    const rest = project
      ? { ...c, projects: { ...c.projects, [project]: alert ? { ...c.projects[project], alerts: others } : {} } }
      : { ...c, alerts: others };
    const field = path.slice(both ? 4 : 2);
    return [name, field.reduce((o, key) => o[key], resolveChoices(rest, { alert, project })).value];
  }));
}

// Projects seen in the alert log, plus any with a saved alias, mute or choice of their own.
function projects(c) {
  const seen = [
    ...loadHistory().map((h) => h.project).filter(Boolean),
    ...Object.keys(c.project_names.aliases),
    ...c.project_names.muted,
  ].filter(isProjectName);
  return [...new Set([...seen, ...Object.keys(c.projects ?? {})])].sort((a, b) => a.localeCompare(b)).map((name) => ({
    name,
    spoken: spokenName(name, c),
    default_name: spokenName(name, { ...c, project_names: { ...c.project_names, aliases: {} } }),
    alias: c.project_names.aliases[name] ?? "",
    muted: c.project_names.muted.includes(name),
    enabled: c.projects?.[name]?.enabled !== false,
    recorded: nameRecorded(resolveChoices(c, { project: name }).voice.value, name, c),
  }));
}

// Project names and the model's own lines need a provider key or the local voice: without
// either they stay off, whatever the page sends, and removing the last one switches them off again.
const anyKey = () => PROVIDERS.some((p) => keySource(p)) || localReady();
const keyFeaturesOff = (c) => ({ ...c, project_names: { ...c.project_names, enabled: false }, live: { ...c.live, enabled: false } });

const httpError = (status, message) => Object.assign(new Error(message), { status });

const TEST_TUNES = ["headphones", "speakers"];
const TEST_PARTS = [
  ["where", 120],
  ["need", 240],
  ["why", 240],
  ["more", 400],
];
const capText = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);

// A project name from the page, matched exactly. Null when none is given.
const projectParam = (v) => {
  const name = capText(v, 80);
  if (BANNED.has(name)) throw httpError(400, "unknown project");
  return name;
};

export function parseTestBody(body) {
  if (body.detail !== undefined && body.detail !== null && !SAY_LEVELS.includes(body.detail)) {
    throw httpError(400, "unknown detail level");
  }
  if (body.tune !== undefined && body.tune !== null && !TEST_TUNES.includes(body.tune)) {
    throw httpError(400, "unknown sound target");
  }
  const status = body.status ?? body.alert;
  if (!TEMPLATES.some((t) => t.id === status)) throw httpError(400, "unknown status");
  const opts = {
    force: true,
    preview: body.preview !== false,
    source: "settings test",
    voice: typeof body.voice === "string" ? body.voice.slice(0, 80) : undefined,
    project: projectParam(body.project),
    message: capText(body.message, 2000),
  };
  for (const [key, max] of TEST_PARTS) {
    const value = capText(body[key], max);
    if (value) opts[key] = value;
  }
  if (body.detail != null) opts.detail = body.detail;
  if (body.tune != null) opts.tune = body.tune;
  return { status, opts };
}

// A JSON object from the request body (100 KB at most).
const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on("data", (c) => {
      bytes += c.length;
      if (bytes <= 1e5) return chunks.push(c);
      req.removeAllListeners("data").resume();
      reject(httpError(413, "request too large"));
    });
    req.on("error", reject);
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (body && typeof body === "object" && !Array.isArray(body)) resolve(body);
        else reject(httpError(400, "expected a JSON object"));
      } catch {
        reject(httpError(400, "invalid JSON"));
      }
    });
  });

// The page as one document: settings.html with its styles and its script put inline. Read on every
// request, so an edit shows on reload. Windows line ends go, because browsers drop them before they
// check a script's hash, and the page would then block its own script.
export const settingsPage = () => readFileSync(join(ROOT, "settings.html"), "utf8")
  .replace(/\/\* (settings-page\.(?:css|js)) \*\//g, (_, file) => readFileSync(join(ROOT, file), "utf8"))
  .replaceAll("\r\n", "\n");

// The page may run only its own two inline scripts (hashed from the file as served), talk only
// to this server, and never be framed by another site (clickjacking a key delete or a recording).
function pagePolicy(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  return [
    "default-src 'none'",
    `script-src ${scripts.join(" ")}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "media-src 'self' https:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

let idleTimer;
const resetIdle = () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => process.exit(0), IDLE_MS);
};

const server = createServer(async (req, res) => {
  resetIdle();
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "no-referrer");
  const json = (code, body) => {
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  // Only answer to localhost names (blocks DNS-rebinding) and JSON posts (blocks cross-site form posts).
  if (!ALLOWED_HOSTS.has(req.headers.host)) return json(403, { error: "forbidden host" });
  if (req.method === "POST") {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ""))) return json(403, { error: "forbidden origin" });
    if (String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") return json(415, { error: "json only" });
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  // Browsers say which site a request comes from: everything but the page itself must come
  // from the page (or be typed in), so other sites can't embed clips or trigger provider calls.
  const site = req.headers["sec-fetch-site"];
  if (url.pathname !== "/" && site && site !== "same-origin" && site !== "none") return json(403, { error: "forbidden site" });
  try {
    if (req.method === "GET" && url.pathname === "/") {
      const html = settingsPage();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": pagePolicy(html) });
      return res.end(html);
    }
    if (req.method === "GET" && (url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico")) {
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
      return res.end(readFileSync(join(ROOT, "assets", "logo.svg")));
    }
    if (req.method === "GET" && url.pathname === "/api/ping") return json(200, { ok: true, app: "heads-up" });
    if (req.method === "GET" && url.pathname === "/api/state") return json(200, await state());
    // Audio for the waveform display (only known voices and alerts).
    if (req.method === "GET" && url.pathname === "/api/clip") {
      const voice = url.searchParams.get("voice");
      const id = url.searchParams.get("id");
      const c = loadConfig();
      if (!listVoices(c).includes(voice) || !TEMPLATES.some((t) => t.id === id)) return json(404, { error: "unknown clip" });
      // The recorded version if the wording or voice isn't built in, else the built-in track.
      const text = textFor(id, c);
      const own = composed(voice, { ...greetingFor(id, c, null), text, msgId: id }, c);
      const builtIn = text === TEMPLATES.find((t) => t.id === id).text && findClip(voice, id);
      const file = own ?? builtIn ?? clipFor(voiceInfo(voice, c)?.fallback ?? voice, id);
      if (!file) return json(404, { error: "missing clip" });
      res.writeHead(200, { "content-type": file.endsWith(".wav") ? "audio/wav" : "audio/mpeg", "cache-control": "no-store" });
      return createReadStream(file).pipe(res);
    }
    if (req.method === "POST" && url.pathname === "/api/config") {
      const { themeIfMissing, location, answer, reset, ...patch } = await readBody(req);
      const resets = reset === undefined ? [] : [reset].flat();
      if (resets.length > 2000 || resets.some((name) => typeof name !== "string")) return json(400, { error: "Reset takes setting names." });
      const { enabled, start_at_login } = patch.tray ?? {};
      if (mac() && (enabled ?? start_at_login) !== undefined) {
        const now = loadConfig(), next = patchConfig(now, patch).tray;
        if (now.tray.enabled || next.enabled) {
          setTray(next.enabled, next.start_at_login);
          delete patch.tray.enabled;
          delete patch.tray.start_at_login;
        }
      }
      updateConfig((c, { hasTheme }) => {
        if (themeIfMissing && !hasTheme && !configProblem()) patch.theme ??= themeIfMissing;
        if (location !== undefined) {
          if (typeof location?.mac !== "string" || !MAC.test(location.mac) ||
              (location.remove !== undefined && typeof location.remove !== "boolean"))
            throw new ConfigValueError("Locations need a MAC address and a true or false remove flag.");
          const mac = location.mac.toLowerCase();
          if (location.remove) patch.locations = c.locations.filter((l) => l.mac !== mac);
          else if (!c.locations.some((l) => l.mac === mac)) patch.locations = [...c.locations, { mac, name: location.name }];
        }
        return resets.reduce(resetSetting, patchConfig(c, patch));
      });
      if (patch.muted_until === null) resumePlayback();
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/tray") {
      const body = await readBody(req);
      if (!mac() || typeof body.enabled !== "boolean" || typeof body.start_at_login !== "boolean")
        return json(400, { error: "Menu bar controls are available on Mac only." });
      setTray(body.enabled, body.start_at_login);
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/popup-approval") {
      const { enabled } = await readBody(req);
      if (typeof enabled !== "boolean") return json(400, { error: "Choose whether to allow popup approval." });
      approvalPrompt?.abort();
      const ctrl = approvalPrompt = new AbortController();
      res.once("close", () => ctrl.abort());
      try {
        if (enabled && !await confirmPopup(loadConfig().theme, ctrl.signal))
          return json(409, { error: "Popup approval was not confirmed." });
        if (!enabled) revokePopup();
        try { updateConfig((c) => { c.answer.popup = enabled; }); }
        catch (e) { if (enabled) revokePopup(); throw e; }
      } finally { if (approvalPrompt === ctrl) approvalPrompt = null; }
      return json(200, await state());
    }
    // What an alert would say for a project, whether it would play, and why. Records and plays nothing.
    if (req.method === "POST" && url.pathname === "/api/resolve") {
      // set: an edit that isn't saved yet, so the page can show it while the user types.
      const { alert: id, project, set } = await readBody(req);
      if (!TEMPLATES.some((t) => t.id === id)) return json(400, { error: "unknown alert" });
      return json(200, await preview(id, projectParam(project), set ? normalize(patchConfig(loadConfig(), set)) : undefined));
    }
    // The chimes that ship with Heads-up, so the page can play a sample.
    if (req.method === "GET" && url.pathname === "/api/chime") {
      const name = url.searchParams.get("name");
      if (!CHIMES.includes(name) || name === "system") return json(404, { error: "unknown chime" });
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "max-age=3600" });
      return createReadStream(chimeFile(name)).pipe(res);
    }
    if (req.method === "GET" && url.pathname === "/api/playing") return json(200, playbackState());
    if (req.method === "POST" && url.pathname === "/api/stop") return json(200, stopPlaying(await readBody(req)));
    if (req.method === "POST" && url.pathname === "/api/test") {
      const { status, opts } = parseTestBody(await readBody(req));
      const r = alert(status, opts);
      if (!r.ok) return json(400, { error: r.error });
      if (!r.played) return json(200, { played: false, note: r.reason });
      // Wait for any recording, so the page can say what played and what it cost.
      const p = await r.prepared;
      if (p.stopped) return json(200, { played: false, note: p.stopped });
      return json(200, { played: true, line: p.line, live: p.live, note: p.note });
    }
    // Voices in the user's provider account (ElevenLabs) or Sarvam's speaker list. Free.
    if (req.method === "GET" && url.pathname === "/api/library") {
      try {
        return json(200, { voices: await providerVoices(url.searchParams.get("provider")) });
      } catch (e) {
        return json(400, { error: e.message });
      }
    }
    if (req.method === "POST" && url.pathname === "/api/voices/add") {
      // Added and selected at once (select: false only adds it); it falls back to the built-in
      // voice in use until now.
      const { provider, provider_id, name, accent, gender, select = true } = await readBody(req);
      const voice = { provider, provider_id, name, accent, gender };
      updateConfig((c) => {
        const fallback = builtinVoices().includes(c.voice) ? c.voice : voiceInfo(c.voice, c)?.fallback;
        return patchConfig(c, { custom_voices: [...c.custom_voices, { ...voice, fallback }], ...(select !== false && { voice: libraryVoiceId(voice) }) });
      });
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/voices/remove") {
      const { id } = await readBody(req);
      updateConfig((c) => {
        const voice = c.voice === id ? c.custom_voices.find((v) => v.id === id)?.fallback ?? c.voice : c.voice;
        return patchConfig(c, { voice, custom_voices: c.custom_voices.filter((v) => v.id !== id) });
      });
      return json(200, await state());
    }
    // Record every alert in a voice now, with the user's key. The page shows the cost first.
    if (req.method === "POST" && url.pathname === "/api/voices/record") {
      const { voice } = await readBody(req);
      const c = loadConfig();
      if (!listVoices(c).includes(voice)) return json(400, { error: "unknown voice" });
      const r = await recordAlerts(voice, c);
      return json(200, { ...r, state: await state() });
    }
    // Change an alert's words (empty text restores the original) and record it in the current voice.
    if (req.method === "POST" && url.pathname === "/api/wording") {
      const { id, text } = await readBody(req);
      if (!TEMPLATES.some((t) => t.id === id)) return json(400, { error: "unknown alert" });
      const next = updateConfig((c) => patchConfig(c, { alerts: { [id]: { words: text } } }));
      const r = next.wording[id] ? await recordAlerts(resolveChoices(next, { alert: id }).voice.value, next, [id], "wording") : { spent: 0, note: null };
      return json(200, { ...r, state: await state() });
    }
    // Provider keys go straight into the OS key store; they're never stored in config or sent back.
    if (req.method === "POST" && url.pathname === "/api/key") {
      const { provider, key } = await readBody(req);
      const clean = String(key ?? "").trim();
      try {
        // Check with ElevenLabs first (free); a rejected key is never saved.
        if ((await checkKey(provider, clean)) === "invalid") return json(400, { error: "ElevenLabs didn't accept that key" });
        saveKey(provider, clean);
      } catch (e) {
        return json(400, { error: e.message });
      }
      await elevenAccount(true);
      return json(200, await state());
    }
    // Speak a few words with a provider's key, so the user hears that it works (~20 characters).
    if (req.method === "POST" && url.pathname === "/api/key/test") {
      const { provider } = await readBody(req);
      const c = loadConfig();
      const voice = voiceInfo(c.voice, c)?.provider === provider ? c.voice : provider === "sarvam" ? "indian-male" : "american-male";
      const r = alert("completed", { force: true, source: "settings test", voice, message: "Your key works." });
      if (!r.ok) return json(400, { error: r.error });
      if (!r.played) return json(400, { error: r.reason });
      const p = await r.prepared;
      return p.live ? json(200, { line: p.line, state: await state() }) : json(400, { error: p.stopped ?? p.note ?? "That key didn't work" });
    }
    // The local voice: download a model in the background (the page polls /api/local), switch
    // to the other one the same way, or delete it.
    if (req.method === "GET" && url.pathname === "/api/local") return json(200, { local: localStatus() });
    if (req.method === "POST" && url.pathname === "/api/local/install") {
      const { model } = await readBody(req);
      if (!isModel(model)) return json(400, { error: "unknown model" });
      if (!localStatus().installing) installLocal({ model }).catch(() => {}); // the error shows in localStatus()
      return json(200, { local: localStatus() });
    }
    // What each model sounds like, before downloading it (two short clips shipped with Heads-up).
    if (req.method === "GET" && url.pathname === "/api/local/sample") {
      const id = url.searchParams.get("model");
      if (!isModel(id)) return json(404, { error: "unknown model" });
      const m = MODELS[id];
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "max-age=3600" });
      return createReadStream(join(ROOT, "assets", "local-samples", `${m.id}.mp3`)).pipe(res);
    }
    if (req.method === "POST" && url.pathname === "/api/local/remove") {
      removeLocal();
      if (!anyKey()) updateConfig(keyFeaturesOff);
      return json(200, await state());
    }
    // A short sample of a local voice for the library list. The package ships one per voice
    // from the full model at normal speed; any other model or speed is made once and kept.
    if (req.method === "GET" && url.pathname === "/api/local/preview") {
      const v = LOCAL_VOICES.find((x) => x.id === url.searchParams.get("voice"));
      if (!v) return json(404, { error: "unknown voice" });
      const speed = loadConfig().local.speed; // previews follow the speed setting
      const shipped = join(ROOT, "assets", "local-samples", "voices", `${v.id}.mp3`);
      if (!localReady() || (installedModel() === "full" && speed === 1)) {
        res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" });
        return createReadStream(shipped).pipe(res);
      }
      const text = `Hello, I am ${v.name}. I will let you know when Claude needs you.`;
      const dir = join(LOCAL_DIR, "previews");
      const key = segKey(v.id, text) + (speed !== 1 ? `-x${speed}` : "");
      let file = cachedSegment(dir, key);
      if (!file) {
        const { data } = await synth({ provider: "local", provider_id: v.id }, text, { speed });
        mkdirSync(dir, { recursive: true });
        writeFileSync((file = join(dir, `${key}.wav`)), data);
      }
      res.writeHead(200, { "content-type": "audio/wav", "cache-control": "no-store" });
      return createReadStream(file).pipe(res);
    }
    if (req.method === "POST" && url.pathname === "/api/report/preview") {
      const b = await readBody(req);
      for (const k of ["title", "summary", "details"]) if (b[k] !== undefined && typeof b[k] !== "string") throw httpError(400, "invalid report field");
      let details = b.details;
      if (details === undefined) {
        const { config, problems } = inspectConfig();
        details = buildReport({ config, configProblem: problems.length > 0, history: loadHistory(), device: await outputDevice() });
      }
      const body = formatIssueBody({ summary: b.summary ?? "", details });
      const { url: issue, truncated } = issueUrl({ title: b.title ?? "", body });
      if (!isIssueUrl(issue)) throw httpError(400, "invalid report address");
      return json(200, { details, body, url: issue, truncated });
    }
    if (req.method === "POST" && url.pathname === "/api/key/delete") {
      deleteKey((await readBody(req)).provider);
      if (!anyKey()) updateConfig(keyFeaturesOff);
      await elevenAccount(true);
      return json(200, await state());
    }
    json(404, { error: "not found" });
  } catch (e) {
    json(e instanceof ConfigValueError ? 400 : e.status ?? 500, { error: e.message });
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") process.exit(0); // already running
  throw e;
});
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) server.listen(PORT, "127.0.0.1", resetIdle);
