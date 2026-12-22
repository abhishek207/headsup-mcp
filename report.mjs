// Allow-listed problem report builder and GitHub new-issue URL helper.
// Builds diagnostic text strictly from safe fields and categories, never from a raw dump.

import { readFileSync } from "node:fs";
import { release as osRelease } from "node:os";
import { join } from "node:path";
import { DEFAULTS, ROOT } from "./core.mjs";
import { voiceInfo } from "./speech.mjs";
import { VOICES } from "./tts.mjs";

export const ISSUE_URL = "https://github.com/abhishek207/headsup-mcp/issues/new";
export const MAX_URL_LENGTH = 6000;
const OVERFLOW_NOTE = "Details were too long for a link and have been copied to your clipboard. Please paste them below.";
const OS_NAMES = { darwin: "macOS", linux: "Linux", win32: "Windows" };
const ARCH_NAMES = { arm64: "arm64", x64: "x64", ia32: "x86", arm: "arm" };
const ENGINES = { local: "local", elevenlabs: "ElevenLabs", sarvam: "Sarvam" };
const PKG_VERSION = (() => { try { return JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version; } catch { return ""; } })();
const pathGet = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);

// Allow-listed setting names checked against DEFAULTS. Output is always a static name, never a value.
const SCALAR_SETTINGS = [
  "enabled", "voice", "location_lock", "cooldown_seconds", "max_per_hour", "chime",
  "quiet_hours.enabled", "quiet_hours.start", "quiet_hours.end",
  "away.enabled", "away.idle_seconds", "calls.mic", "calls.camera", "calls.focus",
  "project_names.enabled", "hooks.permission", "hooks.long_turn", "hooks.long_turn_seconds", "hooks.idle_reminder",
  "volume.auto", "volume.speakers.floor", "volume.speakers.target", "volume.speakers.cap",
  "volume.headphones.floor", "volume.headphones.target", "volume.headphones.cap",
  "sound.headphones", "live.enabled", "live.max_chars", "live.daily_chars", "live.fast",
  "say.detail", "say.place", "local.speed", "local.max_chars",
];
const EXTRA_DIFFS = [
  ["muted_until", (c) => Boolean(c.muted_until)],
  ["locations", (c) => Array.isArray(c.locations) && c.locations.length > 0],
  ["statuses", (c, d) => Object.keys(d.statuses).some((k) => c.statuses?.[k] !== d.statuses[k])],
  ["project_names.aliases", (c) => Object.keys(c.project_names?.aliases ?? {}).length > 0],
  ["project_names.muted", (c) => (c.project_names?.muted?.length ?? 0) > 0],
  ["wording", (c) => Object.keys(c.wording ?? {}).length > 0],
  ["custom_voices", (c) => Array.isArray(c.custom_voices) && c.custom_voices.length > 0],
  ["agent_instructions", (c) => Boolean(c.agent_instructions)],
  ["theme", (c, d) => typeof c.theme === "string" && c.theme !== (d.theme ?? "auto")],
];
const NOTE_RULES = [
  [/\b(401|403|unauthorized|invalid.*key|forbidden)\b/i, "provider_auth_error"], [/\b(429|rate.?limit|quota)\b/i, "provider_rate_limit"],
  [/\b5\d\d\b|service.?unavailable|bad.?gateway/i, "provider_server_error"], [/no (elevenlabs|sarvam) key|missing.*key/i, "missing_provider_key"],
  [/local voice isn't downloaded|not downloaded/i, "local_not_installed"], [/took too long|timed? ?out|\bETIMEDOUT\b|aborted/i, "timeout"],
  [/local voice failed|invalid wav|sherpa|onnx/i, "local_voice_failed"], [/ffmpeg|audio player|couldn't play|afplay|pw-play|paplay/i, "playback_failed"],
  [/budget|daily limit.*project names/i, "budget_limit"], [/recording failed/i, "recording_failed"], [/no sound output/i, "no_audio_output"],
  [/disabled by/i, "disabled_by_env"], [/live messages are switched off/i, "live_off"], [/switched off/i, "switched_off"], [/muted/i, "muted"],
  [/quiet hours/i, "quiet_hours"], [/location/i, "location_blocked"], [/focus|do not disturb/i, "focus_active"],
  [/camera|microphone|on a call/i, "call_active"], [/at the keyboard/i, "user_active"], [/cooldown/i, "cooldown"],
  [/hourly limit/i, "hourly_limit"], [/pressed stop/i, "stopped_by_user"], [/unknown voice/i, "unknown_voice"], [/config/i, "config_error"],
];
const POSIX_CODE = /\b(ENOENT|EACCES|EPERM|ENOSPC|ECONNREFUSED|ENOTFOUND|EAI_AGAIN)\b/i;

export function voiceEngine(config = DEFAULTS) {
  if (typeof config?.voice === "string" && Object.hasOwn(VOICES, config.voice)) return "built-in";
  const info = config?.voice ? voiceInfo(config.voice, { custom_voices: [], ...config }) : null;
  return ENGINES[info?.provider] ?? "built-in";
}
export function changedSettings(config = DEFAULTS, defaults = DEFAULTS) {
  const c = config ?? defaults;
  return [...SCALAR_SETTINGS.filter((k) => pathGet(c, k) !== pathGet(defaults, k)), ...EXTRA_DIFFS.filter(([, f]) => f(c, defaults)).map(([k]) => k)];
}
export function categorizeNote(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  for (const [re, cat] of NOTE_RULES) if (re.test(s)) return cat;
  const code = s.match(POSIX_CODE)?.[1];
  return code ? `os_${code.toLowerCase()}` : "other";
}
export function recentNotes(history = [], limit = 5) {
  const out = [];
  for (const h of Array.isArray(history) ? history : []) {
    if (out.length >= limit) break;
    const cat = categorizeNote(h?.error_code ?? h?.code ?? h?.error ?? h?.note ?? h?.reason) ?? (h?.result === "error" ? "error" : null);
    if (cat) out.push(cat);
  }
  return out;
}
export function buildReport({ version = PKG_VERSION, node = process.version, platform = process.platform, release = osRelease(), arch = process.arch, device = null, config = DEFAULTS, history = [] } = {}) {
  const ver = String(version ?? "").match(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/)?.[0] ?? "unknown";
  const nodeVer = String(node ?? "").match(/^v?\d+\.\d+\.\d+/)?.[0] ?? "unknown";
  const osVer = `${OS_NAMES[platform] ?? "Other"} ${String(release ?? "").match(/^\d+(?:\.\d+){1,3}/)?.[0] ?? "unknown"}`;
  const output = !device || device.name === "unknown" ? "unknown (headphones)" : device.headphones ? "headphones" : "speakers";
  const diffs = changedSettings(config), notes = recentNotes(history, 5);
  return [
    `Heads-up: ${ver}`, `Node: ${nodeVer}`, `OS: ${osVer}`, `CPU: ${ARCH_NAMES[arch] ?? "other"}`,
    `Output: ${output}`, `Voice engine: ${voiceEngine(config)}`,
    `Changed settings: ${diffs.length ? diffs.join(", ") : "none"}`,
    `Recent notes: ${notes.length ? notes.join(", ") : "none"}`,
  ].join("\n");
}
export function isIssueUrl(url) {
  try {
    const u = new URL(url);
    return u.origin === "https://github.com" && u.pathname === "/abhishek207/headsup-mcp/issues/new" && !u.username && !u.password && !u.hash;
  } catch { return false; }
}
export function formatIssueBody({ summary = "", details = "" } = {}) {
  const s = String(summary ?? "").trim(), d = String(details ?? "").trim();
  return [s && `## What happened\n\n${s}`, d && `## Details\n\n\`\`\`\n${d}\n\`\`\``].filter(Boolean).join("\n\n");
}
export function issueUrl({ title = "", body = "" } = {}) {
  const cleanTitle = String(title ?? "").trim().slice(0, 140);
  const make = (t, b) => { const u = new URL(ISSUE_URL); if (t) u.searchParams.set("title", t); if (b) u.searchParams.set("body", b); return u.toString(); };
  const full = make(cleanTitle, String(body ?? ""));
  if (full.length <= MAX_URL_LENGTH) return { url: full, truncated: false };
  const short = make(cleanTitle, OVERFLOW_NOTE);
  return { url: short.length <= MAX_URL_LENGTH ? short : make(cleanTitle.slice(0, 60), OVERFLOW_NOTE), truncated: true };
}
