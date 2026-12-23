// Settings schema, compatibility with older sessions and atomic file updates.
import { randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DATA, ROOT } from "./paths.mjs";
import { installedModel, LOCAL_VOICES } from "./local.mjs";
import { MAC } from "./platform/common.mjs";
import { SAY_LEVELS } from "./say.mjs";
import { HEADPHONE_TUNINGS } from "./sound.mjs";
import { cleanMessage, withoutKeys } from "./speech.mjs";
import { atomicWrite, jsonText, withFileLock } from "./storage.mjs";
import { keySource, PROVIDERS, VOICE_PROVIDERS } from "./tts.mjs";

const VOICES = join(ROOT, "voices");
export const FALLBACK_VOICE = "american-male";

const { greeting, templates } = JSON.parse(readFileSync(join(ROOT, "templates.json"), "utf8"));
export const TEMPLATES = templates;
export const GREETING = greeting;
export const STATUSES = Object.fromEntries(templates.map((t) => [t.id, `${greeting} ${t.text}`]));

const label = (s, n) => str(s).replace(/[^\p{L}\p{M}\p{N} .,'&()-]/gu, "").trim().slice(0, n);

// The id a library voice gets in config and in DATA folders: "el-<voice id>", "sarvam-<speaker>",
// "local-<Kokoro voice>".
export const libraryVoiceId = (v) => `${v.provider === "sarvam" || v.provider === "local" ? v.provider : "el"}-${str(v.provider_id)}`;

// Library voices: { id, provider, provider_id, name, accent, gender, fallback }. id is derived,
// fallback is the built-in voice to use when this one can't be recorded (no key, budget).
function cleanCustomVoices(list, builtin = builtinVoices()) {
  return (Array.isArray(list) ? list : [])
    .filter((v) => VOICE_PROVIDERS.includes(v?.provider) && /^[A-Za-z0-9_-]{1,64}$/.test(str(v.provider_id)))
    .filter((v) => v.provider !== "local" || LOCAL_VOICES.some((l) => l.id === v.provider_id))
    .map((v) => ({
      id: libraryVoiceId(v),
      provider: v.provider,
      provider_id: v.provider_id,
      name: label(v.name, 40) || v.provider_id,
      accent: label(v.accent, 30),
      gender: label(v.gender, 20),
      fallback: builtin.includes(v.fallback) ? v.fallback : FALLBACK_VOICE,
    }))
    .filter((v, i, all) => all.findIndex((x) => x.id === v.id) === i)
    .slice(0, 30);
}

// Plain text, at most a few short paragraphs, with control characters and anything key-like taken out.
function cleanInstructions(s) {
  if (typeof s !== "string") return DEFAULTS.agent_instructions;
  return withoutKeys(s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""))
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, AGENT_INSTRUCTIONS_MAX)
    .trim();
}

export function builtinVoices() {
  try {
    return readdirSync(VOICES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => o != null && Object.hasOwn(o, k) ? o[k] : undefined;
const get = (o, path) => path.reduce(own, o);
function assign(o, key, value) {
  if (value === undefined) delete o[key];
  else if (key === "__proto__") Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
  else o[key] = value;
}
function put(o, path, value) {
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (!isObject(own(o, key))) {
      if (value === undefined) return;
      assign(o, key, {});
    }
    o = o[key];
  }
  assign(o, path.at(-1), value);
}
const entries = (o) => isObject(o) ? Object.entries(o) : [];
const array = (v) => Array.isArray(v) ? v : [];
function str(v) {
  try { return String(v ?? ""); } catch { return ""; }
}
const time = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const date = (v) => v !== null && Number.isFinite(Date.parse(str(v)));
const projectName = (v) => typeof v === "string" && v.length >= 1 && v.length <= 80;
const isoDate = (v) => {
  const match = typeof v === "string" && v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/i);
  return match && date(v) && Number(match[3]) <= new Date(Date.UTC(Number(match[1]) + 400, Number(match[2]), 0)).getUTCDate();
};
const alias = (v) => str(v).replace(/[^\p{L}\p{M}\p{N} .'&-]/gu, "").trim().slice(0, 40);
const unique = (list, key) => list.filter((v, i) => list.findIndex((x) => x[key] === v[key]) === i);
const cleanLocations = (list) => unique(array(list)
  .filter((l) => typeof l?.mac === "string" && MAC.test(l.mac))
  .map((l) => ({ name: str(l.name || "Unnamed").slice(0, 40), mac: l.mac.toLowerCase() })), "mac");

export const HARD_CAP = { speakers: 90, headphones: 50 };
export const AGENT_INSTRUCTIONS_MAX = 1500;
const LOCAL_MODEL_HELP = "Use headsup local install small|full or headsup local remove.";
const ANSWER_HELP = "Only the user can change this, on the settings page";
const reserved = (name) => name === "answer" || name.startsWith("answer.");
function voiceIds(c) {
  const builtIn = builtinVoices();
  return [...builtIn, ...cleanCustomVoices(c.custom_voices, builtIn).map((v) => v.id)];
}
function shortcut(value) {
  if (typeof value !== "string" || value.length > 32) return null;
  const text = value.trim().toLowerCase();
  if (["auto", "off"].includes(text)) return text;
  const parts = text.split("+"), key = parts.pop();
  const modifiers = process.platform === "win32" ? ["ctrl", "alt", "shift"] : ["cmd", "ctrl", "alt", "opt", "shift"];
  return parts.some((part) => part !== "shift") && new Set(parts.map((p) => p === "opt" ? "alt" : p)).size === parts.length && /^[a-z0-9.]$/.test(key)
    && parts.every((part) => modifiers.includes(part)) ? text : null;
}

const descriptions = {
  bool: "true or false",
  shortcut: "auto, off, or modifiers plus a letter, digit or period, like ctrl+alt+s",
  time: "Time in HH:MM (24 hour)",
  date: "ISO 8601 date and time with a zone (YYYY-MM-DDTHH:MM:SSZ or YYYY-MM-DDTHH:MM:SS±HH:MM), or null",

  locations: "JSON list of locations with name and mac",
  voices: "JSON list of up to 30 unique voices with a provider and a text provider_id. Use a built-in fallback, and limit name to 40, accent to 30, and gender to 20 characters",
  aliases: "JSON object with project names of 1 to 80 characters and speakable names up to 40 characters",
  muted: "JSON list of unique project names of 1 to 80 characters",
};
const alertRows = TEMPLATES.flatMap(({ id, text }) => [
  [`alerts.${id}.enabled`, true, "bool", "Allow this alert.", `statuses.${id}`],
  [`alerts.${id}.words`, text, 120, "Words to speak for this alert.", `wording.${id}`],
]);
const volumeRows = Object.entries({ speakers: [50, 65, 80], headphones: [15, 25, 35] }).flatMap(([device, values]) =>
  ["floor", "target", "cap"].map((key, i) =>
    [`volume.${device}.${key}`, values[i], [0, HARD_CAP[device]], `Alert volume ${key} for ${device}, in percent. Applies to every alert and project.`]));
const rows = [
  ["enabled", true, "bool", "Play voice alerts. Use headsup on or headsup off."],
  ["theme", "auto", ["auto", "light", "dark"], "Settings page appearance."],
  ["voice", FALLBACK_VOICE, "voice", "Voice for alerts."],
  ["muted_until", null, "date", "Pause alerts until this time. For a duration, use headsup mute."],
  ["stop.quiet_minutes", 10, [0, 240], "Minutes of quiet after a second Stop. Set to 0 to turn this off."],
  ["location_lock", false, "bool", "Speak only on saved networks."],
  ["locations", [], "locations", "Networks where alerts may play."],
  ...alertRows,
  ["quiet_hours.enabled", false, "bool", "Pause alerts during quiet hours."],
  ["quiet_hours.start", "23:00", "time", "When quiet hours begin."],
  ["quiet_hours.end", "08:00", "time", "When quiet hours end."],
  ["cooldown_seconds", 20, [0, 3600], "Minimum seconds between alerts."],
  ["max_per_hour", 20, [1, 120], "Maximum alerts per hour."],
  ["chime", true, "bool", "Play a chime before speaking."],
  ["away.enabled", false, "bool", "Wait until the computer is idle."],
  ["away.idle_seconds", 60, [10, 3600], "Seconds of inactivity before speaking."],
  ["calls.mic", true, "bool", "Pause when the microphone is in use."],
  ["calls.camera", true, "bool", "Pause when the camera is in use."],
  ["calls.focus", true, "bool", "Pause during Focus or Do Not Disturb."],
  ["say_project_names", false, "bool", "Include project names in greetings.", "project_names.enabled"],
  ["hooks.permission", true, "bool", "Speak when an agent requests permission."],
  ["hooks.long_turn", true, "bool", "Speak when a long turn ends."],
  ["hooks.long_turn_seconds", 120, [30, 7200], "Seconds before a turn counts as long."],
  ["remind.enabled", true, "bool", "Repeat an unanswered question once."],
  ["remind.after_minutes", 5, [1, 60], "Minutes before the repeat."],
  ["stop.shortcut", "auto", "shortcut", "Keyboard shortcut to stop alerts."],
  ["popup.enabled", false, "bool", "Show a Mac card when an agent needs an answer."],
  ["popup.seconds", 20, [5, 120], "Seconds to wait for a popup answer."],
  ["tray.enabled", false, "bool", "Show the Heads-up menu bar icon."],
  ["tray.start_at_login", false, "bool", "Start the menu bar icon at login."],
  ["tray.count", 10, [1, 50], "Number of recent alerts in the menu bar."],
  ["answer.popup", false, "bool", "Offer approval buttons after confirmation on the settings page."],
  ["volume.auto", true, "bool", "Adjust volume while an alert plays."],
  ...volumeRows,
  ["sound.headphones", "soft", HEADPHONE_TUNINGS, "Soften the sound in headphones."],
  ["custom_voices", [], "voices", "Voices added to the library."],
  ["live.enabled", false, "bool", "Allow alerts with the agent's own words."],
  ["live.max_chars", 160, [40, 400], "Maximum characters in a paid voice line."],
  ["live.daily_chars", 1000, [0, 20000], "Daily characters recorded per paid provider."],
  ["live.fast", false, "bool", "Use the faster ElevenLabs voice model."],
  ["say.detail", "brief", SAY_LEVELS, "How much detail an alert includes."],
  ["say.place", true, "bool", "Name the work in the alert."],
  ["local.speed", 1, [0.7, 1.5, 0.05], "Local voice speed (1 is normal)."],
  ["local.max_chars", 1000, [40, 2000], "Maximum characters in a local voice line."],
  ["local.model", "none", ["none", "small", "full"], "Installed local voice model (read-only)."],
  ["agent_instructions", "", AGENT_INSTRUCTIONS_MAX, "Instructions agents get when they start."],
];
const modelName = "local.model";
const configHelp = "Use headsup config [list | get <name> | set <name> <value> | reset <name> | check].";
const projectRows = (name) => [
  [`projects.${name}.say_name`, true, "bool", "Allow this project name to be spoken.", null, ["projects", name, "say_name"]],
  [`projects.${name}.spoken_name`, "", 40, "Words to use for this project name.", null, ["projects", name, "spoken_name"]],
];
const legacyProjects = [
  ["project_names.aliases", {}, "aliases", "Spoken names by project."],
  ["project_names.muted", [], "muted", "Projects whose names stay silent."],
];
for (const row of [...rows, ...legacyProjects]) {
  row[6] = row[0].split(".");
  row[7] = row[4]?.split(".") ?? row[6];
}
const pathOf = (row) => row[5] ?? row[6];
const memoryPath = (row) => row[7] ?? pathOf(row);
const memoryRows = rows.filter(([name]) => name !== modelName).concat(legacyProjects);
const setting = new Map([...rows, ...legacyProjects].flatMap((row) => [[row[0], row], ...(row[4] ? [[row[4], row]] : [])]));
setting.set("hooks.idle_reminder", setting.get("remind.enabled"));
const numeric = (allowed) => Array.isArray(allowed) && typeof allowed[0] === "number";
const limits = ([lo, hi, step = 1]) => `Number from ${lo} to ${hi} (${step === 1 ? "whole numbers" : `steps of ${step}`})`;
const allowedText = (a, voices = []) => a === "voice" ? voices.join(", ") : numeric(a) ? limits(a) : Array.isArray(a) ? a.join(", ")
  : typeof a === "number" ? `Text up to ${a} characters` : descriptions[a];

export const DEFAULTS = {};
for (const row of memoryRows) put(DEFAULTS, memoryPath(row), row[4]?.startsWith("wording.") ? undefined : row[1]);
DEFAULTS.wording ??= {};

function adjust(row, value, voices) {
  const [name, fallback, allowed] = row;
  if (allowed === "bool") return fallback ? value !== false : value === true;
  if (allowed === "shortcut") return value === undefined ? fallback : shortcut(value) ?? "off";
  if (allowed === "time") return time(value) ? value : fallback;
  if (allowed === "date") return value && date(value) ? new Date(Date.parse(str(value))).toISOString() : null;
  if (allowed === "voice") return voices.includes(value) ? value : voices.includes(fallback) ? fallback : voices[0];
  if (allowed === "locations") return cleanLocations(value);
  if (allowed === "aliases") return Object.fromEntries(entries(value).map(([k, v]) => [k.slice(0, 80), alias(v)]).filter(([, v]) => v));
  if (allowed === "muted") return [...new Set(array(value).map((v) => str(v).slice(0, 80)))];
  if (name === "agent_instructions") return cleanInstructions(value);
  if (typeof allowed === "number") {
    const words = value == null ? "" : cleanMessage(str(value), allowed);
    return words && words !== fallback ? words : undefined;
  }
  if (!numeric(allowed)) return allowed.includes(value) ? value : fallback;
  const [lo, hi, step] = allowed;
  let n;
  try { n = step ? value : Number(value); } catch { return fallback; }
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, step ? Math.round(n * 20) / 20 : Math.round(n)));
}

// Keep the runtime shape and the tolerant 1.8 defaults for installed callers.
export function normalize(c = {}) {
  const clean = {};
  const builtIn = builtinVoices();
  const library = cleanCustomVoices(own(c, "custom_voices"), builtIn);
  const voices = [...builtIn, ...library.map((v) => v.id)];
  for (const row of memoryRows) {
    const path = memoryPath(row);
    put(clean, path, row[0] === "custom_voices" ? library : adjust(row, get(c, path), voices));
  }
  clean.wording ??= {};
  for (const v of Object.values(clean.volume).filter(isObject)) {
    v.target = Math.min(v.target, v.cap);
    v.floor = Math.min(v.floor, v.target);
  }
  return clean;
}

function fromFile(raw) {
  const legacy = get(raw, ["hooks", "idle_reminder"]);
  if (get(raw, ["remind", "enabled"]) === undefined)
    raw = { ...raw, remind: { ...raw.remind, enabled: legacy === true } };
  if (!raw.alerts && !raw.projects && !Object.hasOwn(raw, "say_project_names")) return raw;
  const c = { ...raw, statuses: { ...raw.statuses }, wording: { ...raw.wording }, project_names: { ...raw.project_names } };
  for (const [id, alert] of entries(raw.alerts)) {
    if (!Object.hasOwn(STATUSES, id)) continue;
    if (own(alert, "enabled") !== undefined) c.statuses[id] = alert.enabled;
    if (own(alert, "words") !== undefined) c.wording[id] = alert.words;
  }
  if (Object.hasOwn(raw, "say_project_names")) c.project_names.enabled = raw.say_project_names;
  const muted = new Set(array(get(raw, ["project_names", "muted"])).map(str));
  const aliases = Object.fromEntries(entries(raw.project_names?.aliases));
  for (const [name, project] of entries(raw.projects)) {
    if (!projectName(name)) continue;
    const say = own(project, "say_name");
    if (say !== undefined) say === false ? muted.add(name) : muted.delete(name);
    if (own(project, "spoken_name") !== undefined) put(aliases, [name], project.spoken_name);
  }
  c.project_names = { ...c.project_names, aliases, muted: [...muted] };
  return c;
}

const projectKeys = (c) => new Set([...Object.keys(c.project_names.aliases), ...c.project_names.muted]);
function toFile(raw, c) {
  if (isObject(raw.hooks)) delete raw.hooks.idle_reminder;
  const file = raw;
  for (const row of memoryRows) {
    const path = memoryPath(row);
    let value = get(c, path);
    if (row[0] === "locations" || row[0] === "custom_voices") {
      // Keep extra fields attached to the same location or voice, even after reordering.
      const id = row[0] === "locations" ? (v) => str(v?.mac).toLowerCase() : (v) => v && libraryVoiceId(v);
      value = value.map((v) => ({ ...array(own(file, row[0])).find((old) => id(old) === id(v)), ...v }));
    }
    const wire = pathOf(row);
    if (row[4]) put(file, wire, value ?? "");
    put(file, path, value);
  }
  const known = projectKeys(c);
  const projects = new Set([...Object.keys(file.projects ?? {}), ...known]);
  for (const name of projects) {
    const path = ["projects", name];
    if (!isObject(get(file, path)) && !known.has(name)) continue;
    put(file, [...path, "say_name"], known.has(name) ? !c.project_names.muted.includes(name) : undefined);
    put(file, [...path, "spoken_name"], known.has(name) ? own(c.project_names.aliases, name) ?? "" : undefined);
    if (!Object.keys(get(file, path)).length) put(file, path, undefined);
  }
  if (isObject(file.local)) delete file.local.model;
  return file;
}

export const CONFIG_PATH = join(DATA, "config.json");
const GOOD = join(DATA, "config.last-good.json");
const LOCK = join(DATA, "config.lock");
let problem = null;
export const configProblem = () => problem;

function read(path) {
  let text;
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat && !lstatSync(path, { throwIfNoEntry: false })) return {};
    if (!stat?.isFile()) return { error: "Config could not be read as a regular file.", unreadable: true };
    text = readFileSync(path, "utf8");
    const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isObject(raw) ? { text, raw } : { text, error: "Config must contain a JSON object." };
  } catch (e) {
    if (e instanceof SyntaxError) return { text, error: "Config contains invalid JSON." };
    return { error: `Config could not be read (${e.code}).`, unreadable: true };
  }
}
function archives() {
  try { return readdirSync(DATA).filter((name) => /^config\.broken-\d{13}-[\w-]+\.json$/.test(name)).sort().reverse(); }
  catch { return []; }
}
function current() {
  let file;
  try { accessSync(DATA, constants.R_OK | constants.X_OK); file = read(CONFIG_PATH); }
  catch (e) { file = { unreadable: true, error: `Settings folder could not be read (${e.code}).` }; }
  if (file.raw) {
    problem = null;
    return file;
  }
  const good = file.unreadable ? {} : read(GOOD);
  if (!file.error && !good.raw) {
    problem = null;
    return { raw: {}, missing: true };
  }
  const kept = archives();
  const using = good.raw ? "config.last-good.json" : "defaults with alerts off";
  problem = { message: `${file.error ?? "Config is missing."} Using ${using}.`, using, kept };
  return { ...file, raw: good.raw ?? { enabled: false } };
}
function backupText() {
  try { return readFileSync(GOOD, "utf8"); } catch { return undefined; }
}
function remember(text) {
  try { atomicWrite(GOOD, text); } catch { /* settings can still be read from a read-only folder */ }
}

function readConfig() {
  let file = current();
  if (file.missing || (!file.error && file.text !== undefined && file.text !== backupText())) {
    try {
      withFileLock(LOCK, () => {
        file = current();
        if (file.missing) {
          file.text = jsonText(toFile({}, normalize()));
          atomicWrite(CONFIG_PATH, file.text);
        }
        if (!file.error && file.text !== undefined && file.text !== backupText()) remember(file.text);
      });
    } catch { /* a read-only folder or a writer holding the lock must not stop alerts */ }
  }
  return file;
}

export function loadConfig() {
  const file = readConfig();
  return normalize(file.missing ? {} : fromFile(file.raw));
}

export function inspectConfig() {
  const { raw, missing } = readConfig();
  const problems = problem ? [{ name: "config.json", message: problem.message }] : checkFile(raw);
  return { config: normalize(missing ? {} : fromFile(raw)), recovery: problem, problems };
}

// The callback runs synchronously under the lock. It may edit or replace the config.
export function updateConfig(fn) {
  return withFileLock(LOCK, () => {
    const file = current();
    if (file.unreadable) throw new Error(file.error);
    const before = normalize(file.missing ? {} : fromFile(file.raw));
    const edited = fn(before, { hasTheme: Object.hasOwn(file.raw, "theme") }) ?? before;
    if (!isObject(edited) || typeof edited.then === "function") throw new Error("Settings changes must return an object or edit the existing settings synchronously.");
    const after = normalize(edited);
    const text = jsonText(toFile(file.raw, after));
    const target = file.text === undefined ? CONFIG_PATH : realpathSync(CONFIG_PATH);
    if (file.text !== undefined && !statSync(target).isFile()) throw new Error("Config must be a regular file.");
    const broken = file.error && file.text !== undefined && join(DATA, `config.broken-${Date.now()}-${randomUUID()}.json`);
    if (broken) atomicWrite(broken, file.text);
    try { atomicWrite(target, text); }
    catch (e) { if (broken) rmSync(broken, { force: true }); throw e; }
    remember(text);
    if (file.error) for (const name of archives().slice(3)) rmSync(join(DATA, name), { force: true });
    problem = null;
    return after;
  });
}

// Keep the full-form save API. Use updateConfig for changes to specific fields.
export function saveConfig(c) {
  return updateConfig((before) => {
    c = { ...c, answer: before.answer };
    const legacy = get(c, ["hooks", "idle_reminder"]);
    if (typeof legacy === "boolean") c.remind = { ...c.remind, enabled: legacy };
    if (!problem) return { ...c, theme: c.theme ?? before.theme };
    for (const row of memoryRows) {
      const path = memoryPath(row);
      const value = get(c, path);
      if (value !== undefined) put(before, path, value);
    }
    if (isObject(c.wording)) before.wording = c.wording;
    return before;
  });
}

// A page post contains only the fields it edits. Project patches use the file names.
export function patchConfig(c, patch) {
  function merge(before, edits) {
    return { ...before, ...Object.fromEntries(entries(edits).map(([k, v]) => [
      k, isObject(v) ? merge(own(before, k), v) : v,
    ])) };
  }
  const legacy = get(patch, ["hooks", "idle_reminder"]);
  const next = fromFile(merge(c, patch));
  if (typeof legacy === "boolean" && get(patch, ["remind", "enabled"]) === undefined) next.remind.enabled = legacy;
  for (const { name, row, value, error } of fieldsIn(patch)) {
    if (error) throw new ConfigValueError(`${name}: ${error}`);
    if (row[0] !== "answer.popup") validateEdit(row, value, next);
    else throw new ConfigValueError(ANSWER_HELP);
  }
  validateVolume(next);
  return next;
}

// Report only schema names. Group alerts so even the report's labels stay static.
export function changedSettingNames(c, defaults = DEFAULTS) {
  const grouped = ["muted_until", "locations", "statuses", "project_names.aliases", "project_names.muted", "wording", "custom_voices", "agent_instructions"];
  const names = new Set(memoryRows.filter((row) => !equal(get(c, memoryPath(row)), get(defaults, memoryPath(row))))
    .map((row) => memoryPath(row).join(".").replace(/^(statuses|wording)\..+$/, "$1")));
  return [...[...names].filter((name) => !grouped.includes(name)), ...grouped.filter((name) => names.has(name))];
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function valid(row, value, voices) {
  const [, , allowed] = row;
  if (allowed === "bool") return typeof value === "boolean";
  if (allowed === "shortcut") return shortcut(value) !== null;
  if (allowed === "time") return time(value);
  if (allowed === "date") return value === null || isoDate(value);
  if (allowed === "voice") return voices.includes(value);
  if (allowed === "aliases") return isObject(value) && entries(value).every(([k, v]) => projectName(k) && typeof v === "string" && v.length <= 40 && Boolean(alias(v)));
  if (allowed === "muted") return Array.isArray(value) && new Set(value).size === value.length && value.every(projectName);
  if (allowed === "locations") return Array.isArray(value) && value.every((v) =>
    typeof v?.mac === "string" && MAC.test(v.mac) && (v.name === undefined || (typeof v.name === "string" && v.name.length <= 40)))
    && cleanLocations(value).length === value.length;
  if (allowed === "voices") return Array.isArray(value) && cleanCustomVoices(value).length === value.length && value.every((v) =>
    typeof v.provider_id === "string" && [["name", 40], ["accent", 30], ["gender", 20]].every(([k, limit]) => v[k] === undefined || (typeof v[k] === "string" && v[k].length <= limit))
    && (v.fallback === undefined || builtinVoices().includes(v.fallback)));
  if (typeof allowed === "number") return typeof value === "string" && value.length <= allowed &&
    (value === "" || (row[0].endsWith(".spoken_name") ? Boolean(alias(value))
      : !row[4]?.startsWith("wording.") || (Boolean(cleanMessage(value, allowed)) && (value.length < allowed || /[.!?]$/.test(value)))));
  if (!numeric(allowed)) return allowed.includes(value);
  const [lo, hi, step] = allowed;
  return Number.isFinite(value) && value >= lo && value <= hi &&
    (step ? Math.abs(value * 20 - Math.round(value * 20)) < 1e-8 : Number.isInteger(value));
}

const volumeOrder = (v) => v.floor <= v.target && v.target <= v.cap;
const volumeHelp = "Volume needs floor ≤ target ≤ cap.";
export class ConfigValueError extends Error {}

function valueIssue(row, value, voices) {
  if (valid(row, value, voices)) return null;
  return row[0].endsWith(".words") || row[0].endsWith(".spoken_name")
    ? "Use speakable text that fits the limit, or empty text to reset."
    : `Use ${allowedText(row[2], voices)}.`;
}

function validateEdit(row, value, config) {
  const [name, , allowed] = row;
  const error = valueIssue(row, value, allowed === "voice" ? voiceIds(config) : []);
  if (error) throw new ConfigValueError(`${name}: ${error}`);
  if (name === "muted_until" && value !== null && Date.parse(value) <= Date.now()) throw new ConfigValueError("Muted until must be in the future.");
  if (value === true && ["live.enabled", "say_project_names"].includes(name) && !installedModel() && !PROVIDERS.some((p) => keySource(p)))
    throw new ConfigValueError("Install a local voice or add a provider key on the settings page first.");
  const fields = name === "custom_voices" ? ["id", "provider", "provider_id", "name", "accent", "gender", "fallback"]
    : name === "locations" ? ["mac", "name"] : null;
  if (fields && value.some((v) => Object.keys(v).some((key) => !fields.includes(key))))
    throw new ConfigValueError(`${name}: Use only these fields: ${fields.join(", ")}.`);
  if (name === "custom_voices" && !builtinVoices().includes(config.voice) && !cleanCustomVoices(value).some((v) => v.id === config.voice))
    throw new ConfigValueError("Select another voice before removing the active voice.");
}

function validateVolume(config) {
  for (const device of Object.keys(HARD_CAP)) {
    const { floor, target, cap } = config.volume[device];
    if (!volumeOrder({ floor, target, cap }))
      throw new ConfigValueError(`${volumeHelp} ${device}: floor ${floor}%, target ${target}%, cap ${cap}%.`);
  }
}

// Walk the same schema for disk diagnostics and for partial settings edits.
function fieldsIn(file) {
  const paths = new Map();
  const parents = new Set(['["projects"]']);
  const add = (path, row) => {
    paths.set(JSON.stringify(path), row);
    for (let i = 1; i < path.length; i++) parents.add(JSON.stringify(path.slice(0, i)));
  };
  for (const row of [...rows, ...legacyProjects, ...Object.keys(file.projects ?? {}).flatMap(projectRows)]) {
    add(pathOf(row), row);
    if (row[4]) add(memoryPath(row), row);
  }
  paths.set('["hooks","idle_reminder"]', setting.get("remind.enabled"));
  function* visit(o, prefix) {
    for (const [k, value] of entries(o)) {
      const path = [...prefix, k];
      const name = path.join(".");
      const key = JSON.stringify(path);
      const row = paths.get(key);
      const error = path[0] === "projects" && path.length === 2 && !projectName(k) ? "Project names must have 1 to 80 characters."
        : reserved(name) && name !== "answer.popup" && !(name === "answer" && own(value, "popup") !== undefined) ? ANSWER_HELP : name === modelName ? LOCAL_MODEL_HELP
        : row ? null : parents.has(key) ? (!isObject(value) && "Use a JSON object.") : "Unknown setting.";
      if (row || error) yield { name, row, value, error };
      else yield* visit(value, path);
    }
  }
  return visit(file, []);
}

function checkFile(file) {
  const issues = [], voices = voiceIds(file);
  for (const { name, row, value, error } of fieldsIn(file)) {
    const message = error || valueIssue(row, value, voices);
    if (message) issues.push({ name, message });
  }
  function compare(path, legacy, present, old, fallback, wording = false) {
    const value = get(file, path);
    const effective = (v) => (wording ? cleanMessage(str(v), 120) || fallback : v ?? fallback);
    if (present && (wording || value !== undefined || path[0] === "projects") && !equal(effective(value), effective(old))) {
      issues.push({ name: path.join("."), message: `Disagrees with ${legacy}. Sync both names or use headsup config set.` });
    }
  }
  for (const row of memoryRows.filter((r) => r[4])) {
    const legacy = memoryPath(row);
    compare(pathOf(row), row[4], isObject(own(file, legacy[0])) && get(file, pathOf(row)) !== undefined, get(file, legacy), row[1], legacy[0] === "wording");
  }
  const oldProjects = file.project_names;
  for (const name of new Set([...Object.keys(file.projects ?? {}), ...Object.keys(oldProjects?.aliases ?? {}), ...array(oldProjects?.muted)])) {
    const prefix = ["projects", name];
    compare([...prefix, "say_name"], "project_names.muted", isObject(file.projects) && isObject(oldProjects), !array(oldProjects?.muted).includes(name), true);
    compare([...prefix, "spoken_name"], "project_names.aliases", isObject(file.projects) && isObject(oldProjects), own(oldProjects?.aliases, name), "");
  }

  for (const device of Object.keys(HARD_CAP)) {
    const path = ["volume", device];
    const v = { ...DEFAULTS.volume[device], ...get(file, path) };
    if ([v.floor, v.target, v.cap].every(Number.isFinite) && !volumeOrder(v))
      issues.push({ name: path.join("."), message: volumeHelp });
  }
  return issues;
}

function readValue(c, row) {
  const [name, fallback, , , , path] = row;
  if (name === modelName) return installedModel() ?? fallback;
  if (path) return path[2] === "say_name" ? !c.project_names.muted.includes(path[1])
    : own(c.project_names.aliases, path[1]) ?? fallback;
  return get(c, memoryPath(row)) ?? fallback;
}
function change(c, row, value) {
  const path = row[5];
  if (!path) put(c, memoryPath(row), value);
  else if (path[2] === "say_name") {
    const muted = c.project_names.muted.filter((k) => k !== path[1]);
    c.project_names.muted = value ? muted : [...muted, path[1]];
  } else put(c.project_names.aliases, [path[1]], value || undefined);
}

function closest(name) {
  const distance = (word) => {
    let line = Array.from({ length: word.length + 1 }, (_, i) => i);
    for (const [i, ch] of [...name].entries()) {
      const previous = line;
      line = [i + 1];
      for (let j = 0; j < word.length; j++)
        line.push(Math.min(line[j] + 1, previous[j + 1] + 1, previous[j] + (ch !== word[j])));
    }
    return line.at(-1);
  };
  return rows.map(([key]) => [key, distance(key)]).reduce((a, b) => a[1] <= b[1] ? a : b)[0];
}
function parseValue(text, allowed) {
  if (text === undefined) return undefined;
  if (["bool", "aliases", "muted", "locations", "voices"].includes(allowed) || numeric(allowed) || (allowed === "date" && text === "null")) {
    try { return JSON.parse(text); } catch { return undefined; }
  }
  return text;
}

export function configCommand(args, setTray) {
  const values = [...args], prefix = values.indexOf("--json");
  const prefixJson = prefix === 0 || prefix === 1;
  if (prefixJson) values.splice(prefix, 1);
  const suffixJson = !values.includes("--") && values.at(-1) === "--json";
  if (suffixJson) values.pop();
  const json = prefixJson || suffixJson;
  const [cmd, name, ...parts] = values;
  if (parts[0] === "--") parts.shift();
  const print = (value, lines, error = false) => {
    if (json) console.log(JSON.stringify(value, null, 2));
    else (error ? console.error : console.log)(lines.join("\n"));
    return error ? 1 : 0;
  };
  try {
    if (cmd === "check") {
      const { problems } = inspectConfig();
      return print({ path: CONFIG_PATH, problems }, problems.length ? problems.map((p) => `${p.name}: ${p.message}`) : ["Config is valid."], problems.length > 0);
    }
    const match = name?.match(/^projects\.(.*)\.(say_name|spoken_name)$/);
    const row = setting.get(name) ?? (match && projectName(match[1]) ? projectRows(match[1]).find((r) => r[0] === name) : null);
    if (["get", "set", "reset"].includes(cmd)) {
      if (reserved(name ?? "")) throw new Error(ANSWER_HELP);
      if (match && !projectName(match[1])) throw new Error("Project names must have 1 to 80 characters.");
      if (!row) {
        const suggestion = closest(name ?? "");
        throw new Error(`Unknown setting "${name ?? ""}". Did you mean ${suggestion}? Allowed: ${allowedText(setting.get(suggestion)[2], builtinVoices())}.`);
      }
    }
    if (cmd === "set" || cmd === "reset") {
      if (row[0] === modelName) throw new Error(LOCAL_MODEL_HELP);
      const value = cmd === "reset" ? row[1] : parseValue(parts.length ? parts.join(" ") : undefined, row[2]);
      let old, warning;
      const edit = (c) => {
        warning = configProblem()?.message;
        validateEdit(row, value, c);
        old = readValue(c, row);
        change(c, row, value);
        if (row[0].startsWith("volume.")) validateVolume(c);
        return c;
      };
      let after;
      if (setTray && ["tray.enabled", "tray.start_at_login"].includes(name)) {
        const c = loadConfig();
        if (name === "tray.enabled" || c.tray.enabled) {
          const { enabled, start_at_login } = edit(c).tray;
          setTray(enabled, start_at_login);
          after = loadConfig();
        }
      }
      after ??= updateConfig(edit);
      const next = readValue(after, row);
      const note = row[0] === "say.detail" || row[0] === "agent_instructions" || /^alerts\..+\.words$/.test(row[0])
        ? "Agents see this change in their next session." : null;
      return print({ name: row[0], old, value: next, ...(note && { note }), ...(warning && { warning }) },
        [warning, `${row[0]}: ${JSON.stringify(old)} → ${JSON.stringify(next)}`, note].filter(Boolean));
    }
    if (cmd && cmd !== "get" && cmd !== "list") throw new Error(configHelp);
    const c = loadConfig();
    if (problem) throw new Error(problem.message);
    if (cmd === "get") {
      const value = readValue(c, row);
      return print({ name: row[0], value }, [JSON.stringify(value)]);
    }
    const projects = ["<name>", ...projectKeys(c)];
    const all = [...rows, ...projects.flatMap(projectRows)].map((r) => ({
      name: r[0], value: readValue(c, r), default: r[1], allowed: allowedText(r[2], r[2] === "voice" ? voiceIds(c) : []), description: r[3],
    }));
    const settings = cmd === "list" ? all : all.filter((r) => !equal(r.value, r.default));
    return print({ path: CONFIG_PATH, settings }, [CONFIG_PATH, ...settings.map((r) => cmd === "list"
      ? `${r.name}: ${JSON.stringify(r.value)} (default ${JSON.stringify(r.default)}). ${r.allowed}. ${r.description}`
      : `${r.name}: ${JSON.stringify(r.value)}`)]);
  } catch (e) {
    return print({ error: e.message }, [e.message], true);
  }
}
