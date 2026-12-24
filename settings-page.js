/* The settings page. settings.mjs puts this inside settings.html, so its hash is in the page's policy.
   Everything on screen is drawn from the server's last answer (S) and what is open or half typed (M). */
/* ---------- What exists: alerts, areas and every setting ---------- */
const GROUPS = ["Needs you", "Finished", "Problems", "Updates"];
// id: name, when it plays, group. The words come from the server.
const ALERTS = {
  review: ["Review", "Work is ready for you to look at", 0],
  feedback: ["Feedback", "An agent wants your opinion", 0],
  input: ["Input needed", "An agent needs information or a decision", 0],
  approval: ["Approval", "An agent is waiting for permission", 0],
  question: ["Question", "A short question", 0],
  blocked: ["Stuck", "An agent cannot go on without you", 0],
  sign_in: ["Sign-in needed", "A login step needs you", 0],
  reminder: ["Reminder", "An earlier question is still open", 0],
  completed: ["Task complete", "The work is done", 1],
  tests_passed: ["Tests passed", "A test run finished well", 1],
  deployed: ["Deployed", "A release went out", 1],
  pr_ready: ["Pull request ready", "A pull request is open for you", 1],
  next_task: ["Ready for next task", "An agent has nothing left to do", 1],
  error: ["Error", "Something broke", 2],
  tests_failed: ["Tests failed", "A test run failed", 2],
  deploy_failed: ["Deploy failed", "A release failed", 2],
  limit_warning: ["Near usage limit", "Your plan is nearly used up", 2],
  limit_reached: ["Usage limit hit", "Work stopped because your plan is used up", 2],
  long_task: ["Long task started", "You can step away", 3],
  progress: ["Progress update", "A long task is still running", 3],
};
const AREAS = [
  ["overview", "Overview", "M3 12h2l2-6 3 12 3-9 2 5h4"],
  ["alerts", "Alerts", "M6 9a5 5 0 0110 0c0 5 2 6 2 6H4s2-1 2-6M9.5 18a1.6 1.6 0 003 0"],
  ["projects", "Projects", "M3 7a2 2 0 012-2h3l2 2h7a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2z"],
  ["voices", "Voices", "M11 3a2.5 2.5 0 012.5 2.5v5a2.5 2.5 0 01-5 0v-5A2.5 2.5 0 0111 3M5.5 10.5a5.5 5.5 0 0011 0M11 16v3"],
  ["sound", "Sound", "M4 9v4h3l4 3V6L7 9zM14 8.5a4 4 0 010 5M16.5 6a7.5 7.5 0 010 10"],
  ["quiet", "Quiet times", "M18 13A7.5 7.5 0 118.5 4 6 6 0 0018 13z"],
  ["agents", "Agents", "M4 5h14v9H10l-4 3.5V14H4z"],
  ["popup", "Popup and menu bar", "M3 5h16v12H3zM3 8.5h16M12 12h4"],
  ["keys", "Keys and budget", "M8 14a3.5 3.5 0 113.2-5H19v3h-2v2h-3v-2h-2.8A3.5 3.5 0 018 14z"],
  ["recent", "Recent", "M11 4a7 7 0 107 7M11 7v4l3 2M18 4v4h-4"],
];
const CHIMES = { off: "Off", system: "System", soft: "Soft", bell: "Bell", wood: "Wood", drop: "Drop" };
const TIMES = { 1: "Once", 2: "Twice", 3: "3 times" };
const DAYS = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday",
  sun: "Sunday" };
const PROVIDER = { elevenlabs: "ElevenLabs", sarvam: "Sarvam" };

// Every single setting. The rows, the search and the Changed view are all built from this table.
// {machine}, {focus} and {keyStore} become this system's own words. num is the number field that
// belongs to a switch: [setting, min, max, unit, scale]. paths are the settings behind one row,
// when they aren't just its key and its number.
const SET = [
  { key: "greeting.text", area: "alerts", sec: "The start of every alert", title: "Main greeting", kind: "text",
    max: 40, help: "Said before the words. Leave it empty for no greeting." },
  { key: "project_names.enabled", area: "projects", sec: "Names", title: "Say the project name", kind: "bool",
    needsVoice: true, help: "“Hello from atlas” instead of just “Hello”." },
  { key: "voice", area: "voices", sec: "Main voice", title: "Main voice", kind: "own",
    show: (c) => voiceOf(c.voice).name },
  { key: "local.speed", area: "voices", sec: "Free voice", title: "Speaking speed", kind: "range", min: 0.7, max: 1.5,
    step: 0.05, help: "How fast the free voice talks. Lines are made again at the new speed." },
  { key: "local.max_chars", area: "voices", sec: "Free voice", title: "Longest line in the free voice", kind: "num",
    min: 40, max: 2000, unit: "characters", help: "Longer lines are cut at a word." },
  { key: "volume.auto", area: "sound", sec: "Volume", title: "Adjust the volume for alerts", kind: "bool",
    help: "Your own volume comes back right after. Off plays at whatever your {machine} is set to." },
  ...["speakers", "headphones"].map((device) => ({
    key: "volume." + device, area: "sound", sec: "Volume", title: device === "speakers" ? "{speakers}" : "{headphones}",
      kind: "own",
    paths: ["floor", "target", "cap"].map((stop) => `volume.${device}.${stop}`),
    show: (c) => Object.values(pickStops(c.volume[device])).join(", ") + "%",
      find: device + " floor target cap limit lowest highest",
  })),
  { key: "chime", area: "sound", sec: "Chime and repeat", title: "Chime", kind: "seg", options: CHIMES, tall: true,
    paths: ["chime", "chime_sound"], help: "A short sound before the voice, so you don't miss the first word." },
  { key: "repeat", area: "sound", sec: "Chime and repeat", title: "How many times", kind: "seg", options: TIMES,
    help: "Each alert is said this many times in a row." },
  { key: "sound.headphones", area: "sound", sec: "In earphones", title: "Softer sound in earphones", kind: "seg",
    options: { off: "Off", light: "Light", soft: "Soft", softest: "Softest" },
    help: "Less bass and less sharpness when earphones are connected." },
  { key: "quiet_times", area: "quiet", sec: "Quiet times by day", title: "Quiet times", kind: "own",
    paths: ["quiet_times", "quiet_hours.enabled", "quiet_hours.start", "quiet_hours.end"],
    find: "quiet hours night schedule", changed: (c) => c.quiet_hours.enabled || c.quiet_times.length > 0,
    show: (c) => shown("quiet_times", savedTimes(c)) },
  { key: "calls.mic", area: "quiet", sec: "When you're busy", title: "When a microphone is in use", kind: "bool",
    help: "{micApps}. Heads-up never listens." },
  { key: "calls.camera", area: "quiet", sec: "When you're busy", title: "When a camera is in use", kind: "bool",
    help: "Video calls and recordings." },
  { key: "calls.focus", area: "quiet", sec: "When you're busy", title: "{focusWhen}", kind: "bool",
    help: "{focusDesc}." },
  { key: "away.enabled", area: "quiet", sec: "When you're busy", title: "Only speak when you're away", kind: "bool",
    find: "idle", num: ["away.idle_seconds", 10, 3600, "seconds away"],
    help: "Stay silent if you used the keyboard or mouse recently." },
  { key: "location_lock", area: "quiet", sec: "Places", title: "Only speak at saved places", kind: "bool",
    find: "locations wifi network",
    help: "A place is known by its network. No GPS, and nothing leaves your {machine}." },
  { key: "cooldown_seconds", area: "quiet", sec: "Not too often", title: "Gap between alerts", kind: "num", min: 0,
    max: 3600, unit: "seconds", help: "If two come close together, the second is skipped." },
  { key: "max_per_hour", area: "quiet", sec: "Not too often", title: "Most alerts in an hour", kind: "num", min: 1,
    max: 120, find: "hourly limit", unit: "an hour", help: "Stops an agent that keeps repeating itself." },
  { key: "stop.quiet_minutes", area: "quiet", sec: "After you press Stop", title: "Quiet after a second Stop",
    kind: "num", min: 0, max: 240, unit: "minutes",
    help: "Press Stop twice within 10 seconds to pause alerts this long. 0 turns it off." },
  { key: "stop.shortcut", area: "quiet", sec: "After you press Stop", title: "Stop shortcut", kind: "text", max: 32,
    small: true, help: "Automatic is {stopKeys} (period). Or type your own, like ctrl+alt+s, or off." },
  { key: "hooks.permission", area: "agents", sec: "When alerts play by themselves",
    title: "An agent asks for permission", kind: "bool", find: "automatic alerts hooks",
    help: "Plays Approval while the question waits for you." },
  { key: "hooks.long_turn", area: "agents", sec: "When alerts play by themselves", title: "A long task finishes",
    kind: "bool", find: "automatic alerts hooks", num: ["hooks.long_turn_seconds", 1, 120, "min or longer", 60],
    help: "Plays Task complete, or Input needed if it ends with a question." },
  { key: "remind.enabled", area: "agents", sec: "When alerts play by themselves",
    title: "Remind me once if I don't answer", kind: "bool", find: "repeat unanswered",
    num: ["remind.after_minutes", 1, 60, "minutes later"], help: "Plays the question again one time." },
  { key: "live.enabled", area: "agents", sec: "What agents may say", title: "Let agents use their own words",
    kind: "bool", needsVoice: true,
    help: "Instead of the fixed words, an agent can say exactly what it needs. If that can't be spoken, the fixed words play." },
  { key: "say.place", area: "agents", sec: "What agents may say", title: "Say where it's from", kind: "bool",
    help: "Start with the project, thread or folder." },
  { key: "say.detail", area: "agents", sec: "What agents may say", title: "How much to say", kind: "seg",
    options: { short: "Short", brief: "Brief", detailed: "Detailed" },
    help: "Short says what is needed. Brief adds why. Detailed adds the rest." },
  { key: "agent_instructions", area: "agents", sec: "Your instructions", title: "Instructions for agents", kind: "own",
    show: (c) => c.agent_instructions ? count(c.agent_instructions.length, "character") : "None" },
  { key: "popup.enabled", area: "popup", sec: "Popup", title: "Show a popup when an agent needs an answer",
    kind: "bool", num: ["popup.seconds", 5, 120, "seconds"], help: "Answer without leaving what you're doing." },
  { key: "answer.popup", area: "popup", sec: "Popup", title: "Approve actions from the popup", kind: "bool",
    help: "Adds an Accept button. Your Mac asks you to confirm this first." },
  { key: "tray.enabled", area: "popup", sec: "Menu bar", title: "Menu bar icon", kind: "bool",
    num: ["tray.count", 1, 50, "recent alerts"], help: "Recent alerts, Mute and Stop from the menu bar." },
  { key: "tray.start_at_login", area: "popup", sec: "Menu bar", title: "Start at login", kind: "bool",
    help: "Show the icon when you log in." },
  { key: "live.daily_chars", area: "keys", sec: "Daily budget", title: "Most characters a day", kind: "num", min: 0,
    max: 20000, unit: "characters",
    help: "What agents' alerts may record by themselves, for each paid provider. 0 records nothing new." },
  { key: "live.max_chars", area: "keys", sec: "Daily budget", title: "Longest line in a paid voice", kind: "num",
    min: 40, max: 400, unit: "characters", help: "Longer lines cost more and are cut at a word." },
  { key: "live.fast", area: "keys", sec: "Daily budget", title: "Faster ElevenLabs model", kind: "bool",
    help: "Answers sooner and uses half the credits. Sounds a little flatter." },
];
const ROW = Object.fromEntries(SET.map((s) => [s.key, s]));

// The fields an alert, a project, or one alert in one project can have for itself.
const FIELD = {
  enabled: "On", words: "Words", voice: "Voice", "volume.speakers": "Volume on speakers",
  "volume.headphones": "Volume in headphones", chime: "Chime", repeat: "How many times", greeting: "Greeting",
  quiet_times: "Extra quiet times", say_name: "Say its name", spoken_name: "Name to say",
};
const SOUND = ["voice", "volume.speakers", "volume.headphones", "chime"];
const FIELDS = {
  alert: ["enabled", "words", ...SOUND, "repeat", "greeting", "quiet_times"],
  project: ["enabled", "say_name", "spoken_name", ...SOUND, "greeting", "quiet_times"],
  both: ["enabled", "words", ...SOUND, "repeat"],
};
const FROM = { "project alert": "Only here", project: "This project", alert: "This alert", everything: "Default" };

/* ---------- State ---------- */
let S = null; // the last answer of /api/state
const M = {
  area: "overview",
  sheet: null, // { alert, project, back } or { library: true, back }
  hear: null, // what Overview shows: { alert, project }
  example: "completed", // the alert a project's sheet is heard with
  drafts: new Map(), // typed or dragged, but not saved yet, by field
  errors: new Map(), // why a save failed, by field
  heard: new Map(), // answers of /api/resolve, by alert and project
  library: { tab: "local", query: "", voices: {}, error: null },
  menu: null, // the open menu: "side", "phone" or "areas"
  search: null, // { q, on } while the search list is open
  playing: null, // which play button started what is speaking
  sample: null, // which one is playing a sample here in the browser
  busy: null, // which button waits for a recording
  stopAgain: 0, // until when a second Stop means "stay quiet"
  theme: "auto", offline: false,
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const byId = (id) => document.getElementById(id);
const own = (o, k) => o != null && Object.hasOwn(o, k) ? o[k] : undefined;
const get = (o, path) => path.split(".").reduce(own, o);
const nest = (path, value) => path.reduceRight((inner, k) => ({ [k]: inner }), value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (n) => Number(n || 0).toLocaleString("en-US");
const count = (n, word) => `${num(n)} ${word}${n === 1 ? "" : "s"}`;
const list = (items, join = ", ") => items.filter(Boolean).join(join);
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const when = (t) => new Date(t).toDateString() === new Date().toDateString() ? "at " + clock(t)
  : "on " + new Date(t).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
const hour = (hhmm) => clock(new Date(2026, 0, 1, +hhmm.slice(0, 2), +hhmm.slice(3)));
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const covers = () => innerWidth < 1000; // the sheet lies over the page instead of beside it

// This system's own words: "Mac" or "PC", "Focus" or "Do Not Disturb", "Keychain" or "keyring".
const say = (text = "") => text.replace(/\{(\w+)\}/g, (_, k) => k === "stopKeys"
  ? S.words.os === "macOS" ? "Command+Option+." : "Ctrl+Alt+." : S.words[k] ?? k);
const alertName = (id) => ALERTS[id]?.[0] ?? id.replace(/_/g, " ");
const builtInWords = (id) => S.templates.find((t) => t.id === id)?.text ?? "";
const alertIds = () => [...S.templates.map((t) => t.id)].sort((a, b) => order(a) - order(b));
const order = (id) => (Object.keys(ALERTS).indexOf(id) + 1) || 99;
const projectNames = () => S.projects.map((p) => p.name);
const mutedUntil = () => Date.parse(S.config.muted_until) > Date.now() ? S.config.muted_until : null;

// A voice as the page shows it. Built-in voices are free to use; added ones are paid or local.
function voiceOf(id) {
  const built = own(S.voiceInfo, id), added = S.config.custom_voices.find((v) => v.id === id);
  if (built) return { id, name: built.speaker ?? id, accent: built.accent, gender: built.gender, provider: built.provider,
    built: true };
  return added ? { ...added, built: false } : { id, name: "A removed voice", accent: "", gender: "", provider: null,
    gone: true };
}
const about = (v) => list([v.accent, v.gender?.toLowerCase()]);
const voiceName = (id) => list([voiceOf(id).name, voiceOf(id).accent]);
const canRecord = (provider) => provider === "local" ? S.local.ready : Boolean(S.keys[provider]);
const anyVoice = () => S.local.ready || Object.values(S.keys).some(Boolean);
const paid = (v) => !v.built && !v.gone && v.provider !== "local";
const leftToday = (provider) => Math.max(0, S.config.live.daily_chars - (S.usage.today[provider] ?? 0));

/* ---------- Talking to the server ---------- */
async function api(path, body) {
  let reply;
  try {
    reply = await fetch(path, body && {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    M.offline = true;
    throw new Error("the settings page has stopped");
  }
  M.offline = false;
  const answer = await reply.json();
  if (!reply.ok) throw new Error(answer.error || reply.statusText);
  return answer;
}

// Saves run one after another. A failed one leaves its reason beside its field, with the typed text.
let saving = Promise.resolve();
function save(body, key, { path = "/api/config", keep = false, done } = {}) {
  const sent = M.drafts.get(key);
  const job = saving.then(() => api(path, body));
  saving = job.catch(() => {});
  return job.then((answer) => {
    const state = answer.state ?? answer;
    if (state.config) S = state;
    M.errors.delete(key);
    if (same(M.drafts.get(key), sent)) M.drafts.delete(key);
    draw();
    listenAgain();
    if (done) toast(typeof done === "function" ? done(answer) : done);
    return true;
  }, (error) => {
    const text = plain(error.message);
    if (!keep && same(M.drafts.get(key), sent)) M.drafts.delete(key);
    M.errors.set(key, text);
    draw();
    if (!$(`[data-err="${CSS.escape(key ?? "")}"]`)) toast("Not saved: " + text);
    return false;
  });
}
// Server messages name the setting first; beside the field that is noise.
const plain = (text) => text.replace(/^[^:]*: (?=[A-Z])/, "").replace(/^Use Number/, "Use a number");

let looks = 0;
// What an alert would say and do now. Every winning value comes from here, never from this page.
async function look(alert, project, set) {
  const key = `${alert}|${project}`, mine = ++looks;
  try {
    const answer = await api("/api/resolve", { alert, project: project || undefined, set });
    if ((M.heard.get(key)?.at ?? 0) < mine) M.heard.set(key, { ...answer, at: mine });
  } catch { /* the last answer stays; an unfinished edit is not an answer */ }
}
const heard = (alert, project) => M.heard.get(`${alert}|${project}`);
// The displays on screen: Overview's and the sheet's.
function displays() {
  const out = [];
  if (M.area === "overview" && M.hear) out.push([M.hear.alert, M.hear.project]);
  if (M.sheet && !M.sheet.library) out.push([M.sheet.alert || M.example, M.sheet.project]);
  return out;
}
async function listenAgain(set) {
  await Promise.all(displays().map(([alert, project]) => look(alert, project, set)));
  draw();
}

let stateAsked = 0, themeChanges = 0;
async function refresh() {
  const before = saving, theme = themeChanges;
  stateAsked = Date.now();
  try {
    await before;
    const state = await api("/api/state");
    if (before !== saving || theme !== themeChanges) return false;
    S = state;
    M.hear ??= { alert: S.history[0]?.status ?? "review", project: S.history.find((h) => h.project)?.project ?? "" };
    if (!own(ALERTS, M.hear.alert)) M.hear.alert = "review";
    syncTheme();
    draw();
    watchDownload();
    await listenAgain();
    return true;
  } catch {
    draw();
    return false;
  }
}

/* ---------- What the person changed ---------- */
const kindOf = (alert, project) => alert && project ? "both" : project ? "project" : "alert";
// The value set at this exact level, or undefined when it follows the rest.
function chosen(field, alert, project) {
  const c = S.config;
  if (!project) {
    if (field === "enabled") return c.statuses[alert] === false ? false : undefined;
    if (field === "words") return own(c.wording, alert);
    return get(own(c.alerts, alert), field);
  }
  if (field === "say_name") return c.project_names.muted.includes(project) ? false : undefined;
  if (field === "spoken_name") return own(c.project_names.aliases, project);
  const level = own(c.projects, project);
  return get(alert ? own(level?.alerts, alert) : level, field);
}
// Where a field lives in the settings file, for saving it and for resetting it by name.
const pathOf = (field, alert, project) => [
  ...(project ? ["projects", project] : []), ...(alert ? ["alerts", alert] : []), ...field.split("."),
];
const nameOf = (...at) => pathOf(...at).join(".");
// What a set field goes back to on reset. The server works it out.
function behind(field, alert, project) {
  if (field === "say_name" || (field === "enabled" && !project)) return true;
  if (field === "spoken_name") return S.projects.find((p) => p.name === project)?.default_name ?? project;
  if (field === "words" && !project) return builtInWords(alert);
  if (field === "quiet_times") return []; // extra ones add to the rest, so without them there are none
  return S.was[nameOf(field, alert, project)];
}
// The value for everything, which a project follows when it has none of its own.
const everything = (field) => ({
  enabled: true, voice: S.config.voice, chime: S.config.chime ? S.config.chime_sound : "off",
    greeting: S.config.greeting.text,
  "volume.speakers": null, "volume.headphones": null, quiet_times: [],
}[field]);
const setFields = (alert, project) => FIELDS[kindOf(alert, project)].filter((f) =>
  chosen(f, alert, project) !== undefined);

function shown(field, value) {
  if (field === "enabled" || field === "say_name") return value ? "on" : "off";
  if (field === "voice") return voiceOf(value).name;
  if (field === "chime") return CHIMES[value];
  if (field === "repeat") return TIMES[value];
  if (field === "quiet_times") return value?.length ? count(value.length, "quiet time") : "none";
  if (field.startsWith("volume.")) return value == null ? "your main volume" : value + "%";
  return value ? `“${value}”` : "none";
}
// The few words beside a row: what is different there.
function summary(alert, project, skip) {
  const texts = {
    enabled: (v) => v ? "On" : "Off", words: () => "Own words", greeting: (v) => v ? "Own greeting" : "No greeting",
    quiet_times: () => "Quiet times", say_name: () => "No name", "volume.headphones": (v) => v + "% headphones",
  };
  return setFields(alert, project).filter((f) => f !== skip).map((f) => {
    const value = chosen(f, alert, project);
    return texts[f]?.(value) ?? shown(f, value);
  });
}
const alertsIn = (project) => alertIds().filter((id) => setFields(id, project).length);

const pathsOf = (s) => s.paths ?? [s.key, ...(s.num ? [s.num[0]] : [])];
const isMine = (s) => s.changed ? s.changed(S.config)
  : pathsOf(s).some((p) => !same(get(S.config, p), get(S.defaults, p)));
const pickStops = ({ floor, target, cap }) => ({ floor, target, cap });
function shownRow(s, c) {
  if (s.show) return s.show(c);
  const value = s.key === "chime" ? (c.chime ? c.chime_sound : "off") : get(c, s.key);
  const extra = s.num && !same(get(S.config, s.num[0]), get(S.defaults, s.num[0]))
    ? `${get(c, s.num[0]) / (s.num[4] ?? 1)} ${s.num[3]}` : "";
  if (s.kind === "bool") return list([value ? "on" : "off", extra]);
  if (s.kind === "seg") return s.options[value];
  if (s.kind === "range") return speed(value);
  if (s.kind === "num") return `${num(value)} ${s.unit}`;
  return value ? `“${value}”` : "none";
}
const speed = (v) => Number(v).toFixed(2).replace(/0$/, "") + "×";

function changes() {
  const out = [];
  for (const s of SET) {
    if (isMine(s)) out.push({
      row: s, group: "Everything", area: s.area, title: say(s.title), now: shownRow(s, S.config),
        was: shownRow(s, S.defaults),
      go: `data-act="goto" data-key="${s.key}"`, undo: `data-act="resetRow" data-key="${s.key}"`,
    });
  }
  const add = (alert, project) => {
    for (const f of setFields(alert, project)) {
      const both = alert && project, label = f === "enabled" ? "" : FIELD[f];
      out.push({
        field: [f, alert, project], group: project || alertName(alert), area: project ? "projects" : "alerts",
        title: both ? list([alertName(alert), label.toLowerCase()]) : label || (project ? "This project" : "This alert"),
        now: shown(f, chosen(f, alert, project)), was: shown(f, behind(f, alert, project)),
        go: at("open", alert, project, f), undo: at("resetField", alert, project, f),
      });
    }
  };
  for (const id of alertIds()) add(id, "");
  for (const project of projectNames()) {
    add("", project);
    for (const id of alertIds()) add(id, project);
  }
  return out;
}
const at = (act, alert, project, field) =>
  `data-act="${act}" data-alert="${esc(alert)}" data-project="${esc(project)}"${field ? ` data-f="${field}"` : ""}`;

/* ---------- Pieces ---------- */
const stroke = (d, size = 20, box = 22, width = 1.6) => `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}"
  aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round"
  stroke-linejoin="round"/></svg>`;
const solid = (d) => `<svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true"><path d="${d}"
  fill="currentColor"/></svg>`;
const ICON = {
  play: solid("M1 .8l8.2 5.2L1 11.2z"),
  stop: solid("M2.5 .5h6a2 2 0 012 2v7a2 2 0 01-2 2h-6a2 2 0 01-2-2v-7a2 2 0 012-2z"),
  x: stroke("M1.5 1.5l9 9M10.5 1.5l-9 9", 12, 12, 1.8),
  down: stroke("M1.5 3.2L5 6.8l3.5-3.6", 10, 10, 1.7),
  back: stroke("M8 1L2.5 6 8 11", 12, 12, 1.8),
  find: stroke("M10.5 6a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0M9.5 9.5L13 13", 14, 14),
  moon: (size) => stroke(AREAS[5][2], size),
};
const LOGO = `<svg class="logo" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="15"
  fill="#211C1A"/>
  <g fill="none" stroke="#D3A4F0"><circle cx="32" cy="32" r="22" stroke-width="3" opacity=".42"/>
  <circle cx="32" cy="32" r="14.5" stroke-width="3.5" opacity=".85"/></g><circle cx="32" cy="32" r="7.5"
    fill="#E3B2EA"/></svg>`;

// A control shows what is typed, else what is saved. An error sits beside its control and names it.
const held = (key, saved) => M.drafts.has(key) ? M.drafts.get(key) : saved;
const errorId = (key) => "err-" + key.replace(/[^\w-]/g, "_");
const fault = (key) => M.errors.has(key) ? ` aria-invalid="true" aria-describedby="${errorId(key)}"` : "";
const err = (key) => M.errors.has(key)
  ? `<p class="err" role="alert" id="${errorId(key)}" data-err="${esc(key)}">${esc(M.errors.get(key))}</p>` : "";

const sw = (on, attrs, label, off) => `<span class="switch"><input type="checkbox" role="switch" ${attrs}
  aria-label="${esc(label)}"${on ? " checked" : ""}${off ? " disabled" : ""}><i></i></span>`;
const segs = (options, value, name, attrs, mine, label) => `<div class="seg${mine ? " mine" : ""}" role="radiogroup"
  aria-label="${esc(label)}">${Object.entries(options).map(([id, text]) => `<label><input type="radio" name="${esc(name)}"
  value="${id}" ${attrs}${id === String(value) ? " checked" : ""}><span>${text}</span></label>`).join("")}</div>`;
const optionList = (options, value) => options.map(([id, text]) =>
  `<option value="${esc(id)}"${id === value ? " selected" : ""}>${esc(text)}</option>`).join("");
const pickText = (text, options, value, act, label) => `<span class="pick"><span>${esc(text)}</span>${ICON.down}<select
  data-ch="${act}" aria-label="${esc(label)}">${optionList(options, value)}</select></span>`;
const share = (value, min, max) => ((value - min) / (max - min || 1) * 100).toFixed(1);
const slider = (value, [min, max, step = 1], attrs, label, text) => `<div class="slide"><input type="range" min="${min}"
  max="${max}" step="${step}" value="${value}" style="--p:${share(value, min, max)}%" ${attrs} aria-label="${esc(label)}"
  aria-valuetext="${esc(text)}"><output>${esc(text)}</output></div>`;
const playing = (id) => M.sample === id || (S.playing && M.playing === id);
// A round play button. It turns into Stop while its own sound plays, and waits while a line is recorded.
const playBtn = (id, attrs, label, cls = "") => `<button class="round ${cls}" ${playing(id) ? 'data-act="stop"' : attrs}
  data-play="${esc(id)}" aria-label="${esc(playing(id) ? "Stop" : label)}"${M.busy === id ? ' aria-busy="true"' : ""}
  >${playing(id) ? ICON.stop : ICON.play}</button>`;
const alertChoices = () => alertIds().map((id) => [id, alertName(id)]);
const projectChoices = () => projectNames().map((name) => [name, name]);
const goto = (key, text) => `<button class="link" data-act="goto" data-key="${key}">${text}</button>`;

/* ---------- You will hear ---------- */
// The server's reasons, as sentences.
function why(reason, alert, project) {
  const clean = (t) => t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".");
  if (!reason) return "";
  if (reason.startsWith("voice alerts are switched off")) return "Heads-up is off.";
  if (reason.startsWith("disabled by")) return "HEADS_UP_DISABLED=1 is set, so nothing plays.";
  if (reason.startsWith("no sound output")) return `This ${S.words.machine} has no sound output right now.`;
  if (reason.startsWith("muted until")) return mutedUntil() ? `Muted until ${clock(mutedUntil())}.` : clean(reason);
  if (reason === "this project is switched off") return `${project || "This project"} is silenced.`;
  const off = reason.match(/^the "(\w+)" alert is switched off( for this project)?/);
  if (off) return `${alertName(off[1])} is off${off[2] && project ? " in " + project : ""}.`;
  const quiet = reason.match(/^quiet (?:hours|time) \(([\d:]+)–([\d:]+)\)/);
  if (quiet) return quiet[1] === quiet[2] ? "Quiet all day." : `Quiet time until ${hour(quiet[2])}.`;
  if (reason.startsWith("location lock is on")) return "It only speaks at saved places, and none is saved yet.";
  if (reason === "not at a saved location") return "You are not at a saved place.";
  if (reason.startsWith("you're at the keyboard")) return "You're at the keyboard. It speaks when you step away.";
  const gap = reason.match(/^cooldown \((\d+)s/);
  if (gap) return `Another alert played less than ${count(+gap[1], "second")} ago.`;
  const most = reason.match(/^hourly limit reached \((\d+)/);
  return most ? `The limit of ${most[1]} alerts an hour is reached.` : clean(reason);
}
// Why the line above isn't the one that was asked for.
function noteText(note, voice) {
  const v = voiceOf(voice);
  if (/^no \w+ key/.test(note)) return `${esc(v.name)} needs ${v.provider === "sarvam" ? "a Sarvam"
    : "an ElevenLabs"} key to
    say this, so you hear the line above instead. ${goto("keys", "Add a key")}`;
  if (/local voice/.test(note) && !S.local.ready) return `${esc(v.name)} needs the free voice on this ${S.words.machine}, so
    you hear the line above instead. ${goto("local.speed", "Get the free voice")}`;
  if (/budget|daily|limit/.test(note)) return `An agent's alert would use the line above, because ${esc(note)}.`;
  return `You hear the line above instead: ${esc(note)}.`;
}

function hear(alert, project, big) {
  const h = heard(alert, project), cls = `hear${big ? " hero" : ""}`;
  const head = big ? `<span>${pickText(alertName(alert), alertChoices(), alert, "hearAlert", "Alert to hear")} in
      ${pickText(project || "every project", [["", "every project"], ...projectChoices()], project, "hearProject",
        "Project to hear")}</span>`
    : M.sheet && !M.sheet.alert ? `<span>for ${pickText(alertName(alert), alertChoices(), alert, "example",
      "Example alert")}</span>` : "";
  if (!h) return `<section class="${cls}" aria-label="You will hear"><div class="hear-top"><h3>You will
    hear</h3>${head}</div>
    <div class="score"></div><p class="say"><span>Checking</span></p><div class="hear-foot"></div></section>`;

  const { words, greeting, chime, repeat, voice, volume } = h.fields, { device } = h.output;
  const spoken = [words.value, builtInWords(alert)].find((t) => h.line.endsWith(t)) ?? h.line;
  const hello = h.line.slice(0, h.line.length - spoken.length).trim(), loud = volume[device];
  // The main greeting takes the project's name, so its source is the project when the name was set there.
  const named = project && greeting.from === "everything" && S.config.project_names.enabled
    && ["say_name", "spoken_name"].find((f) => chosen(f, "", project) !== undefined);
  const id = `${alert}|${project}`, chars = h.recording?.chars ?? 0, level = h.output.volume;
  const record = chars > 0 && canRecord(h.recording.provider);
  const jump = (f, from) => `${at("jump", alert, project, f)} data-from="${from}"`;
  const part = (f, from, kind, text, label) => `<button class="${from === "everything" ? "" : "mineseg"}" ${jump(f, from)}
    aria-label="${esc(label)}, ${FROM[from]}. Change it"><span class="bars" data-kind="${kind}" data-text="${esc(text)}"
    data-vol="${level ?? 50}" data-seed="${voice.value.length + voice.value.charCodeAt(4)}"></span><b>${esc(label)}</b>
    <small>${FROM[from]}</small></button>`;
  const fact = (f, from, text) => `<button class="fact${from === "everything" ? "" : " mineseg"}" ${jump(f, from)}
    aria-label="${esc(text)}, ${FROM[from]}. Change it"><b>${esc(text)}</b><small>${FROM[from]}</small></button>`;
  const speaker = voiceOf(voice.value);

  return `<section class="${cls}${h.plays ? "" : " silent"}${playing(id) ? " live" : ""}" aria-label="You will hear">
    <div class="hear-top"><h3>You will hear</h3>${head}<span class="r">${S.device.name === "unknown" ? ""
      : (device === "headphones" ? "In " : "On ") + device}</span></div>
    <div class="score">
      ${part("chime", chime.from, "chime", chime.value, chime.value === "off" ? "No chime" : CHIMES[chime.value])}
      ${part(named || "greeting", named ? "project" : greeting.from, hello ? "voice" : "flat", hello,
        hello ? "Greeting" : "No greeting")}
      ${part("words", words.from, "voice", spoken, "Words")}
      ${part("repeat", repeat.from, repeat.value > 1 ? "again" : "flat", "", TIMES[repeat.value])}
    </div>
    <p class="say">“${esc(h.line)}”</p>
    <div class="hear-foot">
      <button class="play" ${playing(id) ? 'data-act="stop"' : at("play", alert, project)}${M.busy === id
        ? ' aria-busy="true"' : ""} >${playing(id) ? ICON.stop + "Stop"
        : ICON.play + (M.busy === id ? "Recording" : record ? "Record and play"
          : h.plays ? "Play" : "Play anyway")}</button>
      <div>${fact("voice", voice.from, big ? voiceName(voice.value) : speaker.name)}
      ${fact("volume." + device, loud.from, level == null ? "Your volume" : level + "% volume")}</div>
    </div>
    ${h.plays ? "" : `<div class="hush">${ICON.moon(17)}<span>Silent now. ${esc(why(h.reason, alert,
      project))}</span></div>`}
    ${record ? `<p class="cost">${esc(speaker.name)} is a paid ${PROVIDER[h.recording.provider]} voice. This line is new,
      so it needs <strong>${count(chars, "character")}</strong> once. You have ${num(h.recording.left)} of
      ${num(S.config.live.daily_chars)} left today.${chars > h.recording.left ? " Playing it here records it anyway."
        : ""}</p>` : ""}
    ${h.note ? `<p class="cost">${noteText(h.note, voice.value)}</p>` : ""}
  </section>`;
}

// Draws the bars to fit. The shape follows the letters and the height follows the volume.
const BARS = {
  chime(i, n, text) {
    const fade = { system: 9, soft: 14, bell: 7, wood: 2.2, drop: 5 }[text];
    if (!fade) return 0;
    if (text === "soft") return Math.sin(Math.min(1, i / 5) * 1.57) * Math.exp(-Math.max(0, i - 5) / fade) * .7;
    return Math.exp(-i / fade) + (text === "bell" && i % 3 === 1 ? .16 : 0) + (text === "drop" ? { 6: .5, 7: .3 }[i] ?? 0
      : 0);
  },
  voice(i, n, text, seed) {
    const c = text[Math.floor(i / n * text.length)]?.toLowerCase() ?? " ",
      wobble = Math.abs(Math.sin((i + 1) * 12.99 + seed * 3.1));
    return c === " " ? .08 : /[.,!?]/.test(c) ? .05 : /[aeiou]/.test(c) ? .62 + wobble * .38 : .24 + wobble * .42;
  },
  again: (i, n, text, seed) => BARS.voice(i, n, "again", seed) * .75,
  flat: () => 0,
};
function paint() {
  for (const el of $$(".bars")) {
    const { kind, text, vol, seed } = el.dataset, wide = el.clientWidth, high = el.clientHeight;
    const drawn = [kind, text, vol, seed, wide, high].join("|"), n = Math.max(1, Math.floor((wide + 2) / 5));
    if (el.drawn === drawn) continue;
    el.drawn = drawn;
    el.innerHTML = Array.from({ length: n }, (_, i) => {
      const h = BARS[kind](i, n, text, +seed) * (.35 + vol / 100 * .75) * high;
      return `<i style="height:${Math.max(3, h).toFixed(1)}px"></i>`;
    }).join("");
  }
}

/* ---------- Quiet times ---------- */
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
// The page shows one list. Every day's quiet hours come first; the file keeps them apart for older versions.
const savedTimes = (c = S.config) => [
  ...(c.quiet_hours.enabled ? [{ daily: true, days: Object.keys(DAYS), start: c.quiet_hours.start,
    end: c.quiet_hours.end }] : []),
  ...c.quiet_times,
];
function timesBody(rows) {
  const [first, ...rest] = rows, daily = first?.daily && first.days.length === 7 && first.start !== first.end;
  return daily ? { quiet_hours: { enabled: true, start: first.start, end: first.end }, quiet_times: rest }
    : { quiet_hours: { enabled: false }, quiet_times: rows.map(({ days, start, end }) => ({ days, start, end })) };
}
function windowRows(rows, attrs, key, who) {
  const row = (w, i) => `<div class="win" role="group" aria-label="${w.daily ? "Quiet time, every day"
    : `Quiet time ${i + 1}`}">
    <div class="days" role="group" aria-label="Days">${Object.entries(DAYS).map(([id, name]) =>
      `<label><input type="checkbox" data-ch="winDay" ${attrs} data-i="${i}" data-day="${id}"
        aria-label="${name}"${w.days.includes(id) ? " checked" : ""} ><span>${name[0]}</span></label>`).join("")}</div>
    <input class="in" type="time" value="${w.start}" data-ch="winTime" data-end="start" ${attrs} data-i="${i}"
      aria-label="Quiet from" ><span class="unit">to</span><input class="in" type="time" value="${w.end}"
        data-ch="winTime" data-end="end" ${attrs} data-i="${i}" aria-label="Quiet until">
    <button class="round" data-act="winDel" ${attrs} data-i="${i}" aria-label="Remove this quiet time">${ICON.x}</button>
    ${w.daily ? '<span class="unit">Every day</span>' : w.start === w.end ? '<span class="unit">All day</span>'
      : ""}</div>`;
  return rows.map(row).join("") + err(key) + (rows.length < 10
    ? `<button class="btn" data-act="winAdd" ${attrs}>Add a quiet time${who ? " for " + esc(who) : ""}</button>`
    : '<p class="hint">That is all 10. Remove one to add another.</p>');
}
function weekHTML(rows) {
  const now = new Date(), today = (now.getDay() + 6) % 7, ids = Object.keys(DAYS), pct = (m) => (m / 14.4).toFixed(2);
  const bar = (a, b) => `<i style="left:${pct(a)}%;width:${pct(b - a)}%"></i>`;
  const strip = (w, d) => {
    const a = mins(w.start), b = mins(w.end), on = w.days.includes(ids[d]);
    if (a < b) return on ? bar(a, b) : "";
    return (on ? bar(a, 1440) : "") + (w.days.includes(ids[(d + 6) % 7]) ? bar(0, b) : "");
  };
  return `<div class="week" role="img" aria-label="Your week, with quiet times filled in">${Object.values(DAYS).map((name,
    d) => `
    <span class="${d === today ? "today" : ""}">${name.slice(0,
      3)}</span><div class="day">${rows.map((w) => strip(w, d)).join("")}
    ${d === today ? `<i class="now" style="left:${pct(now.getHours() * 60 + now.getMinutes())}%"></i>`
      : ""}</div>`).join("")}
    <span></span><div class="hrs">${["00:00", "06:00", "12:00", "18:00", "00:00"].map((t) =>
      `<span>${hourMark(t)}</span>`).join("")}
    </div></div>`;
}
const hourMark = (t) => new Date(2026, 0, 1, +t.slice(0, 2)).toLocaleTimeString([], { hour: "numeric" }).toLowerCase();

/* ---------- One field in the sheet ---------- */
const fieldKey = (...at) => at.join("|");
const fieldAttrs = (f, alert, project) => `data-ch="field" data-k="${esc(fieldKey(f, alert, project))}" data-f="${f}"
  data-alert="${esc(alert)}" data-project="${esc(project)}"${fault(fieldKey(f, alert, project))}`;
// Where a field's value comes from when it isn't set here. For an alert the server says.
function follows(f, alert, project) {
  if (f === "say_name" || f === "spoken_name") return { value: behind(f, alert, project), from: "everything" };
  const found = alert && f !== "quiet_times" ? get(heard(alert, project)?.fields, f) : null;
  if (found) return found;
  return { value: { words: builtInWords(alert), repeat: S.config.repeat }[f] ?? everything(f), from: "everything" };
}
function field(f, alert, project) {
  const key = fieldKey(f, alert, project), saved = chosen(f, alert, project), mine = saved !== undefined;
  const now = mine ? { value: saved } : follows(f, alert, project), value = held(key, now.value);
  const attrs = fieldAttrs(f, alert, project), back = mine ? shown(f, behind(f, alert, project)) : "";
  const name = f !== "enabled" || !project ? FIELD[f] : alert ? `On in ${project}` : `Alerts from ${project}`;
  const short = back && f !== "quiet_times" && back.length <= 16;
  const state = mine ? `<button class="state" ${at("resetField", alert, project, f)} aria-label="Reset ${esc(name)} to
      ${esc(back)}">Reset${short ? " to " + esc(back) : ""}</button>`
    : now.from === "everything" ? '<span class="state">Default</span>'
    : `<button class="state" ${at("open", now.from === "alert" ? alert : "", now.from === "project" ? project : "",
    f)}>From
      ${esc(now.from === "alert" ? alertName(alert) : project)}</button>`;
  const box = (body, extra = "") => `<div class="fld${mine ? " mark" : ""}" id="f-${f}"><div class="fh"><span
    class="t">${esc(name)}</span>${extra}${state}</div>${body}${err(key)}</div>`;

  if (f === "enabled" || f === "say_name") {
    const note = f === "say_name" ? S.config.project_names.enabled ? "" : `Names are off for every project.
        ${goto("project_names.enabled", "Turn them on")}`
      : alert ? "" : value ? "Turn off to silence this project" : "Silenced. None of its alerts play";
    return `<div class="fld line${mine ? " mark" : ""}" id="f-${f}"><div><div class="t">${esc(name)}</div>
      ${note ? `<div class="d">${note}</div>` : ""}${err(key)}</div>${state}${sw(value, attrs, name)}</div>`;
  }
  const cls = `in${mine || M.drafts.has(key) ? "" : " dflt"}`,
    size = (max) => `<span class="count num">${value.length} of ${max}</span>`;
  if (f === "words") {
    return box(`<textarea class="${cls}" rows="2" maxlength="120" ${attrs} aria-label="Words">\n${esc(value)}</textarea>`,
      size(120));
  }
  if (f === "greeting" || f === "spoken_name") {
    const set = f === "greeting" && (mine || M.drafts.has(key));
    return box(`<input class="${cls} wide" maxlength="40" value="${esc(value)}" ${attrs} aria-label="${name}"
      autocomplete="off" placeholder="${f === "greeting" ? "No greeting" : "As the folder is named"}">
      ${set ? '<p class="hint">Said as you write it, without the project name.</p>' : ""}`, set ? size(40) : "");
  }
  if (f === "voice") {
    const group = (label, voices) => voices.length ? `<optgroup label="${label}">${optionList(voices.map((v) =>
      [v.id, `${v.name}, ${about(v)}`]), mine ? value : null)}</optgroup>` : "";
    const added = S.config.custom_voices.map((v) => voiceOf(v.id)), other = mine ? behind(f, alert, project) : now.value;
    const from = mine || now.from === "everything" ? "Default" : "From " + (now.from === "alert" ? alertName(alert)
      : project);
    return box(`<div class="with"><span class="pickbox"><select class="${cls}" ${attrs} aria-label="Voice">
      <option value="">${esc(`${from}: ${voiceName(other)}`)}</option>
      ${voiceOf(value).gone ? group("Not here any more", [voiceOf(value)]) : ""}
      ${group("Built in", Object.keys(S.voiceInfo).map(voiceOf))}
      ${group(`On this ${S.words.machine}, free`, added.filter((v) => !paid(v)))}${group("Paid",
        added.filter(paid))}</select>
      ${ICON.down}</span>${playBtn("voice " + value, `data-act="sample" data-v="${esc(value)}"`,
        `Hear ${voiceOf(value).name}`)}</div>
      ${voiceOf(value).gone ? '<p class="hint">You removed this voice, so the next choice up speaks instead.</p>' : ""}`);
  }
  if (f.startsWith("volume.")) {
    const { floor, target, cap } = S.config.volume[f.slice(7)], set = value != null;
    const spot = Math.max(floor, Math.min(value ?? target, cap));
    return box(`<div class="${mine ? "mine" : ""}">${slider(spot, [floor, cap], attrs, name,
      set ? spot + "%" : "Auto")}</div>`, `<span class="count num">${set ? `${floor} to ${cap}%`
        : "Same as main"}</span>`);
  }
  if (f === "chime") return box(segs(CHIMES, value, "r-" + key, attrs, mine, "Chime"));
  if (f === "repeat") return box(segs(TIMES, value, "r-" + key, attrs, mine, FIELD.repeat));
  return box(`<p class="hint above">Added to your main quiet times.</p>${windowRows(held(key, saved ?? []),
    `data-f="${f}" data-alert="${esc(alert)}" data-project="${esc(project)}"`, key,
      alert ? alertName(alert) : project)}`);
}

/* ---------- The sheet ---------- */
const has = (parts, n, none) => `<span class="has${parts.length ? " yes" : ""}">${parts.length
  ? `${n > 1 ? `<span class="few">${count(n, "change")}</span>` : ""}<span>${esc(parts.join(", "))}</span>`
  : esc(none)}</span>`;
const item = (name, own, open, none, { end = "", off = false } = {}) => `<div class="item slim${off ? " off" : ""}">
  <button class="open" ${open}>${esc(name)}</button><div class="end">${has(own, own.length, none)}${end}</div></div>`;
const sheetName = ({ alert, project }) => `${alert ? alertName(alert) : "All alerts"} in ${project || "every project"}`;

function sheetHTML() {
  if (M.sheet.library) return libraryHTML();
  const { alert, project, back } = M.sheet, kind = kindOf(alert, project), mine = setFields(alert, project).length;
  const alerts = [...(project ? [["", "All alerts"]] : []), ...alertChoices()];
  const projects = [...(alert ? [["", "every project"]] : []), ...projectChoices()];
  const last = S.history.find((h) => h.project === project);
  const text = kind === "alert" ? ALERTS[alert]?.[1] : kind === "both"
    ? "Changes here count only for this alert in this project"
    : last ? "Last alert " + when(last.t) : "";
  const inside = kind === "alert" && projectNames().length ? `<h3 class="grp">Different in one project?</h3>
      <p class="hint above">Open a project to change ${esc(alertName(alert))} only there.</p>
      ${projectNames().map((p) => item(p, summary(alert, p), at("open", alert, p), "Same as above")).join("")}`
    : kind === "project" ? `<h3 class="grp">Each alert in ${esc(project)}</h3>${alertIds().map((id) => {
      const only = chosen("enabled", id, project), on = held(fieldKey("enabled", id, project),
        only ?? S.config.statuses[id]);
      return item(alertName(id), summary(id, project), at("open", id, project), "", {
        off: !on, end: sw(on, fieldAttrs("enabled", id, project), `${alertName(id)} in ${project}`),
      }) + err(fieldKey("enabled", id, project));
    }).join("")}` : "";
  return `<header><div>${back ? `<button class="link back" data-act="back">${ICON.back}${esc(back.alert && back.project
      ? sheetName(back) : back.alert ? alertName(back.alert) : back.project)}</button>` : ""}
      <h2>${pickText(alert ? alertName(alert) : "All alerts", alerts, alert, "toAlert", "Alert")}
      <span class="in-word">in</span> ${pickText(project || "every project", projects, project, "toProject",
        "Project")}</h2>
      <p>${esc(text)}</p></div>${CLOSE}</header>
    <div class="body" id="body-${esc(`${alert}-${project}`)}">${hear(alert || M.example, project)}
      ${FIELDS[kind].map((f) => field(f, alert, project)).join("")}
      ${mine > 1 ? `<p class="more"><button class="link" ${at("resetHere", alert, project)}>Reset all ${mine} changes
        here</button></p>` : ""} ${inside}</div>`;
}
const CLOSE = `<button class="round" data-act="close" aria-label="Close">${ICON.x}</button>`;

const TABS = () => ({ local: `On this ${S.words.machine}`, ...PROVIDER });
function libraryHTML() {
  const { tab, query, voices, error } = M.library, q = query.trim().toLowerCase();
  const found = voices[tab]?.filter((v) => [v.name, v.accent, v.gender,
    v.about].join(" ").toLowerCase().includes(q)).slice(0, 80);
  const added = new Set(S.config.custom_voices.map((v) => v.provider + ":" + v.provider_id));
  const voice = (v) => {
    const id = `sample ${v.provider}:${v.provider_id}`,
      detail = [list([v.accent, v.gender?.toLowerCase()]), v.about].filter(Boolean).join(". ");
    return `<div class="voice plain"><div><div class="t">${esc(v.name)}</div><div class="d">${esc(detail)}</div></div><div
      class="end">
      ${v.preview ? playBtn(id, `data-act="listen" data-src="${esc(v.preview)}"`, `Hear ${v.name}`) : ""}
      ${added.has(v.provider + ":" + v.provider_id) ? '<span class="state">Added</span>'
        : `<button class="btn" data-act="addVoice" data-v="${esc(v.provider_id)}" aria-label="Add
        ${esc(v.name)}">Add</button>`}</div></div>`;
  };
  const voicesHTML = tab === "elevenlabs" && !S.keys.elevenlabs
    ? `<div class="empty"><b>Add your ElevenLabs key first</b>Then your own voices show up here.<p><button class="btn"
    data-act="goto" data-key="keys">Go to keys</button></p></div>`
    : error ? `<p class="err" role="alert">The voices couldn't be loaded: ${esc(error)}</p>`
    : !found ? '<p class="empty">Loading voices</p>' : found.map(voice).join("")
    || '<p class="empty">No voice matches that.</p>';
  const note = {
    local: `These run on your ${S.words.machine} for free. ${S.local.ready ? ""
      : `Get the free voice in Voices before they can speak
      alerts. `}Alpha and Omega are Hindi voices reading English, so hear them first.`,
    elevenlabs: `Voices in your ElevenLabs account. To use one from their library, add it to My Voices on elevenlabs.io and open
      this list again. Recording uses your characters.`,
    sarvam: "Indian English voices. Add one, then play it in Voices to hear it. That takes a Sarvam key and about 30 characters.",
  }[tab];
  return `<header><div><h2>Add a voice</h2><p>${tab === "sarvam" ? "Adding a voice is free."
    : "Hearing a sample is free."}</p></div>${CLOSE}</header>
    <div class="body" id="body-library">
    ${segs(TABS(), tab, "libtab", 'data-ch="libTab"', false, "Where the voice comes from")}
    <input class="in wide apart" type="search" placeholder="Search by name or accent" value="${esc(query)}"
      data-in="library" aria-label="Search voices">${err("library")}${voicesHTML}<p class="hint">${note}</p></div>`;
}

/* ---------- Rows ---------- */
const resetBtn = (s, text) => `<button class="state" data-act="resetRow" data-key="${s.key}" aria-label="Reset
  ${esc(say(s.title))} to ${esc(shownRow(s, S.defaults))}">Reset${text ? " to " + esc(text) : ""}</button>`;
const stateOf = (s) => !isMine(s) ? '<span class="state">Default</span>'
  : resetBtn(s, s.kind === "own" || s.num ? "" : shownRow(s, S.defaults));
const row = (title, help, controls, { cls = "", id = "" } = {}) =>
  `<div class="row ${cls}"${id ? ` id="s-${id}"` : ""}><div>
  <div class="t">${title}</div>${help ? `<div class="d">${help}</div>`
    : ""}</div><div class="ctl">${controls}</div></div>`;

// What the mic, camera and Focus checks see right now, or why they can't.
function live(key) {
  const busy = { "calls.mic": S.media?.mic, "calls.camera": S.media?.camera, "calls.focus": S.focus }[key];
  if (busy) return { tag: key !== "calls.focus" ? "In use now" : busy === S.words.focus ? "On now" : `${busy} is on` };
  const blind = key === "calls.focus" ? !S.focusReadable : key.startsWith("calls.") && !S.media;
  if (!blind) return {};
  const start = key === "calls.focus" ? S.words.focus + " detection" : "Call detection";
  return { cant: true, text: S.detectorProblems.find((p) => p.startsWith(start)) };
}

const LINUX_KEYS = `Linux has no built-in Stop shortcut. Bind <code>headsup stop</code> in your desktop's settings.<br>
  GNOME: Settings, Keyboard, View and Customize Shortcuts, Custom Shortcuts.<br>
  KDE: System Settings, Keyboard, Shortcuts, Add New, Command or Script.`;
// Why a switch can't be turned on, if it can't.
function stuck(s, on) {
  if (s.key === "tray.start_at_login" && !S.config.tray.enabled) return " ";
  if (["popup.enabled", "answer.popup", "tray.enabled"].includes(s.key) && !S.popup.ready && !on) return " ";
  return s.needsVoice && !anyVoice() && !on ? `${goto("local.speed", "Get the free voice")} or ${goto("keys",
    "add a key")} first.` : "";
}
function settingRow(key) {
  const s = ROW[key], saved = key === "chime" ? (S.config.chime ? S.config.chime_sound : "off") : get(S.config, key);
  const value = held(key, saved), attrs = `data-ch="setting" data-k="${key}"${fault(key)}`, title = say(s.title),
    mine = isMine(s);
  const no = s.kind === "bool" ? stuck(s, saved) : "", { tag, cant, text } = live(key);
  if (key === "stop.shortcut" && S.words.os === "Linux") return row(title, LINUX_KEYS, "", { cls: "tall", id: key });
  let controls = "", error = err(key);
  if (s.num) {
    const [path, min, max, unit, scale = 1] = s.num;
    controls = `<input class="in" type="number" min="${min}" max="${max}" value="${held(path,
      get(S.config, path) / scale)}" data-ch="setting" data-k="${path}" data-scale="${scale}"${fault(path)}
        aria-label="${esc(title)}: ${unit}"><span class="unit">${unit}</span>`;
    error += err(path);
  }
  if (s.kind === "bool") controls += sw(value, attrs + (key === "answer.popup" && M.busy === key ? ' aria-busy="true"'
    : ""), title, no);
  if (s.kind === "num") controls = `<input class="in" type="number" min="${s.min}" max="${s.max}" value="${esc(value)}"
    ${attrs} aria-label="${esc(title)}"><span class="unit">${s.unit}</span>`;
  if (s.kind === "text") controls = `<input class="in ${s.small ? "short" : "line"}" value="${esc(value)}"
    maxlength="${s.max}" ${attrs} placeholder="None" autocomplete="off" spellcheck="false" aria-label="${esc(title)}">`;
  if (s.kind === "seg") controls = segs(s.options, value, "s-" + key, attrs, mine, title);
  if (s.kind === "range") controls = `<div class="narrow${mine ? " mine" : ""}">${slider(value, [s.min, s.max, s.step],
    attrs, title, speed(value))}</div>`;
  const help = list([say(s.help), no.trim(), cant && text ? esc(text) : ""], " ") + error;
  const head = esc(title) + (tag ? `<span class="tag">${esc(tag)}</span>` : cant ? '<span class="tag">Can\'t check</span>'
    : "");
  const id = key, cls = `${s.kind === "bool" && !s.num ? "keep" : ""}${mine ? " mark" : ""}`;
  if (!s.tall) return row(head, help, stateOf(s) + controls, { cls, id });
  return `<div class="row tall${mine ? " mark" : ""}" id="s-${key}"><div class="headline"><div><div
    class="t">${head}</div>
    <div class="d">${help}</div></div><div class="ctl">${stateOf(s)}${playBtn("chime", 'data-act="hearChime"',
      "Hear the chime")}</div>
    </div><div class="ctl">${controls}</div></div>`;
}
const sec = (title, help, body) => `<section class="sec"><h2>${title}</h2>${help ? `<p>${help}</p>` : ""}
  <div class="rows">${body}</div></section>`;
const rowsIn = (area, title, help = "", after = "") => sec(title, help,
  SET.filter((s) => s.area === area && s.sec === title && s.kind !== "own").map((s) => settingRow(s.key)).join("")
    + after);

const BY = (h) => h.source?.startsWith("hook:") ? "Automatic" : h.source && h.source !== "claude" ? "Test" : "";
function logRow(h) {
  const today = new Date(h.t).toDateString() === new Date().toDateString(), ok = h.result === "played";
  const time = today ? clock(h.t) : new Date(h.t).toLocaleDateString([], { weekday: "short", day: "numeric" });
  const known = h.project && projectNames().includes(h.project), reason = h.reason ? why(h.reason, h.status, h.project)
    : "";
  return `<div class="log${ok ? "" : " miss"}"><time datetime="${esc(h.t)}">${time}</time><div><button class="open"
    ${at("open", h.status, known ? h.project : "")}>${esc(alertName(h.status))}${h.project ? " in " + esc(h.project)
      : ""}</button>
    ${BY(h) ? `<span class="state">${BY(h)}</span>` : ""}
    ${h.message ? `<div class="d">“${esc(h.message)}”</div>` : ""}
    ${reason ? `<div class="d"><span class="why">${h.result === "stopped" ? "Stopped" : ok ? "Note" : "Silent"}:
      ${esc(reason)}</span></div>` : ""}
    </div></div>`;
}

function levels(device) {
  const s = ROW["volume." + device], saved = pickStops(S.config.volume[device]), v = held(s.key, saved),
    top = S.hardCap[device];
  const stops = [
    ["floor", "Lowest", "Quieter than this counts as too quiet"],
    ["target", "Usual", `Used when your ${S.words.machine} is muted or too quiet`],
    ["cap", "Highest", "Alerts never go above this"],
  ];
  return `<div class="row tall${isMine(s) ? " mark" : ""}" id="s-${s.key}"><div class="headline"><span
    class="t">${esc(say(s.title))}</span>
    ${stateOf(s)}</div><div><div class="levels"><div class="rail"><i style="left:${share(v.floor, 0, top)}%;right:${100
      - share(v.cap, 0, top)}%"></i></div>${stops.map(([id, name]) =>
        `<input type="range" min="0" max="${top}" value="${v[id]}" data-ch="level" data-device="${device}"
          data-stop="${id}" aria-valuetext="${v[id]}%"${fault(s.key)}
      aria-label="${name} volume, ${esc(say(s.title))}">`).join("")}</div>
    <div class="stops">${stops.map(([id, name, help]) =>
      `<div><b class="num">${name} ${v[id]}%</b>${help}</div>`).join("")}</div>
    ${err(s.key)}</div></div>`;
}

/* ---------- Voices ---------- */
function voiceRow(v) {
  const c = S.config, users = [
    ...projectNames().filter((p) => own(c.projects, p)?.voice === v.id),
    ...alertIds().filter((id) => own(c.alerts, id)?.voice === v.id).map(alertName),
  ];
  const cost = v.built ? "" : paid(v) ? "Paid" : "Free";
  const text = list([about(v), cost, users.length ? "Used in " + users.join(", ") : ""], ". ");
  return `<div class="voice"><input type="radio" name="mainvoice" value="${esc(v.id)}" data-ch="setting" data-k="voice"
    aria-label="${esc(`${v.name}, ${about(v)}`)}"${v.id === held("voice", c.voice) ? " checked"
      : ""}><div><div class="t">${esc(v.name)}
    </div><div class="d">${esc(text)}</div></div><div class="end">${v.built ? ""
      : `<button class="round" data-act="dropVoice" data-v="${esc(v.id)}" aria-label="Remove
      ${esc(v.name)}">${ICON.x}</button>`}
    ${playBtn("voice " + v.id, `data-act="sample" data-v="${esc(v.id)}"`, "Hear " + v.name)}</div></div>`;
}
// What still has to be recorded in the main voice before every alert can use it.
function mainVoiceNote() {
  const v = voiceOf(S.config.voice), cost = S.recordCost[v.id] ?? 0, box = (text, button = "") =>
    `<div class="paid"><span>${text}</span>${button}</div>`;
  if (v.gone || !cost) return "";
  const button = `<button class="btn" data-act="recordAll"${M.busy === "recordAll" ? ' aria-busy="true"'
    : ""}>${M.busy === "recordAll"
    ? "Recording" : "Record all"}</button>`;
  if (!canRecord(v.provider)) return box(v.provider === "local"
    ? `<b>${esc(v.name)} needs the free voice below.</b> Until then you hear a built-in voice.`
    : `<b>${v.built ? "Your own words aren't recorded yet." : `${esc(v.name)} can't speak yet.`}</b> Until there is a key
    for ${PROVIDER[v.provider]}, you hear the built-in lines. ${goto("keys", "Add a key")}`);
  if (v.provider === "local") return box(`<b>Each alert is made in ${esc(v.name)} the first time it plays.</b> Free.
    Making all of them now takes a minute or two.`, button);
  return box(`<b>${v.built ? "Your own words need recording." : `${esc(v.name)} is a paid voice.`}</b> Recording all of it
    now needs
    ${count(cost, "character")}. You have ${num(leftToday(v.provider))} left today. Or let each alert record the first
      time it plays.`,
    button);
}
const MODEL = { full: "Clear and natural.", small: "A little rough, and about half as fast." };
const STEP = {
  unpacking: "Unpacking", checking: "Checking that it speaks", elsewhere: "Another window is downloading it",
};
function modelRow(m) {
  const L = S.local, busy = L.installing, here = L.model === m.id, loading = busy && (busy.model ?? "full") === m.id;
  const mb = (n) => Math.round(n / 1e6) + " MB", hearIt = playBtn("model " + m.id,
    `data-act="listen" data-src="${esc(m.sample)}"`, "Hear " + m.label);
  if (loading) {
    const pct = busy.total ? Math.floor(busy.done / busy.total * 100) : 0;
    const text = STEP[busy.step] ?? `Getting the ${busy.step === "engine" ? "engine"
      : "voice"}, ${pct}% of ${mb(busy.total)}`;
    return row(m.label, `${text}<div class="meter" role="progressbar" aria-label="${m.label}" aria-valuenow="${pct}"
      aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>`,
        hearIt + '<button class="btn" disabled>Downloading</button>');
  }
  const use = here && L.measured ? L.measured : m;
  const text = here
    ? `${MODEL[m.id]} On this ${S.words.machine}, ${mb(m.disk)}. A new line takes ${here && L.measured ? ""
    : "about "}${use.seconds}
      seconds and ${use.memory} MB of memory, freed right after.`
    : `${MODEL[m.id]} ${mb(m.download)} download. A new line takes about ${m.seconds} seconds and ${m.memory} MB of memory.`;
  const button = here ? '<button class="btn" data-act="localRemove">Remove</button>'
    : `<button class="btn${m.id === "full" && !L.ready ? " main" : ""}" data-act="localGet" data-v="${m.id}"${busy
    ? " disabled" : ""} aria-label="${L.ready ? "Switch to" : "Download"} ${m.label}">${L.ready ? "Switch to this"
    : "Download"}</button>`;
  return row(m.label + (m.id === "full" && !L.ready ? '<span class="state after">Recommended</span>' : ""), text,
    hearIt + button);
}
function freeVoice() {
  const L = S.local, intro = `Kokoro is a small voice that runs on your ${S.words.machine}. No key, no daily limit, and nothing you
    hear is sent anywhere.`;
  if (!L.supported) return sec("Free voice", intro, row("Not available here", `The free voice doesn't run on this
    ${S.words.machine}. The built-in voices and paid voices still work.`, ""));
  const failed = L.error && !L.installing ? `<p class="err" role="alert">The last download stopped: ${esc(L.error)}.
    Nothing was changed. Try again when you're ready.</p>` : "";
  return sec("Free voice", intro, failed + err("local") + L.models.map(modelRow).join("") + settingRow("local.speed")
    + settingRow("local.max_chars"));
}

/* ---------- Agents ---------- */
const EXAMPLE = {
  status: "review", where: "Atlas", need: "I need your review on the checkout fix.",
    why: "Two payment tests are still failing.",
  more: "Both stop at the refund step, and the other twelve pass.",
};
const exampleParts = ({ detail, place } = S.config.say) => ({
  ...(place && { where: EXAMPLE.where }), need: EXAMPLE.need,
  ...(detail !== "short" && { why: EXAMPLE.why }), ...(detail === "detailed" && { more: EXAMPLE.more }),
});
const IDEAS = [
  "Keep every line under 15 words.",
  "Start with what you need from me, then name the task.",
  "When you need a decision, give me the options and your pick.",
  "Don't alert me for tasks that took under 5 minutes.",
  "Only repeat an alert when something failed.",
];
function instructions() {
  const key = "agent_instructions", s = ROW[key], saved = S.config[key], text = held(key, saved),
    dirty = text.trim() !== saved;
  return `<section class="sec${isMine(s) ? " mark" : ""}" id="s-${key}"><div class="headline"><h2>Your instructions</h2>${stateOf(s)}</div>
    <p>Tell agents when to alert you and what to say. They read this when a session starts, so restart open
      sessions after a change.</p>
    <textarea class="in apart" rows="5" maxlength="${S.agents.max}" data-in="draft" data-k="${key}"${fault(key)}
      aria-label="Instructions for agents" placeholder="Say what you need from me first, then which task it is.">\n${esc(text)}</textarea>
    ${err(key)}
    <div class="ideas" role="group" aria-label="Ideas">${IDEAS.map((idea, i) => `<button data-act="idea" data-i="${i}"${
      text.includes(idea) ? " disabled" : ""}>Add “${idea}”</button>`).join("")}</div>
    <div class="acts"><button class="btn main" data-act="saveDraft"${dirty ? ""
      : " disabled"}>Save</button><button class="btn quiet"
      data-act="clearDraft"${text ? "" : " disabled"}>Clear</button><span class="unit num">${num(text.length)} of
      ${num(S.agents.max)}${dirty ? ". Not saved yet" : ""}</span></div>
    <details><summary>See what agents read</summary><pre>${esc(S.agents.preview
      || "Nothing from you yet. Agents follow the guidance that comes with Heads-up.")}</pre></details></section>`;
}

/* ---------- Keys ---------- */
const KEY_FROM = {
  env: "From your environment.", keychain: "Saved in your {keyStore}.",
    "shared keychain": "A key another app saved in your {keyStore}.",
};
const KEYS = [["elevenlabs", "American, British and Australian voices"], ["sarvam", "Indian voices"]];
function keyRow([id, use]) {
  const from = S.keys[id], name = PROVIDER[id];
  const text = from ? `${esc(say(KEY_FROM[from]))} Test says a few words, about 20 characters.`
    : `No key yet. Needed to record ${use}.`;
  return row(name, text + err("key-" + id), `<input class="in key" type="password" id="key-${id}" autocomplete="off"
    spellcheck="false" placeholder="${from ? "Replace key" : "Paste your key"}" aria-label="${name} key"${fault("key-"
      + id)}><button class="btn" data-act="saveKey" data-v="${id}"${M.busy === "key-" + id ? ' aria-busy="true"'
      : ""}>Save</button>
    ${from ? `<button class="btn quiet" data-act="testKey" data-v="${id}">Test</button>` : ""}
    ${from === "keychain" ? `<button class="btn quiet" data-act="dropKey" data-v="${id}">Remove</button>` : ""}`,
      { cls: "tall" });
}
const KIND = { live: "Agents' own words", names: "project names", wording: "your words", voices: "new voices",
  test: "tests" };
function costs() {
  const { today, month, by } = S.usage, plan = S.account?.elevenlabs;
  const both = (o) => Object.keys(PROVIDER).filter((p) => o[p]).map((p) => `${num(o[p])} ${PROVIDER[p]}`).join(", ")
    || "0";
  const split = Object.entries(by).filter(([, n]) => n).map(([kind, n]) => `${KIND[kind] ?? kind} ${num(n)}`).join(", ");
  const day = plan?.resets && new Date(plan.resets).toLocaleDateString([], { day: "numeric", month: "long" });
  return sec("What it has cost", "In characters. A line is paid for once, then kept.",
    row("Today", split ? esc(split) : "Nothing yet", `<b class="num">${both(today)}</b>`, { cls: "keep" })
    + row("This month", "All paid voices", `<b class="num">${both(month)}</b>`, { cls: "keep" })
    + (plan ? row("Your ElevenLabs plan", `Everything on your account.${day ? ` Starts again ${day}` : ""}`,
      `<b class="num">${num(plan.used)} of ${num(plan.limit)}</b>`, { cls: "keep" }) : ""));
}

/* ---------- Areas ---------- */
const idle = (s) => s == null ? "Can't tell" : s < 5 ? "Just now" : s < 60 ? `${Math.round(s)} seconds ago`
  : s < 3600 ? count(Math.round(s / 60), "minute") + " ago" : count(Math.round(s / 3600), "hour") + " ago";
const deviceName = () => S.device.name === "unknown" ? "Can't tell" : S.device.name;
const PAGE = {
  overview() {
    const changed = changes().length, m = S.media, facts = [
      ["Playing through", esc(deviceName())],
      [S.words.volume, S.volume ? `${S.volume.vol}%${S.volume.muted ? ", muted" : ""}` : "Can't tell"],
      ["Place", esc(S.here.location ?? (S.here.networks[0] ? "Not saved" : "Offline"))],
      ["Calls", !m ? "Can't check" : m.camera ? "Camera in use" : m.mic ? "Microphone in use" : "None"],
      [S.words.focus, !S.focusReadable ? "Can't check" : S.focus === S.words.focus ? "On" : esc(S.focus ?? "Off")],
      ["You last typed", idle(S.idle)],
      ["Your changes", changed ? `<a href="#changed">${count(changed, "change")}</a>` : "None yet"],
    ];
    return `${hear(M.hear.alert, M.hear.project, true)}<p class="hint">Lit parts are set for this alert or project. Grey
      parts are the default. Click any part to change it.</p>
      <div class="two"><section><h2 class="grp">Right now</h2><dl class="facts">${facts.map(([name, value]) =>
        `<dt>${name}</dt><dd>${value}</dd>`).join("")}</dl></section>
      <section><div class="headline"><h2 class="grp">Latest alerts</h2>${S.history.length
        ? '<a href="#recent">See all</a>' : ""}</div>
        ${S.history.slice(0, 4).map(logRow).join("")
          || '<p class="hint">Nothing yet. Alerts show up here when an agent needs you.</p>'}</section></div>`;
  },
  alerts() {
    const line = (id) => {
      const key = fieldKey("enabled", id, ""), on = held(key, S.config.statuses[id]), mine = setFields(id, "");
      const elsewhere = projectNames().filter((p) => setFields(id, p).length);
      const total = mine.length + elsewhere.reduce((n, p) => n + setFields(id, p).length, 0);
      const parts = [...summary(id, ""), ...(elsewhere.length ? [count(elsewhere.length, "project")] : [])],
        name = alertName(id);
      return `<div class="item${on ? "" : " off"}${M.sheet?.alert === id ? " sel" : ""}"><div><button class="open"
        ${at("open", id, "")} >${name}</button><div class="d">${esc(chosen("words", id,
          "") ?? builtInWords(id))}</div>${err(key)}</div>
        <div class="end">${has(parts, total, "Default")}${playBtn(id + "|", at("play", id, ""), "Play " + name, "play1")}
        ${sw(on, fieldAttrs("enabled", id, ""), name)}</div></div>`;
    };
    const group = (id) => ALERTS[id]?.[2] ?? 3;
    return rowsIn("alerts", "The start of every alert") + GROUPS.map((name, i) => `<h2 class="grp">${name}</h2>
      <div>${alertIds().filter((id) => group(id) === i).map(line).join("")}</div>`).join("");
  },
  projects() {
    const line = (p) => {
      const key = fieldKey("enabled", "", p), on = held(key, chosen("enabled", "", p) ?? true), inside = alertsIn(p);
      const last = S.history.find((h) => h.project === p), mine = setFields("", p).filter((f) => f !== "enabled");
      const total = mine.length + inside.reduce((n, id) => n + setFields(id, p).length, 0);
      const parts = [...summary("", p, "enabled"), ...(inside.length ? [count(inside.length, "alert")] : [])];
      return `<div class="item${on ? "" : " off"}${M.sheet?.project === p ? " sel" : ""}"><div><button class="open"
        ${at("open", "", p)} >${esc(p)}</button>${on ? "" : '<span class="tag">Silenced</span>'}<div class="d">${last
          ? "Last alert " + when(last.t)
          : "No alerts lately"}</div>${err(key)}</div><div class="end">${has(parts, total, on ? "Default" : "")}
        <button class="btn${on ? "" : " amber"}" data-act="silence" data-project="${esc(p)}" aria-label="${on ? "Silence"
          : "Let speak"} ${esc(p)}">${on ? "Silence" : "Let speak"}</button></div></div>`;
    };
    return rowsIn("projects", "Names") + `<h2 class="grp">Your
      projects</h2><div>${projectNames().map(line).join("")}</div>
      <p class="hint">A project shows up here after its first alert.</p>`;
  },
  voices() {
    const voices = [...Object.keys(S.voiceInfo), ...S.config.custom_voices.map((v) => v.id)].map(voiceOf);
    return `<section class="sec" id="s-voice"><div class="headline"><h2>Main voice</h2>${stateOf(ROW.voice)}</div>
      <p>Used unless an alert or a project has its own.</p>${err("voice")}
      <div class="vgrid" role="radiogroup" aria-label="Main
        voice">${voices.map(voiceRow).join("")}</div>${mainVoiceNote()}
      <p class="more"><button class="btn" data-act="library">Add a voice</button></p></section>${freeVoice()}`;
  },
  sound: () => sec("Volume", "", settingRow("volume.auto") + levels("speakers") + levels("headphones"))
    + rowsIn("sound", "Chime and repeat")
    + rowsIn("sound", "In earphones", "", `<div class="acts">${["headphones", "speakers"].map((to) => `<button class="btn"
      ${playing("tune " + to) ? 'data-act="stop"' : `data-act="hearTune" data-v="${to}"`}>${playing("tune " + to)
        ? ICON.stop + "Stop"
      : ICON.play + (to === "speakers" ? "Hear it on speakers" : "Hear it in earphones")}</button>`).join("")}</div>`),
  quiet() {
    const s = ROW.quiet_times, rows = held(s.key, savedTimes()), here = S.here.location, net = S.here.networks[0];
    const places = S.config.locations.map((p) => row(esc(p.name), p.name === here ? "You are here" : "Saved place",
      `<button class="btn" data-act="dropPlace" data-v="${esc(p.mac)}" aria-label="Remove
        ${esc(p.name)}">Remove</button>`, { cls: "keep" })).join("");
    const add = here ? "" : net ? row("This network isn't saved", "Name it to use it as a place." + err("place"),
      `<input class="in short" placeholder="Home, Office" maxlength="40" data-in="draft" data-k="place"
        value="${esc(held("place", ""))}"${fault("place")} aria-label="Name of this place"><button class="btn"
          data-act="savePlace" data-v="${esc(net.mac)}">Save place</button>`)
      : row("No network right now", "Connect to a network to save it as a place.", "");
    return `<section class="sec${isMine(s) ? " mark" : ""}" id="s-quiet_times"><div class="headline"><h2>Quiet times by
      day</h2>
        ${stateOf(s)}</div><p>No alerts in these times. One can run past midnight. Up to 10.</p>${weekHTML(rows)}
        ${windowRows(rows, 'data-f="all"', s.key)}</section>`
      + rowsIn("quiet", "When you're busy") + rowsIn("quiet", "Places", "", places + add)
      + rowsIn("quiet", "Not too often")
      + rowsIn("quiet", "After you press Stop");
  },
  agents() {
    const line = Object.values(exampleParts({ ...S.config.say, detail: held("say.detail", S.config.say.detail) }));
    if (S.config.say.place) line[0] += ".";
    const example = `<div class="try"><p>“${line.join(" ")}”</p>${playBtn("example", 'data-act="hearExample"',
      "Play this example")}</div>`;
    const attempt = row("Try a line", "Hear any sentence in your main voice." + err("tryLine"),
      `<input class="in line" maxlength="400" placeholder="The build is green." data-in="draft" data-k="tryLine"
        value="${esc(held("tryLine", ""))}"${fault("tryLine")} aria-label="Line to say"><button class="btn"
          data-act="tryLine"${M.busy === "tryLine" ? ' aria-busy="true"' : ""}>Say it</button>`);
    return rowsIn("agents", "When alerts play by themselves",
      `These play even if an agent forgets to alert you. Work running in the
      background never sets them off.`) + rowsIn("agents", "What agents may say", "", example + attempt) + instructions();
  },
  popup() {
    const { popup, answer } = S.config, note = !S.popup.mac ? "Popup and menu bar are Mac only for now."
      : S.popup.warning ? S.popup.warning + "." : S.popup.ready ? ""
      : "Install the Mac helper to use the popup and menu bar. Run <code>headsup install</code>.";
    const card = `<div class="desk${popup.enabled ? "" : " no"}"><div class="card" role="img" aria-label="The popup: a
      question from an agent, with ${answer.popup ? "Accept, " : ""}Decline and Change"><span>Claude Code, permission,
        atlas</span><b>Run this command?</b> Run the tests before pushing<code>npm test</code>${answer.popup
          ? '<span class="btn main">Accept</span>' : ""}<span
      class="btn">Decline</span><span class="btn">Change</span></div></div><p class="hint">${popup.enabled
        ? `This is what shows up. It
      closes by itself after ${popup.seconds} seconds, and the question stays open in your agent.`
      : "This is what would show up. The popup is off."}</p>`;
    return (note ? `<div class="notice" role="status"><p>${note}</p></div>` : "") + rowsIn("popup", "Popup", "", card)
      + rowsIn("popup", "Menu bar");
  },
  keys() {
    const limit = S.config.live.daily_chars, used = S.usage.today;
    const lines = Object.keys(PROVIDER).filter((p) => S.keys[p] || used[p]);
    const meter = (p) => `<div class="meter" role="img" aria-label="${num(used[p])} of ${num(limit)} ${PROVIDER[p]}
      characters used today">
      <i style="width:${Math.min(100, used[p] / (limit || 1) * 100)}%"></i></div><div class="headline"><b
        class="num">${num(leftToday(p))}
      ${PROVIDER[p]} characters left today</b><span class="unit num">${num(used[p])} of ${num(limit)} used</span></div>`;
    return `<section class="sec"><h2>Daily budget</h2><p>Only paid voices use it. The free voice and the built-in alerts
      never do.</p>
      ${lines.map(meter).join("")}<div class="rows">${["live.daily_chars", "live.max_chars",
        "live.fast"].map(settingRow).join("")}</div>
      </section>${costs()}<div id="s-keys">${sec("Keys", `Needed only for paid voices. A key goes into your ${S.words.keyStoreFull} and is
      never shown again.`, KEYS.map(keyRow).join(""))}</div>`;
  },
  recent: () => (S.history.length ? `<p class="lede">Open one to see why it sounded that way, or why it was silent.</p>
      <div>${S.history.map(logRow).join("")}</div>`
    : '<div class="empty"><b>Nothing yet</b>Alerts show up here when an agent needs you.</div>')
    + sec("Something not working?", "", row("Report a problem",
    "Fills in a GitHub issue for you to check and send. Nothing is sent by itself.",
      '<button class="btn" data-act="report">Report a problem</button>'))
    + `<footer>Heads-up by <a href="https://brandbakery.tech" target="_blank" rel="noopener">Brand Bakery</a>. Voices by
    ElevenLabs (elevenlabs.io) and Sarvam. Free voice: Kokoro, run with sherpa-onnx.
      <a href="https://github.com/abhishek207/headsup-mcp" target="_blank" rel="noopener">Star on GitHub</a></footer>`,
  changed() {
    const all = changes(), groups = new Map();
    if (!all.length) return `<div class="empty"><b>Everything is at its default</b>When you change something, it shows up
      here with a way back.</div>`;
    for (const c of all) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
    const line = (c) => `<div class="row keep"><div><button class="link plain" ${c.go}>${esc(c.title)}: ${esc(c.now)}<span
      class="was">, was ${esc(c.was)}</span></button></div><div class="ctl"><button class="state" ${c.undo}
        aria-label="Reset ${esc(c.group)}, ${esc(c.title)}">Reset</button></div></div>`;
    return `<div class="headline intro"><p class="lede">${count(all.length, "change")}. Everything else is at its
      default.</p><button class="btn" data-act="resetEverything">Reset all</button></div>${[...groups].map(([name,
        rows]) => `<section class="sec"><h2>${esc(name)}
      </h2><div class="rows">${rows.map(line).join("")}</div></section>`).join("")}`;
  },
};

/* ---------- Drawing ---------- */
function status() {
  if (M.offline) return ["off", "Not connected", "The settings page has stopped."];
  if (!S) return ["off", "Checking", "One moment."];
  const waiting = S.waiting ? `${count(S.waiting, "alert")} waiting.` : "";
  if (S.playing) {
    const [alert, project] = M.playing?.split("|") ?? [];
    return ["on", "Speaking", waiting || (own(ALERTS, alert) ? alertName(alert) + (project ? " in " + project : "")
      : "An alert is playing.")];
  }
  if (S.waiting) return ["on", "Getting ready", waiting];
  if (S.blocked) return S.config.enabled ? ["amber", "Silent", why(S.blocked)]
    : ["off", "Off", "No alerts until you turn it on."];
  if (S.config.away.enabled) return ["on", "Ready", "Alerts play when you step away."];
  return ["on", "Ready", S.device.name === "unknown" ? "Alerts are on."
    : `Alerts play ${S.device.headphones ? "in your headphones" : "out loud"}.`];
}
const areaName = () => AREAS.find(([id]) => id === M.area)?.[1] ?? "Changed";
const MUTES = [["15", "15 minutes"], ["60", "1 hour"], ["240", "4 hours"], ["am", "Until 8 in the morning"]];

function sideHTML() {
  const [tone, title, text] = status(), muted = S && mutedUntil(), changed = {}, loud = S && (S.playing || S.waiting);
  for (const c of S ? changes() : []) changed[c.area] = (changed[c.area] ?? 0) + 1;
  const stop = !loud && Date.now() < M.stopAgain ? "Stay quiet" : "Stop", off = S ? "" : " disabled";
  const power = `<span class="switch"><input type="checkbox" role="switch" data-ch="power" aria-label="Heads-up"${
    S && held("enabled", S.config.enabled) ? " checked" : ""}${off}><i></i></span>`;
  const mute = (where) => {
    const phone = where === "phone", open = M.menu === where;
    return `<button class="${phone ? "round" : `btn${muted ? " amber" : ""}`}" data-act="muteMenu" data-v="${where}"
      aria-expanded="${open}" aria-label="${muted ? "Muted. Change" : "Mute"}"${off}>${phone ? ICON.moon(19)
        : (muted ? "Muted" : "Mute") + ICON.down}</button>
      ${open ? `<div class="menu"><p>${muted ? `Muted until ${clock(muted)}`
        : "Mute every alert for"}</p>${MUTES.map(([v, label]) =>
        `<button data-act="mute" data-v="${v}">${label}</button>`).join("")}${muted
          ? '<button data-act="unmute">Unmute now</button>' : ""}
        </div>` : ""}`;
  };
  return `<div class="phonebar" data-tone="${tone}"><button class="areas" data-act="areas"
    aria-expanded="${M.menu === "areas"}">
      ${stroke("M4 7h14M4 11h14M4 15h14")}<span>${areaName()}</span></button><span
        class="menuwrap">${mute("phone")}</span>
      <button class="round" data-act="stop" aria-label="${stop}"${off}>${ICON.stop}</button>${power}</div>
    ${tone === "on" && !loud ? "" : `<p class="phonewhy">${title}. ${esc(text)}</p>`}
    <div class="brand">${LOGO}Heads-up${power}</div>
    <div class="status" data-tone="${tone}" role="status"><b><span
      class="dot"></span>${title}</b><p>${esc(text)}</p></div>
    <div class="quick">${mute("side")}<button class="btn stop${loud ? " main"
      : ""}" data-act="stop"${off}>${ICON.stop}${stop}</button></div>
    ${err("power")}
    <nav aria-label="Areas"><ul>${AREAS.map(([id, name, path]) =>
      `<li><a href="#${id}"${M.area === id ? ' aria-current="page"' : ""}>
      ${stroke(path)}${name}${changed[id] ? `<span class="n num" aria-label="${count(changed[id],
        "change")}">${changed[id]}</span>` : ""}
      </a></li>`).join("")}</ul></nav>
    <div class="foot"><button class="link" data-act="report"${off}>Report a problem</button>
      ${segs({ auto: "Auto", light: "Light", dark: "Dark" }, M.theme, "theme", 'data-ch="theme"', false,
        "Appearance")}</div>`;
}

function notices() {
  const p = S?.config_problem, list = p?.problems ?? [];
  const box = (title, body, button) => `<div class="notice"
    role="status"><div><b>${title}</b>${body}</div>${button}</div>`;
  return (M.offline ? box("The settings page has stopped",
    `<p>Nothing you change is saved right now. Run <code>headsup</code> in a terminal to start it again. This page picks
      up by itself.</p>`, '<button class="btn" data-act="retry">Try again</button>') : "")
    + (p ? box("Your settings file has a mistake", `<p>${list.length ? "" : esc(p.message)} ${p.using === null ? "" :
      "The last good settings are in use until it is fixed."}</p>${list.length
        ? `<ul>${list.map((x) => `<li><code>${esc(x.name)}</code>
      ${esc(plain(x.message))}</li>`).join("")}</ul>` : ""}${p.kept?.length
        ? `<p>Kept: <code>${esc(p.kept.join(", "))}</code></p>` : ""}`,
    `<button class="btn" data-act="recheck"${M.busy === "recheck" ? ' aria-busy="true"' : ""}>Check again</button>`)
      : "");
}

function mainHTML() {
  const n = S ? changes().length : 0, open = Boolean(M.search?.q.trim()), hits = open ? results(M.search.q) : [];
  const on = Math.min(M.search?.on ?? 0, hits.length - 1);
  return `<div class="bar glass"><h1 tabindex="-1" id="title">${areaName()}</h1>
      <div class="find" role="search">${ICON.find}<input class="in" id="q" type="search" placeholder="Search"
        autocomplete="off" value="${esc(M.search?.q ?? "")}" data-in="search" role="combobox" aria-expanded="${open}"
          aria-controls="hits" aria-autocomplete="list"${hits.length ? ` aria-activedescendant="hit${on}"`
            : ""} aria-label="Search settings">
        <div class="hits" id="hits" role="listbox" aria-label="Settings found"${open ? ""
          : " hidden"}>${hits.map((h, i) => `<button ${h.go} role="option" id="hit${i}" tabindex="-1" class="${i === on
          ? "on" : ""}" aria-selected="${i === on}">${esc(h.title)}
          <small>${esc(h.about)}</small></button>`).join("") || `<p>Nothing matches
            “${esc(M.search?.q)}”.</p>`}</div></div>
      <button class="btn${M.area === "changed" ? " on" : ""}" data-act="changed"
        aria-pressed="${M.area === "changed"}">Changed
        <span class="num">${n}</span></button></div>
    <div class="page" id="page-${M.area}">${notices()}${S ? PAGE[M.area]() : ""}</div>`;
}

// Changes only what differs, so focus, the cursor, scrolling and half-typed text all stay put
// when fresh data arrives. Elements are matched by id, else by place and kind.
function morph(from, to) {
  const ids = new Set([...to.children].map((el) => el.id).filter(Boolean));
  for (const el of [...from.children]) if (el.id && !ids.has(el.id)) el.remove();
  let here = from.firstChild;
  for (const next of [...to.childNodes]) {
    const match = next.id ? [...from.children].find((el) => el.id === next.id && el.nodeName === next.nodeName)
      : here && !here.id && here.nodeName === next.nodeName ? here : null;
    if (!match) {
      from.insertBefore(next, here);
      continue;
    }
    if (match === here) here = here.nextSibling;
    else from.insertBefore(match, here);
    if (match.nodeType !== 1) {
      if (match.data !== next.data) match.data = next.data;
    } else if (!match.isEqualNode(next) || match.matches("input, select, textarea")
      || match.querySelector("input, select, textarea")) {
      patch(match, next);
    }
  }
  while (here) {
    const next = here.nextSibling;
    here.remove();
    here = next;
  }
}
function patch(el, next) {
  if (el.type === "radio" && !next.checked) el.checked = false;
  for (const { name } of [...el.attributes]) {
    if (!next.hasAttribute(name) && !(name === "open" && el.nodeName === "DETAILS")) el.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  if (!el.classList.contains("bars")) morph(el, next);
  if (el.type === "checkbox" || el.type === "radio") el.checked = next.checked;
  // A key being typed stays in its field and nowhere else.
  else if (el.matches("input:not([type=password]), select, textarea") && el.value !== next.value) el.value = next.value;
}
function fill(el, html) {
  const fresh = document.createElement("template");
  fresh.innerHTML = html;
  morph(el, fresh.content);
}
function draw() {
  const app = byId("app"), side = byId("side"), sheet = byId("sheet"), was = !sheet.hidden, open = Boolean(S && M.sheet);
  const focus = document.activeElement, inSheet = sheet.contains(focus);
  fill(side, sideHTML());
  side.classList.toggle("menu-open", M.menu === "areas");
  fill(byId("main"), mainHTML());
  app.classList.toggle("open", open);
  sheet.hidden = byId("scrim").hidden = !open;
  if (open) {
    fill(sheet, sheetHTML());
    sheet.setAttribute("aria-label", M.sheet.library ? "Add a voice" : sheetName(M.sheet));
    if (!was && !calm()) sheet.animate([{ transform: "translateX(26px)", opacity: 0 }, {}],
      { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  } else fill(sheet, "");
  byId("main").inert = side.inert = open && covers();
  // Something redrawn away took the focus with it: keep it nearby.
  if (focus !== document.body && !focus.isConnected) (open && inSheet ? sheet : byId("title")).focus({
    preventScroll: true });
  paint();
}
let due = 0;
const drawSoon = () => { due ||= requestAnimationFrame(() => { due = 0; draw(); }); };

let toastTimer, undo = null;
function toast(text, back = null) {
  undo = back;
  const el = byId("toast");
  el.innerHTML = `<span>${esc(text)}</span>${back ? '<button data-act="undo">Undo</button>' : ""}`;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), back ? 8000 : 3200);
}

/* ---------- Moving around ---------- */
// The control of a row or a field, rather than the Reset beside it.
const control = (el) => el && ($(".switch input, select, textarea, input:checked", el) ?? $("input", el) ?? $("button",
  el) ?? el);
function point(el, flash = true) {
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  if (flash && !calm()) {
    const color = getComputedStyle(document.documentElement).getPropertyValue("--accent-soft");
    el.animate([{ background: color }, { background: color, offset: .4 }, {}], 1600);
  }
  control(el).focus({ preventScroll: true });
}
let opener = null, lastFocus = null; // where to go back to, and the last thing used outside the sheet
async function openSheet(next, field) {
  if (document.activeElement?.closest("#sheet, #main")) document.activeElement.blur(); // saves what was typed
  if (!M.sheet) opener = lastFocus;
  M.sheet = next;
  M.search = M.menu = null;
  const { alert, project } = next, key = `${alert || M.example}|${project}`;
  if (!next.library && !M.heard.has(key)) await Promise.race([look(alert || M.example, project),
    new Promise((ok) => setTimeout(ok, 300))]);
  if (M.sheet !== next) return;
  draw();
  if (next.library) loadLibrary();
  else listenAgain();
  if (field) point(byId("f-" + field));
  else byId("sheet").focus({ preventScroll: true });
}
function closeSheet() {
  if (!M.sheet) return;
  if (byId("sheet").contains(document.activeElement)) document.activeElement.blur();
  M.sheet = null;
  draw();
  (opener?.isConnected && opener.offsetParent ? opener : byId("title")).focus({ preventScroll: true });
}
function goArea(id, key) {
  if (document.activeElement?.closest("#sheet, #main")) document.activeElement.blur();
  M.area = id;
  M.menu = M.search = null;
  if (location.hash.slice(1) !== id) history.pushState(null, "", "#" + id);
  draw();
  scrollTo(0, 0);
  if (id === "overview") listenAgain();
  if (key) point(byId("s-" + key));
  else byId("title").focus({ preventScroll: true });
}

/* ---------- Search ---------- */
function results(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), area = (id) => AREAS.find((a) => a[0] === id)[1];
  const to = (key) => `data-act="goto" data-key="${key}"`;
  const all = [
    ...SET.map((s) => ({ title: say(s.title), about: `${area(s.area)}, ${say(s.sec)}`,
      find: say(s.help) + s.key + (s.find ?? "") + (s.num?.[3] ?? ""), go: to(s.key) })),
    { title: "Keys", about: "Keys and budget", find: "elevenlabs sarvam voice provider api keys", go: to("keys") },
    { title: "Add a voice", about: "Voices", find: "library elevenlabs sarvam", go: 'data-act="library"' },
    { title: "Free voice", about: "Voices", find: "local kokoro download offline", go: to("local.speed") },
    { title: "Saved places", about: "Quiet times", find: "locations network wifi", go: to("location_lock") },
    { title: "Report a problem", about: "Help", find: "bug github issue", go: 'data-act="report"' },
    ...alertIds().map((id) => ({ title: alertName(id), about: "Alert. " + (chosen("words", id, "") ?? builtInWords(id)),
      find: `${ALERTS[id]?.[1]} wording ${id}`, go: at("open", id, "") })),
    ...projectNames().map((p) => ({ title: p, about: "Project", find: "silence", go: at("open", "", p) })),
    ...(words.length > 1 ? projectNames().flatMap((p) => alertIds().map((id) => ({ title: `${alertName(id)} in ${p}`,
      about: "One alert in one project", go: at("open", id, p) }))) : []),
    ...alertIds().flatMap((id) => FIELDS.alert.map((f) => ({ title: `${alertName(id)}: ${FIELD[f].toLowerCase()}`,
      about: "Alert", low: 3, go: at("open", id, "", f) }))),
    ...projectNames().flatMap((p) => FIELDS.project.map((f) => ({ title: `${p}: ${FIELD[f].toLowerCase()}`,
      about: "Project", low: 3, go: at("open", "", p, f) }))),
  ];
  const score = ({ title, about, find = "", low = 0 }) => {
    const name = title.toLowerCase(), text = `${name} ${about} ${find}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) return -9;
    return (name.startsWith(words[0]) ? 4 : 0) + words.filter((w) => name.includes(w)).length * 2 - low;
  };
  return words.length && S ? all.map((r) => [score(r), r]).filter(([n]) => n > -9).sort((a, b) => b[0] - a[0]).slice(0,
    8).map(([, r]) => r) : [];
}

/* ---------- Saving a field ---------- */
// The body that sets a field, or with undefined the one that clears it.
const fieldBody = (value, ...where) => value === undefined ? { reset: [nameOf(...where)] }
  : nest(pathOf(...where), value);
const rowBody = (s, from) => pathsOf(s).reduce((body, p) => blend(body, nest(p.split("."), get(from, p))), {});
function blend(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const both = out[k] && typeof out[k] === "object" && v && typeof v === "object";
    out[k] = !both ? v : Array.isArray(v) ? k === "reset" ? [...out[k], ...v] : v : blend(out[k], v);
  }
  return out;
}
// Shows a choice at once, then saves it. A failed choice goes back; typed text stays.
function put(key, value, body, options) {
  M.drafts.set(key, value);
  M.errors.delete(key);
  draw();
  return save(body, key, options);
}
const place = (el) => [el.dataset.f, el.dataset.alert ?? "", el.dataset.project ?? ""];
const readField = (f, el) => el.type === "checkbox" ? el.checked : el.type === "range" || f === "repeat" ? +el.value
  : f === "greeting" ? el.value.trim() : el.value.trim() || undefined;
function saveField(el) {
  const where = place(el), [f, alert, project] = where, key = fieldKey(...where),
    text = el.matches("textarea, input:not([type])");
  let value = readField(f, el);
  const saved = chosen(...where), other = saved === undefined ? follows(...where).value : behind(...where);
  // Choosing what it would be anyway puts a switch or a text back to its default.
  if ((el.type === "checkbox" || text) && value === other) value = undefined;
  if (value === saved) {
    M.drafts.delete(key);
    M.errors.delete(key);
    return draw();
  }
  return put(key, text ? el.value : value ?? other, fieldBody(value, ...where), { keep: text });
}
function saveSetting(el) {
  const key = el.dataset.k, typed = el.matches("[type=number], input:not([type])");
  if (el.type === "number" && (el.value === "" || !Number.isFinite(+el.value))) {
    M.drafts.set(key, el.value);
    M.errors.set(key, "Type a number.");
    return draw();
  }
  const value = el.type === "checkbox" ? el.checked : el.type === "number"
    ? Math.round(el.value * (el.dataset.scale ?? 1) * 1e6) / 1e6
    : el.type === "range" || key === "repeat" ? +el.value : typed ? el.value.trim() : el.value;
  if (typed && same(value, get(S.config, key))) {
    M.drafts.delete(key);
    M.errors.delete(key);
    return draw();
  }
  const body = key === "chime" ? value === "off" ? { chime: false } : { chime: true, chime_sound: value }
    : nest(key.split("."), value);
  if (["tray.enabled", "tray.start_at_login"].includes(key)) {
    return put(key, value, { ...S.config.tray, [key.slice(5)]: value }, { path: "/api/tray" });
  }
  return put(key, typed ? el.value : value, body, { keep: typed });
}
// Reset, with a way back.
function reset(key, body, back, text) {
  M.drafts.delete(key);
  return save(body, key).then((ok) => ok && toast(text, back));
}

/* ---------- Playing ---------- */
const audio = new Audio();
const endSample = () => { M.sample = null; drawSoon(); };
audio.addEventListener("ended", endSample);
function listen(id, src) {
  audio.src = src;
  M.sample = id;
  draw();
  audio.play().catch((error) => {
    if (error.name === "AbortError" || M.sample !== id) return;
    endSample();
    toast("That sample couldn't be played");
  });
}
function hush() {
  audio.pause();
  M.sample = null;
}
let playbacks = 0;
function nowPlaying(id) {
  playbacks++;
  S.playing = true;
  M.playing = id;
  M.stopAgain = 0;
  draw();
}
// Plays out loud through Heads-up itself, exactly as an alert would.
async function play(id, body, path = "/api/test") {
  hush();
  M.busy = id;
  draw();
  try {
    await saving;
    const answer = await api(path, body), said = answer.played !== false;
    M.busy = null;
    if (answer.state) S = answer.state;
    if (said) nowPlaying(id);
    if (answer.note) toast(said ? `You heard the built-in line: ${answer.note}` : `Not played. ${why(answer.note)}`);
    await refresh();
  } catch (error) {
    M.busy = null;
    M.errors.set(id, plain(error.message));
    toast(`Not played: ${plain(error.message)}`);
    M.errors.delete(id);
  }
  draw();
}
const boxes = byId("dlg");
function ask(title, text, yes, then) {
  const from = document.activeElement;
  boxes.innerHTML = `<h2 id="dlgTitle">${title}</h2><p>${text}</p><div class="acts"><button class="btn"
    data-act="dlgNo">Cancel</button>
    <button class="btn main" data-act="dlgYes">${yes}</button></div>`;
  boxes.then = then;
  boxes.back = from;
  boxes.showModal();
}
// A sample line in one voice. A paid voice says what it costs first.
async function sample(voice) {
  const id = "voice " + voice, v = voiceOf(voice), alert = "completed", body = { status: alert, voice };
  if (v.gone) return toast("That voice isn't here any more");
  try {
    const { recording } = await api("/api/resolve", { alert, set: { alerts: { [alert]: { voice } } } });
    if (!recording?.chars || !canRecord(recording.provider)) return play(id, body);
    ask(`Hear ${esc(v.name)}?`, `This is a paid ${PROVIDER[recording.provider]} voice. The line needs
      ${count(recording.chars, "character")} once. You have ${num(recording.left)} left today.`, "Record and play", () => play(id, body));
  } catch (error) { toast(`Not played: ${plain(error.message)}`); }
}
let lastStop = 0;
async function stop() {
  const pressed = Date.now(), stayQuiet = pressed < M.stopAgain && !S.playing && !S.waiting;
  if (M.sample) hush();
  if (pressed - lastStop < 1000 / 3) return;
  lastStop = pressed;
  playbacks++;
  try {
    const answer = await api("/api/stop", stayQuiet ? { quiet: true } : {});
    playbacks++;
    S.playing = false;
    S.waiting = 0;
    S.quietUntil = answer.quietUntil;
    M.playing = null;
    M.stopAgain = !answer.quietUntil && S.config.stop.quiet_minutes ? pressed + 10_000 : 0;
    if (M.stopAgain) setTimeout(draw, 10_050);
    toast(answer.message);
    draw();
    setTimeout(refresh, 400);
  } catch (error) { toast(`Couldn't stop: ${error.message}`); }
}
async function pollPlaying() {
  if (!S) return;
  const at = playbacks;
  try {
    const now = await api("/api/playing");
    if (at !== playbacks) return;
    const quiet = now.quietUntil !== (S.quietUntil ?? null);
    if (now.playing === S.playing && now.waiting === S.waiting && !quiet) return;
    Object.assign(S, now);
    if (!now.playing) M.playing = null;
    if (quiet) refresh();
  } catch { /* offline shows on the page */ }
  draw();
}

/* ---------- The free voice and the library ---------- */
let watching = null;
function watchDownload() {
  clearTimeout(watching);
  if (!S?.local.installing) return;
  watching = setTimeout(async () => {
    if (document.hidden) return watchDownload();
    try {
      const { local } = await api("/api/local");
      S.local = local;
      if (local.installing) drawSoon();
      else {
        toast(local.ready ? "The free voice is ready" : `The download stopped: ${local.error ?? "it was cancelled"}`);
        delete M.library.voices.local;
        return refresh();
      }
    } catch { /* tried again below */ }
    watchDownload();
  }, 700);
}
async function loadLibrary() {
  const { tab, voices } = M.library;
  if (voices[tab] || (tab === "elevenlabs" && !S.keys.elevenlabs)) return;
  try {
    voices[tab] = (await api("/api/library?provider=" + tab)).voices;
    M.library.error = null;
  } catch (error) { if (M.library.tab === tab) M.library.error = error.message; }
  draw();
}

/* ---------- Actions ---------- */
const bothTimes = (el) => el.dataset.f === "all"
  ? { key: "quiet_times", saved: savedTimes(), body: timesBody }
  : { key: fieldKey(...place(el)), saved: chosen(...place(el)) ?? [],
  body: (rows) => fieldBody(rows.length ? rows : undefined, ...place(el)) };
function editTimes(el, change, back) {
  const { key, saved, body } = bothTimes(el), before = held(key, saved), rows = structuredClone(before);
  change(rows);
  return put(key, rows, body(rows)).then((ok) => ok && back && toast(back, blend(body(before), {})));
}
const muteUntil = (v) => {
  if (v !== "am") return new Date(Date.now() + v * 60_000);
  const t = new Date();
  if (t.getHours() >= 8) t.setDate(t.getDate() + 1);
  t.setHours(8, 0, 0, 0);
  return t;
};
const focusMute = () => $$("[data-act=muteMenu]").find((b) => b.offsetParent)?.focus();
const draftText = (key, value) => { M.drafts.set(key, value); draw(); $(`[data-k="${key}"]`)?.focus(); };

const ACT = {
  open(b) {
    const [f, alert, project] = place(b), s = M.sheet, inside = b.closest("#sheet") && !s.library;
    openSheet({ alert, project, back: inside ? { alert: s.alert, project: s.project } : null }, f);
  },
  // From a part of "You will hear" to the field that decides it.
  jump(b) {
    let [f, alert, project] = place(b);
    const s = M.sheet, here = s && { alert: s.alert, project: s.project }, onlyAlert = ["words", "repeat"].includes(f);
    if (f === "greeting" && alert && project) {
      if (b.dataset.from === "alert") project = "";
      else alert = "";
    }
    if (["say_name", "spoken_name"].includes(f) || (s && !s.alert && !onlyAlert)) alert = "";
    const moved = here && (here.alert !== alert || here.project !== project);
    openSheet({ alert, project, back: moved ? here : s?.back ?? null }, f);
  },
  close: closeSheet,
  back: () => openSheet({ ...M.sheet.back, back: null }),
  async resetField(b) {
    const [f, alert, project] = place(b), where = [f, alert, project], old = chosen(...where);
    await reset(fieldKey(...where), fieldBody(undefined, ...where), fieldBody(old, ...where), `${FIELD[f]} reset`);
    if (M.sheet) control(byId("f-" + f))?.focus({ preventScroll: true });
  },
  async resetHere(b) {
    const [, alert, project] = place(b), fields = setFields(alert, project);
    const all = (value) => fields.map((f) => fieldBody(value(f), f, alert, project)).reduce(blend, {});
    await reset(null, all(() => undefined), all((f) => chosen(f, alert, project)), "Changes here reset");
    byId("sheet").focus({ preventScroll: true });
  },
  async resetRow(b) {
    const s = ROW[b.dataset.key], back = rowBody(s, S.config);
    if (s.key === "answer.popup") return approve(false);
    pathsOf(s).forEach((p) => M.drafts.delete(p));
    await reset(s.key, rowBody(s, S.defaults), back, `${say(s.title)} reset`);
    (control(byId("s-" + s.key)) ?? byId("title")).focus({ preventScroll: true });
  },
  resetEverything() {
    const text = `Alerts, projects and settings go back to their defaults. Your keys, added voices and saved places
      stay.`;
    ask("Reset all your changes?", text, "Reset all", async () => {
        const all = changes().filter((c) => c.row?.key !== "answer.popup"), approving = S.config.answer.popup;
        const body = all.map((c) => c.row ? rowBody(c.row, S.defaults) : fieldBody(undefined, ...c.field)).reduce(blend,
          {});
        const back = all.map((c) => c.row ? rowBody(c.row, S.config) : fieldBody(chosen(...c.field),
          ...c.field)).reduce(blend, {});
        M.drafts.clear();
        M.errors.clear();
        await reset(null, body, back, "Everything is at its default");
        if (approving) await approve(false);
      });
  },
  undo() {
    const back = undo;
    if (back) save(back, null, { done: "Changes are back" });
  },
  silence(b) {
    const { project } = b.dataset, where = ["enabled", "", project], on = chosen(...where) ?? true;
    put(fieldKey(...where), !on, fieldBody(on ? false : undefined, ...where),
      { done: on ? `${project} is silenced` : `${project} can speak again` });
  },
  play(b) {
    const [, alert, project] = place(b);
    play(`${alert}|${project}`, { alert, ...(project && { project }) });
  },
  stop,
  sample: (b) => sample(b.dataset.v),
  listen: (b) => listen(b.dataset.play, b.dataset.src),
  hearChime() {
    const { chime, chime_sound: name } = S.config;
    if (!chime) return toast("The chime is off");
    if (name === "system") return play("chime", { status: "completed" });
    listen("chime", "/api/chime?name=" + name);
  },
  hearTune: (b) => play("tune " + b.dataset.v, { status: "completed", tune: b.dataset.v }),
  hearExample: () => play("example", { status: EXAMPLE.status, detail: S.config.say.detail, ...exampleParts() }),
  async tryLine() {
    const message = held("tryLine", "").trim();
    if (!message) return draftText("tryLine", "");
    const v = voiceOf(S.config.voice), go = () => play("tryLine", { status: "completed", message });
    if (v.provider === "local" || !canRecord(v.provider)) return go();
    ask("Say this line?", `${esc(v.name)} records it with your ${PROVIDER[v.provider]} key, for about
      ${count(message.length, "character")}. You have ${num(leftToday(v.provider))} left today.`, "Say it", go);
  },
  muteMenu(b) {
    M.menu = M.menu === b.dataset.v ? null : b.dataset.v;
    draw();
    $$(".menu button").find((el) => el.offsetParent)?.focus();
  },
  mute(b) {
    M.menu = null;
    save({ muted_until: muteUntil(b.dataset.v).toISOString() }, "power");
    draw();
    focusMute();
  },
  unmute() {
    M.menu = null;
    save({ muted_until: null }, "power", { done: "Alerts can speak again" });
    draw();
    focusMute();
  },
  areas() {
    M.menu = M.menu === "areas" ? null : "areas";
    draw();
  },
  changed: () => goArea(M.area === "changed" ? "overview" : "changed"),
  goto(b) {
    const { key } = b.dataset;
    if (M.sheet && (innerWidth < 1240 || M.sheet.library)) M.sheet = null;
    goArea(key === "keys" ? "keys" : ROW[key].area, key);
  },
  winAdd: (b) => editTimes(b, (rows) => rows.push({ days: ["mon", "tue", "wed", "thu", "fri"], start: "22:00",
    end: "08:00" })),
  winDel: (b) => editTimes(b, (rows) => rows.splice(b.dataset.i, 1), "Quiet time removed"),
  library: () => openSheet({ library: true }),
  addVoice(b) {
    const v = M.library.voices[M.library.tab].find((x) => x.provider_id === b.dataset.v);
    save({ provider: v.provider, provider_id: v.provider_id, name: v.name, accent: v.accent, gender: v.gender,
      select: false }, "library", { path: "/api/voices/add",
        done: `${v.name} added. Choose it in Voices, or for one alert or project` });
  },
  dropVoice(b) {
    const { custom_voices, voice } = S.config, name = voiceOf(b.dataset.v).name;
    save({ id: b.dataset.v }, "voice", { path: "/api/voices/remove" }).then((ok) =>
      ok && toast(`${name} removed`, { custom_voices, voice }));
  },
  recordAll() {
    const { voice } = S.config, v = voiceOf(voice), go = async () => {
      M.busy = "recordAll";
      draw();
      const ok = await save({ voice }, "voice", { path: "/api/voices/record",
        done: (r) => r.note ? `Stopped: ${r.note}` : "Every alert is ready" });
      M.busy = null;
      draw();
      return ok;
    };
    if (v.provider === "local") return go();
    ask("Record all your alerts?", `This uses ${count(S.recordCost[voice],
      "character")} from your ${PROVIDER[v.provider]} account. You have
      ${num(leftToday(v.provider))} left today. Recording here goes ahead even if it needs more.`, "Record all", go);
  },
  async localGet(b) {
    try {
      S.local = (await api("/api/local/install", { model: b.dataset.v })).local;
      M.errors.delete("local");
    } catch (error) { M.errors.set("local", plain(error.message)); }
    draw();
    watchDownload();
  },
  localRemove() {
    const m = S.local.models.find((x) => x.id === S.local.model);
    const text = `This frees ${Math.round(m.disk / 1e6)} MB. Alerts that use it go back to a built-in voice.`;
    ask("Remove the free voice?", text, "Remove", () =>
      save({}, "local", { path: "/api/local/remove", done: "The free voice is removed" }));
  },
  dropPlace(b) {
    const { locations } = S.config, { name } = locations.find((p) => p.mac === b.dataset.v);
    save({ location: { mac: b.dataset.v, remove: true } }, "place").then((ok) =>
      ok && toast(`${name} removed`, { locations }));
  },
  savePlace(b) {
    const name = held("place", "").trim();
    if (!name) {
      M.errors.set("place", "Type a name first.");
      return draftText("place", "");
    }
    save({ location: { mac: b.dataset.v, name } }, "place", { keep: true, done: `${name} saved` });
  },
  idea(b) {
    const text = held("agent_instructions", S.config.agent_instructions).trimEnd();
    draftText("agent_instructions", (text ? text + "\n" : "") + IDEAS[b.dataset.i]);
  },
  async saveDraft() {
    const key = "agent_instructions", text = held(key, S.config[key]).trim();
    M.drafts.set(key, text);
    await save({ [key]: text }, key, { keep: true, done: () => S.config[key] === text ? "Saved. New sessions will read it"
      : "Saved. Something that looked like a key was taken out" });
    $(`[data-k="${key}"]`)?.focus();
  },
  clearDraft: () => draftText("agent_instructions", ""),
  async saveKey(b) {
    const provider = b.dataset.v, id = "key-" + provider, el = byId(id), key = el.value.trim();
    if (!key) {
      M.errors.set(id, "Paste a key first.");
      draw();
      return el.focus();
    }
    M.busy = id;
    draw();
    const ok = await save({ provider, key }, id, { path: "/api/key", done: `${PROVIDER[provider]} key saved` });
    M.busy = null;
    if (ok) el.value = "";
    delete M.library.voices[provider];
    draw();
  },
  testKey: (b) => play("key-" + b.dataset.v, { provider: b.dataset.v }, "/api/key/test"),
  dropKey(b) {
    const provider = b.dataset.v;
    ask(`Remove your ${PROVIDER[provider]} key?`, "Lines already recorded keep working.", "Remove", () =>
      save({ provider }, "key-" + provider, { path: "/api/key/delete", done: "Key removed" }));
  },
  retry: () => refresh(),
  async recheck() {
    M.busy = "recheck";
    draw();
    const ok = await refresh();
    M.busy = null;
    draw();
    if (ok) toast(S.config_problem ? "There is still a mistake in the file" : "Your settings file looks good");
  },
  report: openReport,
  reportCopy: () => fillReport().then(async (r) => { if (r) { await copy(r.body); toast("Copied"); } }).catch(() =>
    toast("Couldn't copy the text")),
  reportOpen: () => report?.truncated && copy(report.body).then(() => toast("Details copied. Paste them on GitHub"),
    () => toast("Couldn't copy the details. Use Copy text, then paste them on GitHub")),
  dlgNo: () => boxes.close(),
  dlgYes() {
    const { then } = boxes;
    boxes.close();
    then?.();
  },
};

// The Mac itself asks for confirmation, and only a yes there turns approval on.
async function approve(enabled) {
  const key = "answer.popup";
  M.errors.delete(key);
  M.busy = key;
  if (enabled) toast(`Your ${S.words.machine} is asking you to confirm`);
  draw();
  try {
    S = await api("/api/popup-approval", { enabled });
    if (enabled) toast("You can approve from the popup now");
  } catch (error) { M.errors.set(key, plain(error.message)); }
  M.busy = null;
  draw();
}

const CH = {
  field: saveField,
  setting: (el) => el.dataset.k === "answer.popup" ? approve(el.checked) : saveSetting(el),
  level(el) {
    const { device } = el.dataset, key = "volume." + device, value = M.drafts.get(key);
    if (value) put(key, value, { volume: { [device]: value } });
  },
  power: (el) => put("enabled", el.checked, { enabled: el.checked }),
  theme: (el) => setTheme(el.value),
  hearAlert: (el) => { M.hear.alert = el.value; listenAgain(); },
  hearProject: (el) => { M.hear.project = el.value; listenAgain(); },
  example: (el) => { M.example = el.value; listenAgain(); },
  toAlert: (el) => openSheet({ ...M.sheet, alert: el.value }).then(() => $("[data-ch=toAlert]")?.focus()),
  toProject: (el) => openSheet({ ...M.sheet, project: el.value }).then(() => $("[data-ch=toProject]")?.focus()),
  libTab(el) {
    M.library.tab = el.value;
    M.library.error = null;
    draw();
    loadLibrary();
  },
  winDay(el) {
    const { i, day } = el.dataset, { key, saved } = bothTimes(el), { days } = held(key, saved)[i];
    if (!el.checked && days.length === 1) {
      M.errors.set(key, "A quiet time needs at least one day. Remove it with the X.");
      return draw();
    }
    editTimes(el, (rows) => { rows[i].days = Object.keys(DAYS).filter((d) => d === day ? el.checked : days.includes(d));
      });
  },
  winTime(el) {
    if (el.value) editTimes(el, (rows) => { rows[el.dataset.i][el.dataset.end] = el.value; });
  },
};

// While typing or dragging: the page and "You will hear" follow at once, and it is saved on leaving the field.
let hearSoon;
const INPUT = {
  search: (el) => { M.search = { q: el.value, on: 0 }; },
  library: (el) => { M.library.query = el.value; },
  draft: (el) => { M.drafts.set(el.dataset.k, el.value); M.errors.delete(el.dataset.k); },
  field(el) {
    const where = place(el), value = readField(where[0], el);
    M.drafts.set(fieldKey(...where), el.type === "range" ? value : el.value);
    clearTimeout(hearSoon);
    hearSoon = setTimeout(() => {
      if (M.drafts.has(fieldKey(...where))) listenAgain(value === undefined ? undefined : fieldBody(value, ...where));
    }, 200);
  },
  setting: (el) => { M.drafts.set(el.dataset.k, el.type === "range" ? +el.value : el.value); },
  level(el) {
    const { device, stop } = el.dataset, key = "volume." + device,
      v = { ...held(key, pickStops(S.config.volume[device])) };
    const [low, high] = { floor: [0, v.target], target: [v.floor, v.cap], cap: [v.target, S.hardCap[device]] }[stop];
    v[stop] = Math.max(low, Math.min(high, +el.value));
    M.drafts.set(key, v);
  },
};

/* ---------- Report a problem ---------- */
const ISSUES = "https://github.com/abhishek207/headsup-mcp/issues/new";
let report = null, reports = 0;
async function fillReport(first) {
  const mine = ++reports, link = byId("reportLink"), hint = byId("reportHint");
  report = null;
  link.removeAttribute("href");
  link.setAttribute("aria-disabled", "true");
  try {
    const r = await api("/api/report/preview", {
      title: byId("reportTitle").value, summary: byId("reportSummary").value,
        details: first ? undefined : byId("reportDetails").value,
    });
    if (mine !== reports) return null;
    const url = new URL(r.url);
    if (url.origin + url.pathname !== ISSUES) throw new Error("the address isn't ours");
    if (first) byId("reportDetails").value = r.details;
    report = r;
    link.href = r.url;
    link.removeAttribute("aria-disabled");
    hint.textContent = r.truncated ? "Too long for a link. Opening GitHub copies the details, so you can paste them there." : "";
    return r;
  } catch (error) {
    if (mine === reports) hint.textContent = `The GitHub link couldn't be made: ${error.message}.`;
    throw error;
  }
}
function openReport() {
  boxes.back = document.activeElement;
  M.menu = M.search = null;
  draw();
  boxes.innerHTML = `<h2 id="dlgTitle">Report a problem</h2>
    <p>Opens a filled-in issue on GitHub for you to check and send. Nothing is sent by itself.</p>
    <label class="l">Title<input class="in" id="reportTitle" maxlength="140" placeholder="What went wrong, in a few words"></label>
    <label class="l">What happened?<textarea class="in" id="reportSummary" rows="3"
      placeholder="What you expected, and what you got."></textarea></label>
    <label class="l">Details<textarea class="in" id="reportDetails" rows="7"></textarea></label>
    <p class="hint" id="reportHint" role="status"></p>
    <div class="acts"><button class="btn quiet" data-act="dlgNo">Cancel</button>
    <button class="btn" data-act="reportCopy">Copy text</button>
    <a class="btn main" id="reportLink" data-act="reportOpen" target="_blank" rel="noopener noreferrer" aria-disabled="true">Open on
    GitHub</a></div>`;
  boxes.showModal();
  byId("reportTitle").focus();
  fillReport(true).catch(() => {});
}
async function copy(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const back = document.activeElement, box = Object.assign(document.createElement("textarea"),
    { value: text, readOnly: true, className: "sr" });
  boxes.append(box);
  box.select();
  const ok = document.execCommand("copy");
  box.remove();
  back?.focus();
  if (!ok) throw new Error("copy failed");
}

/* ---------- Light and dark ---------- */
const THEMES = ["auto", "light", "dark"], darkSystem = matchMedia("(prefers-color-scheme: dark)");
const store = (key, value) => {
  try { return value === undefined ? localStorage.getItem(key) : localStorage.setItem(key, value);
    } catch { return null; }
};
function applyTheme(theme, keep = true) {
  M.theme = THEMES.includes(theme) ? theme : "auto";
  document.documentElement.dataset.theme = M.theme === "auto" ? darkSystem.matches ? "dark" : "light" : M.theme;
  if (keep && store("theme") !== M.theme) store("theme", M.theme);
}
function setTheme(theme) {
  themeChanges++;
  applyTheme(theme);
  put("theme", theme, { theme });
}
// Before 1.8 the choice lived only in this browser. Move it into the settings file once.
let movingTheme = false;
function syncTheme() {
  const local = store("theme");
  if (movingTheme) return;
  if (S.config_problem) return applyTheme(S.config.theme, false);
  if (["light", "dark"].includes(local) && store("theme_synced") !== "1") {
    movingTheme = true;
    applyTheme(local);
    api("/api/config", { themeIfMissing: local }).then((state) => {
      S = state;
      store("theme_synced", "1");
    }, () => {}).then(() => {
      movingTheme = false;
      applyTheme(S.config.theme, store("theme_synced") === "1");
      draw();
    });
    return;
  }
  store("theme_synced", "1");
  if (!M.drafts.has("theme")) applyTheme(S.config.theme);
}

/* ---------- Clicks, keys and time ---------- */
document.addEventListener("focusin", (e) => { if (e.target.closest("#main, #side")) lastFocus = e.target; });
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"), menu = M.menu && M.menu !== "areas" && !e.target.closest(".quick, .menuwrap");
  const away = M.search && !e.target.closest(".find"), areas = M.menu === "areas" && !e.target.closest("#side");
  if (menu || areas) M.menu = null;
  if (away) M.search = null;
  if (menu || away || areas) draw();
  if (!b || b.disabled || b.ariaBusy === "true" || (!S && b.dataset.act !== "retry")) return;
  if (b.dataset.act === "reportOpen" && !report) e.preventDefault();
  if (b.matches("button")) b.focus({ preventScroll: true }); // Safari doesn't by itself, so there'd be no way back
  ACT[b.dataset.act](b);
});
document.addEventListener("change", (e) => { if (S) CH[e.target.dataset?.ch]?.(e.target); });
document.addEventListener("input", (e) => {
  const el = e.target, { in: kind, ch } = el.dataset ?? {};
  if (el.closest("#dlg") && el.id.startsWith("report")) return void fillReport().catch(() => {});
  const follow = INPUT[kind] ?? (el.matches("textarea, [type=range], [type=number], input:not([type])") ? INPUT[ch]
    : null);
  if (!S || !follow) return;
  follow(el);
  drawSoon();
});
const ENTER = { tryLine: "tryLine", place: "savePlace", "key-elevenlabs": "saveKey", "key-sarvam": "saveKey" };
document.addEventListener("keydown", (e) => {
  const el = e.target, { key } = e;
  if (e.isComposing) return;
  if (el.id === "q" && M.search) {
    if (key === "Enter") draw(); // the list may still be a frame behind the typing
    const n = $$("#hits button").length, step = { ArrowDown: 1, ArrowUp: n - 1 }[key];
    if (key === "Enter" && n) {
      e.preventDefault();
      return $("#hits .on").click();
    }
    if (step && n) {
      e.preventDefault();
      M.search.on = (Math.min(M.search.on, n - 1) + step) % n;
      draw();
      return $("#hits .on").scrollIntoView({ block: "nearest" });
    }
    if (key === "Escape") {
      e.preventDefault();
      M.search = null;
      return draw();
    }
  }
  if (key === "/" && !el.matches("input, textarea, select") && !boxes.open) {
    e.preventDefault();
    return byId("q").focus();
  }
  if (key === "Enter") {
    const act = ENTER[el.dataset.k ?? el.id];
    if (act) {
      e.preventDefault(); // else the same key press answers the question this may open
      return $(`[data-act="${act}"]`, el.closest(".row")).click();
    }
    if (el.dataset.k === "agent_instructions" && (e.metaKey || e.ctrlKey)) return $('[data-act="saveDraft"]').click();
    if (el.dataset.ch && el.matches("input:not([type]), [type=number]")) return el.dispatchEvent(new Event("change",
      { bubbles: true }));
  }
  if (key !== "Escape" || e.repeat || boxes.open || !S) return;
  if (M.menu) {
    const areas = M.menu === "areas";
    M.menu = null;
    draw();
    return areas ? $(".areas").focus() : focusMute();
  }
  if (M.sheet) return closeSheet();
  if (S.playing || S.waiting || M.sample || Date.now() < M.stopAgain) stop();
});
boxes.addEventListener("click", (e) => { if (e.target === boxes) boxes.close(); });
boxes.addEventListener("close", () => (boxes.back?.isConnected ? boxes.back : byId("title")).focus({
  preventScroll: true }));
darkSystem.addEventListener("change", () => applyTheme(M.theme, false));
addEventListener("storage", (e) => {
  if (e.key !== "theme" || !THEMES.includes(e.newValue)) return;
  themeChanges++;
  if (S) S.config.theme = e.newValue;
  applyTheme(e.newValue, false);
  draw();
});
let resized;
addEventListener("resize", () => {
  clearTimeout(resized);
  resized = setTimeout(draw, 80);
});
function route() {
  const id = location.hash.slice(1);
  M.area = Object.hasOwn(PAGE, id) ? id : "overview";
  M.menu = M.search = null;
  if (M.sheet && innerWidth < 1240) M.sheet = null;
  draw();
  scrollTo(0, 0);
  if (S) listenAgain();
}
addEventListener("popstate", route);

applyTheme(store("theme") ?? "auto", false);
route();
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 15_000);
setInterval(() => { if (!document.hidden) pollPlaying(); }, 1500);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - stateAsked > 15_000) refresh();
  });
