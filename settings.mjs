#!/usr/bin/env node
// Local settings page for heads-up: http://127.0.0.1:4777
// Started by `headsup settings`; shuts itself down after 30 idle minutes.

import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { patchConfig } from "./config.mjs";
import { AGENT_INSTRUCTIONS_MAX, GREETING, HARD_CAP, PLATFORM_WORDS, ROOT, SAY_LEVELS, TEMPLATES, activeFocus, agentInstructions, alert, blockedReason, builtinVoices, clipFor, currentLocation, detectorProblems, findClip, getVolume, idleSeconds, isPlaying, isProjectName, libraryVoiceId, listVoices, loadConfig, loadHistory, nameRecorded, outputDevice, probeDetectors, recordAlerts, recordingCost, configProblem, updateConfig, spokenName, stopPlaying, textFor } from "./core.mjs";
import { LOCAL_DIR, LOCAL_VOICES, MODELS, installLocal, installedModel, isModel, localReady, localStatus, removeLocal } from "./local.mjs";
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

async function state() {
  const config = loadConfig(), config_problem = configProblem();
  const approval = popupApproved(config);
  const keys = Object.fromEntries(PROVIDERS.map((p) => [p, keySource(p)]));
  const [volume, device] = await Promise.all([getVolume().catch(() => null), outputDevice()]);
  const probe = probeDetectors();
  // Overall state: ignore per-alert switches (shown separately) and away
  // detection (you're always at the keyboard while using this page).
  const allOn = Object.fromEntries(Object.keys(config.statuses).map((s) => [s, true]));
  const reason = blockedReason("completed", { ...config, statuses: allOn, away: { ...config.away, enabled: false } });
  return {
    config,
    popup: { mac: mac(), ready: trayReady(), approval, running: config.tray.enabled && trayRunning(),
      warning: config.answer.popup && !approval ? "Something changed your approval settings" : null },
    // What this OS calls things: "Mac" or "computer", "Focus" or "Do Not Disturb", "Keychain" or "keyring".
    words: PLATFORM_WORDS,
    voices: listVoices(),
    voiceInfo: readJson("voices.json", {}),
    templates: TEMPLATES,
    hardCap: HARD_CAP,
    here: currentLocation(config),
    // Cooldown is pacing between alerts, not a reason the page should look "silent".
    blocked: reason && !reason.startsWith("cooldown") ? reason : null,
    history: loadHistory().slice(0, 25),
    playing: isPlaying(),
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

// Projects seen in the alert log, plus any with a saved alias or mute.
function projects(c) {
  const names = new Set([
    ...loadHistory().map((h) => h.project).filter(Boolean),
    ...Object.keys(c.project_names.aliases),
    ...c.project_names.muted,
  ]);
  return [...names].filter(isProjectName).sort((a, b) => a.localeCompare(b)).map((name) => ({
    name,
    spoken: spokenName(name, c),
    alias: c.project_names.aliases[name] ?? "",
    muted: c.project_names.muted.includes(name),
    recorded: nameRecorded(c.voice, name, c),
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

export function parseTestBody(body) {
  if (body.detail !== undefined && body.detail !== null && !SAY_LEVELS.includes(body.detail)) {
    throw httpError(400, "unknown detail level");
  }
  if (body.tune !== undefined && body.tune !== null && !TEST_TUNES.includes(body.tune)) {
    throw httpError(400, "unknown sound target");
  }
  const status = typeof body.status === "string" && TEMPLATES.some((t) => t.id === body.status) ? body.status : null;
  if (!status) throw httpError(400, "unknown status");
  const opts = {
    force: true,
    source: "settings test",
    voice: typeof body.voice === "string" ? body.voice.slice(0, 80) : undefined,
    project: capText(body.project, 80),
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
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length <= 1e5) return;
      req.removeAllListeners("data").resume();
      reject(httpError(413, "request too large"));
    });
    req.on("error", reject);
    req.on("end", () => {
      try {
        const body = JSON.parse(data || "{}");
        if (body && typeof body === "object" && !Array.isArray(body)) resolve(body);
        else reject(httpError(400, "expected a JSON object"));
      } catch {
        reject(httpError(400, "invalid JSON"));
      }
    });
  });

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
    if (!String(req.headers["content-type"]).startsWith("application/json")) return json(415, { error: "json only" });
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  // Browsers say which site a request comes from: everything but the page itself must come
  // from the page (or be typed in), so other sites can't embed clips or trigger provider calls.
  const site = req.headers["sec-fetch-site"];
  if (url.pathname !== "/" && site && site !== "same-origin" && site !== "none") return json(403, { error: "forbidden site" });
  try {
    if (req.method === "GET" && url.pathname === "/") {
      const html = readFileSync(join(ROOT, "settings.html"), "utf8");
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
      const own = composed(voice, { greet: GREETING, greetId: "greeting", text, msgId: id }, c);
      const builtIn = text === TEMPLATES.find((t) => t.id === id).text && findClip(voice, id);
      const file = own ?? builtIn ?? clipFor(voiceInfo(voice, c)?.fallback ?? voice, id);
      if (!file) return json(404, { error: "missing clip" });
      res.writeHead(200, { "content-type": file.endsWith(".wav") ? "audio/wav" : "audio/mpeg", "cache-control": "no-store" });
      return createReadStream(file).pipe(res);
    }
    if (req.method === "POST" && url.pathname === "/api/config") {
      const { themeIfMissing, location, ...patch } = await readBody(req);
      updateConfig((c, { hasTheme }) => {
        if (themeIfMissing && !hasTheme && !configProblem()) patch.theme ??= themeIfMissing;
        const next = patchConfig(c, patch);
        next.answer = c.answer;
        next.tray = { ...c.tray, count: next.tray?.count ?? c.tray.count };
        if (typeof location?.mac === "string") {
          const mac = location.mac.toLowerCase();
          if (location.remove === true) next.locations = next.locations.filter((l) => l.mac !== mac);
          else if (!next.locations.some((l) => l.mac === mac)) next.locations = [...next.locations, { mac, name: location.name }];
        }
        const names = patch.project_names?.enabled === true || patch.say_project_names === true;
        const live = patch.live?.enabled === true;
        if ((names || live) && !anyKey()) {
          if (names) next.project_names.enabled = false;
          if (live) next.live.enabled = false;
        }
        return next;
      });
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/tray") {
      const body = await readBody(req);
      if (!mac() || typeof body.enabled !== "boolean" || typeof body.start_at_login !== "boolean")
        return json(400, { error: "Menu bar controls are available on Mac only." });
      setTray(body.enabled, body.start_at_login);
      updateConfig((c) => { Object.assign(c.tray, {
        enabled: body.enabled, start_at_login: body.enabled && body.start_at_login,
      }); });
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/popup-approval") {
      const { enabled } = await readBody(req);
      if (typeof enabled !== "boolean") return json(400, { error: "Choose whether to allow popup approval." });
      approvalPrompt?.abort();
      const ctrl = new AbortController();
      approvalPrompt = ctrl;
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
    if (req.method === "GET" && url.pathname === "/api/playing") return json(200, { playing: isPlaying() });
    if (req.method === "POST" && url.pathname === "/api/stop") return json(200, stopPlaying());
    if (req.method === "POST" && url.pathname === "/api/test") {
      const { status, opts } = parseTestBody(await readBody(req));
      const r = alert(status, opts);
      if (!r.ok) return json(400, { error: r.error });
      // Wait for any recording, so the page can say what played and what it cost.
      const p = await r.prepared;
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
      // Added and selected at once; it falls back to the built-in voice in use until now.
      const v = await readBody(req);
      const id = libraryVoiceId(v);
      const next = updateConfig((c) => {
        const fallback = builtinVoices().includes(c.voice) ? c.voice : voiceInfo(c.voice, c)?.fallback;
        return { ...c, custom_voices: [...c.custom_voices, { ...v, fallback }], voice: id };
      });
      if (next.voice !== id) return json(400, { error: "That voice couldn't be added" });
      return json(200, await state());
    }
    if (req.method === "POST" && url.pathname === "/api/voices/remove") {
      const { id } = await readBody(req);
      updateConfig((c) => {
        if (c.voice === id) c.voice = c.custom_voices.find((v) => v.id === id)?.fallback;
        c.custom_voices = c.custom_voices.filter((v) => v.id !== id);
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
      const next = updateConfig((c) => { c.wording[id] = text; });
      if (String(text ?? "").trim() && !next.wording[id]) return json(400, { error: "Nothing speakable in that text" });
      const r = next.wording[id] ? await recordAlerts(next.voice, next, [id], "wording") : { spent: 0, note: null };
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
      const p = await r.prepared;
      return p.live ? json(200, { line: p.line, state: await state() }) : json(400, { error: p.note ?? "That key didn't work" });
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
      const device = b.details === undefined ? await outputDevice() : null;
      const details = b.details ?? buildReport({ config: loadConfig(), configProblem: configProblem(), history: loadHistory(), device });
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
    json(e.status ?? 500, { error: e.message });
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
