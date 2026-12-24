import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { CHIMES, DEFAULTS, HEADPHONE_TUNINGS, SAY_LEVELS, TEMPLATES, normalize } from "../core.mjs";
import { PINNED } from "../local.mjs";
import { ISSUE_URL, MAX_URL_LENGTH, isIssueUrl } from "../report.mjs";
import { parseTestBody, settingsPage } from "../settings.mjs";

const SETTINGS = fileURLToPath(new URL("../settings.mjs", import.meta.url));
let port, child;

const freePort = () =>
  new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

// A raw request, so tests can send the headers a browser (or an attacker's page) would.
function http(method, path, { headers = {}, body } = {}) {
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("error", fail);
    req.end(body);
  });
}
const post = (path, body, headers = {}) => http("POST", path, { headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

// Its own settings server on a spare port, in the test DATA folder; nothing plays, no keys.
async function start(extra = {}) {
  port = await freePort();
  const fakeBin = join(DATA, "fake-bin");
  mkdirSync(fakeBin, { recursive: true });
  for (const bin of ["afplay", "pw-play", "paplay", "ffplay", "mpg123"]) {
    writeFileSync(join(fakeBin, bin), "#!/bin/sh\nexit 0\n");
    chmodSync(join(fakeBin, bin), 0o755);
  }
  const env = { ...process.env, PATH: `${fakeBin}:${process.env.PATH}`, HEADS_UP_HOME: DATA, HEADS_UP_PORT: String(port), HEADS_UP_DISABLED: "1", ...extra };
  child = spawn(process.execPath, [SETTINGS], { env, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await http("GET", "/api/ping")).status === 200) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("settings server didn't start");
}
before(() => start());
after(() => child?.kill());

test("settings page: can't be framed, and runs only its own scripts", async () => {
  const r = await http("GET", "/", { headers: { "sec-fetch-site": "none" } });
  assert.equal(r.status, 200);
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  const csp = r.headers["content-security-policy"];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
  const scripts = [...r.body.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const [, code] of scripts) assert.ok(csp.includes(`'sha256-${createHash("sha256").update(code).digest("base64")}'`), "every inline script is allowed by hash");
  assert.equal(r.body, settingsPage(), "the page as served is the three files put together");
  assert.doesNotMatch(r.body, /\/\* settings-page\./, "nothing left to put in");
  assert.doesNotMatch(r.body, /\r/, "Windows line ends would change a script's hash in the browser");
});

test("settings API: other hosts, origins, sites and form posts are refused", async () => {
  assert.equal((await http("GET", "/api/state", { headers: { host: "evil.example:4777" } })).status, 403, "DNS rebinding");
  assert.equal((await post("/api/config", { enabled: false }, { origin: "https://evil.example" })).status, 403, "cross-site fetch");
  assert.equal((await post("/api/config", { enabled: false }, { origin: "null" })).status, 403, "sandboxed frame");
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "text/plain" }, body: "{}" })).status, 415, "form post");
  assert.equal((await http("GET", "/api/chime?name=bell", { headers: { "sec-fetch-site": "cross-site" } })).status, 403, "embedded by another site");
  assert.equal((await http("GET", "/api/library?provider=sarvam", { headers: { "sec-fetch-site": "same-site" } })).status, 403);
  assert.equal((await http("GET", "/api/state", { headers: { "sec-fetch-site": "same-origin" } })).status, 200, "the page itself");
  assert.equal((await http("GET", "/api/ping")).status, 200, "the headsup command (no browser headers)");
});

test("settings API: bad bodies get a clear error, and the state never holds a key", async () => {
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "application/json" }, body: "{nope" })).status, 400);
  assert.equal((await post("/api/config", [1, 2])).status, 400);
  assert.equal((await post("/api/config", { pad: "x".repeat(200_000) })).status, 413);
  const s = await http("GET", "/api/state");
  assert.equal(s.status, 200);
  const state = JSON.parse(s.body);
  assert.deepEqual(state.keys, { elevenlabs: null, sarvam: null });
  assert.equal(state.config.project_names.enabled, false);
  assert.equal(state.config.live.enabled, false);
  const rejected = await post("/api/config", { project_names: { enabled: true }, live: { enabled: true } });
  assert.equal(rejected.status, 400);
  assert.match(JSON.parse(rejected.body).error, /Install a local voice or add a provider key/);
  const after = JSON.parse((await http("GET", "/api/state")).body).config;
  assert.equal(after.project_names.enabled, false);
  assert.equal(after.live.enabled, false);
});

test("settings API: instructions for agents save without a key and come back as agents will read them", async () => {
  const state = JSON.parse((await http("GET", "/api/state")).body);
  assert.deepEqual(state.agents, { max: 1500, preview: "" });
  const saved = JSON.parse((await post("/api/config", { ...state.config, agent_instructions: "  Name the task first.  " })).body);
  assert.equal(saved.config.agent_instructions, "Name the task first.");
  assert.match(saved.agents.preview, /theirs win:\nName the task first\.$/);
  const cleared = JSON.parse((await post("/api/config", { ...saved.config, agent_instructions: "" })).body);
  assert.equal(cleared.agents.preview, "");
});

test("settings API: the local voice unlocks project names and Claude's lines, and removing it locks them", async () => {
  const before = JSON.parse((await http("GET", "/api/local")).body).local;
  assert.equal(before.ready, false);
  assert.equal(before.installing, null);
  assert.deepEqual(before.models.map((m) => m.id), ["full", "small"]);
  // Each model's sample plays before anything is downloaded; only the two known ids.
  for (const m of before.models) {
    const r = await http("GET", m.sample);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "audio/mpeg");
  }
  for (const bad of ["__proto__", "constructor", "../settings", ""]) assert.equal((await http("GET", `/api/local/sample?model=${encodeURIComponent(bad)}`)).status, 404, bad);
  // Every voice's sample plays before the download too, from the package (nothing is made).
  const voice = await http("GET", "/api/local/preview?voice=am_michael");
  assert.equal(voice.status, 200);
  assert.equal(voice.headers["content-type"], "audio/mpeg");
  for (const bad of ["../full", "constructor", "zm_yunxi"]) assert.equal((await http("GET", `/api/local/preview?voice=${encodeURIComponent(bad)}`)).status, 404, bad);
  for (const bad of ["constructor", "toString", "huge", 1]) assert.equal((await post("/api/local/install", { model: bad })).status, 400, String(bad));
  // A downloaded voice, as far as the server can tell (nothing here speaks).
  const dir = join(DATA, "local");
  mkdirSync(join(dir, "engine"), { recursive: true });
  mkdirSync(join(dir, "model"), { recursive: true });
  writeFileSync(join(dir, "engine", "sherpa-onnx.node"), "");
  writeFileSync(join(dir, "model", PINNED.file), "");
  writeFileSync(join(dir, "installed.json"), JSON.stringify({ engine: PINNED.engine, model: PINNED.model }));
  const state = JSON.parse((await http("GET", "/api/state")).body);
  assert.equal(state.local.ready, true);
  assert.equal(state.local.model, "full");
  let saved = JSON.parse((await post("/api/config", { ...state.config, project_names: { enabled: true }, live: { enabled: true } })).body);
  assert.equal(saved.config.project_names.enabled, true);
  assert.equal(saved.config.live.enabled, true);
  const voices = JSON.parse((await http("GET", "/api/library?provider=local")).body).voices;
  assert.match(voices[0].preview, /^\/api\/local\/preview\?voice=/);
  assert.equal((await http("GET", "/api/local/preview?voice=zz_nobody")).status, 404);
  saved = JSON.parse((await post("/api/local/remove", {})).body);
  assert.equal(saved.local.ready, false);
  assert.equal(saved.config.project_names.enabled, false, "no key and no local voice: off again");
  assert.equal(saved.config.live.enabled, false);
});

test("settings API: Stop answers whether anything was playing, and cross-site Stop is refused", async () => {
  assert.deepEqual(JSON.parse((await http("GET", "/api/playing")).body), { playing: false, waiting: 0, quietUntil: null });
  const first = JSON.parse((await post("/api/stop", {})).body);
  assert.equal(first.stopped, false);
  assert.equal(first.dropped, 0);
  assert.equal(first.quietUntil, null);
  assert.match(first.message, /Press Stop again/);
  assert.equal((await post("/api/stop", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/stop", { quiet: true, minutes: 241 })).status, 400);
  const second = JSON.parse((await post("/api/stop", { quiet: true, minutes: 1 })).body);
  assert.match(second.message, /Quiet until/);
  assert.equal(JSON.parse((await http("GET", "/api/playing")).body).quietUntil, second.quietUntil);
  const automatic = await post("/api/test", { status: "completed", preview: false });
  assert.match(JSON.parse(automatic.body).note, /^Quiet until/, "save previews respect quiet");
  const preview = await post("/api/test", { status: "completed" });
  // Play gets past quiet time; this server's kill switch is what stops it.
  assert.deepEqual(JSON.parse(preview.body), { played: false, note: "disabled by HEADS_UP_DISABLED=1" }, "quiet doesn't stop the Play button");
  await post("/api/config", { muted_until: null });
  assert.equal(JSON.parse((await http("GET", "/api/playing")).body).quietUntil, null);
});

test("the page keeps Stop available for a second press and ignores rapid double-clicks", async () => {
  const page = settingsPage(), future = new Date(Date.now() + 600_000).toISOString(), sent = [];
  let now = 1_000_000;
  const M = { stopAgain: 0, sample: null }, S = { waiting: 0, playing: true, config: { stop: { quiet_minutes: 10 } } };
  const ctx = {
    M, S, Date: { now: () => now }, playbacks: 0, lastStop: 0, hush() {}, toast() {}, draw() {}, refresh() {}, setTimeout() {},
    api: async (_, body) => { sent.push(body); return { quietUntil: body.quiet ? future : null, message: "" }; },
  };
  const code = page.slice(page.indexOf("async function stop()"), page.indexOf("async function pollPlaying()"));
  runInNewContext(code, ctx);
  await ctx.stop();
  assert.ok(M.stopAgain > now, "the button offers to stay quiet");
  now += 200;
  await ctx.stop();
  assert.equal(sent.length, 1, "nervous double-click within 1/3s counts once");
  now += 200;
  await ctx.stop();
  assert.equal(JSON.stringify(sent), '[{},{"quiet":true}]');
  assert.deepEqual([M.stopAgain, S.quietUntil], [0, future]);
});

test("config contract: say and sound defaults, exports, validation and persistence", async () => {
  assert.deepEqual(SAY_LEVELS, ["short", "brief", "detailed"]);
  assert.deepEqual(HEADPHONE_TUNINGS, ["off", "light", "soft", "softest"]);
  assert.deepEqual(DEFAULTS.say, { detail: "brief", place: true });
  assert.deepEqual(DEFAULTS.sound, { headphones: "soft" });

  assert.deepEqual(normalize({}).say, { detail: "brief", place: true });
  assert.deepEqual(normalize({}).sound, { headphones: "soft" });
  assert.deepEqual(normalize({ say: { detail: "short", place: false }, sound: { headphones: "softest" } }).say, { detail: "short", place: false });
  assert.deepEqual(normalize({ sound: { headphones: "off" } }).sound, { headphones: "off" });

  for (const bad of ["verbose", "", "__proto__", "toString", 42, null]) {
    assert.equal(normalize({ say: { detail: bad } }).say.detail, "brief", String(bad));
    assert.equal(normalize({ sound: { headphones: bad } }).sound.headphones, "soft", String(bad));
  }
  assert.equal(normalize({ say: { place: "no" } }).say.place, true);

  const state = JSON.parse((await http("GET", "/api/state")).body);
  assert.deepEqual(state.config.say, { detail: "brief", place: true });
  assert.deepEqual(state.config.sound, { headphones: "soft" });

  const saved = JSON.parse((await post("/api/config", { ...state.config, say: { detail: "detailed", place: false }, sound: { headphones: "light" } })).body);
  assert.deepEqual(saved.config.say, { detail: "detailed", place: false });
  assert.deepEqual(saved.config.sound, { headphones: "light" });

  const rejected = await post("/api/config", { say: { detail: "huge", place: true }, sound: { headphones: "loud" } });
  assert.equal(rejected.status, 400);
  const after = JSON.parse((await http("GET", "/api/state")).body).config;
  assert.deepEqual(after.say, saved.config.say);
  assert.deepEqual(after.sound, saved.config.sound);
});

test("parseTestBody: strict validation, string caps, and unknown fields ignored", () => {
  const { status, opts } = parseTestBody({
    status: "review",
    detail: "detailed",
    tune: "headphones",
    where: "  " + "w".repeat(200),
    need: "n".repeat(400),
    why: "y".repeat(400),
    more: "m".repeat(600),
    project: "p".repeat(120),
    message: "x".repeat(2500),
    repeat: 3,
    volume: 100,
    force: false,
    source: "attacker",
    meta: { bad: true },
    extra: "ignored",
  });
  assert.equal(status, "review");
  assert.equal(opts.force, true);
  assert.equal(opts.source, "settings test");
  assert.equal(opts.detail, "detailed");
  assert.equal(opts.tune, "headphones");
  assert.equal(opts.where.length, 120);
  assert.equal(opts.need.length, 240);
  assert.equal(opts.why.length, 240);
  assert.equal(opts.more.length, 400);
  assert.equal(opts.project.length, 80);
  assert.equal(opts.message.length, 2000);
  assert.equal("repeat" in opts, false);
  assert.equal("volume" in opts, false);
  assert.equal("meta" in opts, false);
  assert.equal("extra" in opts, false);

  const nonStrings = parseTestBody({ status: "completed", where: 123, need: ["a"], why: {}, more: "   " });
  assert.equal("where" in nonStrings.opts, false);
  assert.equal("need" in nonStrings.opts, false);
  assert.equal("why" in nonStrings.opts, false);
  assert.equal("more" in nonStrings.opts, false);

  for (const bad of ["huge", "", "__proto__", "toString", 1, {}]) {
    assert.throws(() => parseTestBody({ status: "review", detail: bad }), { status: 400 });
    assert.throws(() => parseTestBody({ status: "review", tune: bad }), { status: 400 });
    assert.throws(() => parseTestBody({ status: bad }), { status: 400 });
  }
});

test("settings API: POST /api/test validates detail, tune and message parts strictly", async () => {
  const state = JSON.parse((await http("GET", "/api/state")).body);
  await post("/api/config", { ...state.config, chime: false, volume: { ...state.config.volume, auto: false } });

  for (const detail of SAY_LEVELS) {
    const r = await post("/api/test", { status: "review", detail, where: "Kosh", need: "Need review.", why: "Two tests failed.", more: "Refund timed out.", extra: "ignored" });
    assert.equal(r.status, 200, detail);
    assert.match(JSON.parse(r.body).note, /HEADS_UP_DISABLED/, "accepted, and the kill switch holds");
  }
  for (const tune of ["headphones", "speakers"]) {
    const r = await post("/api/test", { status: "completed", tune, repeat: 3, volume: 100 });
    assert.equal(r.status, 200, tune);
    assert.match(JSON.parse(r.body).note, /HEADS_UP_DISABLED/);
  }
  for (const bad of ["huge", "", "__proto__", "constructor", 1]) {
    assert.equal((await post("/api/test", { status: "review", detail: bad })).status, 400, "detail=" + bad);
    assert.equal((await post("/api/test", { status: "completed", tune: bad })).status, 400, "tune=" + bad);
    assert.equal((await post("/api/test", { status: bad })).status, 400, "status=" + bad);
  }
  assert.equal((await post("/api/test", { status: "completed", tune: "headphones" }, { origin: "https://evil.example" })).status, 403);
});

test("settings page: no inline handlers, no outside files, and nothing asked of another site", () => {
  const page = settingsPage();
  assert.doesNotMatch(page, /<[^>]*\son[a-z]+\s*=/i, "no inline event handlers (CSP)");
  assert.doesNotMatch(page, /<script[^>]+src|<link[^>]+stylesheet|@import|url\(\s*["']?http/i);
  assert.doesNotMatch(page, /api\.github\.com/, "no request to GitHub");
  assert.doesNotMatch(page, /fetch\(\s*["'`]http/);
  assert.equal([...page.matchAll(/\bfetch\(/g)].length, 1, "one place talks to the server");
  const { repository } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(page.includes(`href="${repository.url.replace(/^git\+|\.git$/g, "")}" target="_blank" rel="noopener">Star on GitHub</a>`));
});

test("settings page: its table of settings matches the config, in plain words", () => {
  const page = settingsPage(), code = page.slice(page.lastIndexOf("<script>") + 8);
  assert.match(code, /"\/api\/resolve"/, "which value wins is asked, not worked out");
  assert.doesNotMatch(page, /\u2014/, "no em dashes");
  const { SET, FIELD, ALERTS, CHIMES: shown } = runInNewContext(`${code.slice(code.indexOf("const GROUPS"), code.indexOf("/* ---------- State"))}; ({ SET, FIELD, ALERTS, CHIMES })`);
  assert.deepEqual(Object.keys(ALERTS).sort(), TEMPLATES.map((t) => t.id).sort(), "the page names every alert there is");
  assert.deepEqual(Object.keys(shown), ["off", ...CHIMES], "and every chime");
  const at = (path) => path.split(".").reduce((value, key) => value?.[key], DEFAULTS);
  const listed = SET.flatMap((s) => [...(s.paths ?? [s.key]), ...(s.num ? [s.num[0]] : [])]);
  for (const name of listed) assert.notEqual(at(name), undefined, `${name} is a setting`);
  // The other way round: a new setting must get a row, or be named here with where it is instead.
  const elsewhere = { enabled: "the main switch", muted_until: "Mute", theme: "Appearance", locations: "saved places", custom_voices: "Voices",
    alerts: "each alert", projects: "each project", wording: "each alert", "project_names.muted": "each project", "project_names.aliases": "each project" };
  const leaves = (o, path = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length ? leaves(v, `${path}${k}.`) : [path + k]));
  assert.deepEqual(leaves(DEFAULTS).filter((name) => !listed.includes(name) && !(name in elsewhere) && !name.startsWith("statuses.")), []);
  const text = JSON.stringify([SET.map((s) => [s.title, s.help, s.sec, s.options]), FIELD]);
  assert.doesNotMatch(text, /override|inherit|scope/i);
});

// The part of the page's script from one piece of text to another, run on its own.
function fromPage(end, names) {
  const page = settingsPage(), code = page.slice(page.lastIndexOf("<script>") + 8), cut = (a, b) => code.slice(code.indexOf(a), code.indexOf(b));
  return runInNewContext(`${cut("const GROUPS", "/* ---------- State")}; ${end}; ({ ${names} })`.replace("PLAIN_PART", () => cut("const tidy", "let looks")));
}

test("settings page: messages written for the command line reach it in plain words", async () => {
  const { plain, tidy, TOO_MANY_TIMES } = fromPage("PLAIN_PART", "plain, tidy, TOO_MANY_TIMES");
  const window = { days: ["mon"], start: "22:00", end: "07:00" }, eleven = Array(11).fill(window);
  const refused = [
    { quiet_times: eleven }, { projects: { kosh: { quiet_times: eleven } } }, { greeting: { text: "🙂" } }, { alerts: { review: { greeting: "🙂" } } },
    { projects: { kosh: { greeting: "🙂" } } }, { wording: { review: "🙂" } }, { alerts: { review: { words: "a".repeat(120) } } },
    { projects: { kosh: { spoken_name: "🙂" } } }, { project_names: { aliases: { kosh: "🙂" } } }, { stop: { shortcut: "foo" } }, { voice: "gone" },
    { alerts: { review: { voice: "gone" } } }, { live: { enabled: true } }, { location: { mac: "aa:bb:cc:dd:ee:ff", name: "y".repeat(50) } },
    { agent_instructions: "x".repeat(3000) }, { max_per_hour: 0.5 },
    { custom_voices: Array.from({ length: 31 }, (_, i) => ({ provider: "elevenlabs", provider_id: "voice" + i })) },
  ];
  for (const body of refused) {
    const r = await post("/api/config", body), said = plain(JSON.parse(r.body).error);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.match(said, /^[A-Z].*\.$/, said);
    assert.doesNotMatch(said, /JSON|speakable|modifiers|provider|headsup|\bUse [A-Z]|\w[._]\w+:|american-male/, said);
  }
  assert.equal(plain(JSON.parse((await post("/api/config", { quiet_times: eleven })).body).error), TOO_MANY_TIMES);
  assert.equal(TOO_MANY_TIMES, "You can have up to 10 quiet times by day. Remove one first.");
  // A mistake in the file itself keeps the file's words: that is where it gets fixed.
  assert.match(tidy("quiet_times: Use JSON list of up to 10 windows"), /^Use JSON list/);
});

test("settings page: Changed says default for everything, and otherwise for one alert or project", async () => {
  const page = settingsPage(), code = page.slice(page.lastIndexOf("<script>") + 8);
  const { config } = JSON.parse((await http("GET", "/api/state")).body);
  const names = ["chime", "chime_sound", "alerts.review.chime", "projects.kosh.chime", "projects.kosh.alerts.review.chime"];
  const r = await post("/api/config", { chime: true, chime_sound: "bell", alerts: { review: { chime: "wood" } }, projects: { kosh: { chime: "drop", alerts: { review: { chime: "soft" } } } } });
  assert.equal(r.status, 200, r.body);
  try {
    const html = runInNewContext(`${code.slice(code.indexOf("const GROUPS"), code.indexOf("/* ---------- Drawing"))}; S = ${r.body}; PAGE.changed()`);
    const lines = [...html.matchAll(/class="link plain"[^>]*>([\s\S]*?)<\/button>/g)].map(([, line]) => line.replace(/<[^>]*>/g, "").replace(/\s+/g, " "));
    for (const line of ["Chime: Bell, default System", "Chime: Wood, otherwise Bell", "Chime: Drop, otherwise Bell"]) assert.ok(lines.includes(line), `${line} in ${lines.join(" | ")}`);
    assert.ok(lines.some((line) => /^Review, chime: Soft, otherwise /.test(line)), lines.join(" | "));
  } finally { assert.equal((await post("/api/config", { chime: config.chime, chime_sound: config.chime_sound, reset: names.slice(2) })).status, 200); }
});

test("npm package: the page's three files are in", () => {
  const { files } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const file of ["settings.html", "settings-page.css", "settings-page.js"]) assert.ok(files.includes(file), file);
});

test("settings API: POST /api/report/preview enforces origin/JSON checks, repo URL, length cap and privacy", async () => {
  assert.equal((await post("/api/report/preview", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await http("POST", "/api/report/preview", { headers: { "content-type": "text/plain" }, body: "{}" })).status, 415);
  assert.equal((await post("/api/report/preview", {}, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await post("/api/report/preview", { title: 42 })).status, 400);
  assert.equal((await post("/api/report/preview", { details: [] })).status, 400);

  const cur = JSON.parse((await http("GET", "/api/state")).body);
  assert.equal(cur.config_problem, null);
  await post("/api/config", {
    ...cur.config,
    locations: [{ name: "Secret Home Network", mac: "aa:bb:cc:dd:ee:ff" }],
    project_names: { ...cur.config.project_names, aliases: { "secret-repo": "Secret Alias" } },
    agent_instructions: "Never tell anyone about Project Zebra",
  });
  const r = await post("/api/report/preview", { title: "Silent alerts", summary: "Nothing played." });
  assert.equal(r.status, 200);
  const preview = JSON.parse(r.body);
  assert.equal(preview.truncated, false);
  assert.equal(isIssueUrl(preview.url), true);
  assert.ok(preview.url.startsWith(ISSUE_URL + "?"));
  assert.ok(preview.url.length <= MAX_URL_LENGTH);
  for (const leak of ["Secret Home Network", "aa:bb:cc:dd:ee:ff", "secret-repo", "Secret Alias", "Project Zebra"]) {
    assert.equal(preview.details.includes(leak), false, `preview leaked ${leak}`);
  }
  assert.match(preview.details, /Changed settings: .*locations.*project_names\.aliases.*agent_instructions/);

  const over = await post("/api/report/preview", { title: "Very long", summary: "x".repeat(7000) });
  assert.equal(over.status, 200);
  const big = JSON.parse(over.body);
  assert.equal(big.truncated, true);
  assert.equal(isIssueUrl(big.url), true);
  assert.ok(big.url.length <= MAX_URL_LENGTH);
  assert.match(new URL(big.url).searchParams.get("body"), /paste/i);
  assert.ok(big.body.includes("x".repeat(100)), "full body still returned for clipboard copy");

  await post("/api/config", cur.config);
});

test("settings API: theme saves and an old browser theme cannot replace an explicit choice", async () => {
  for (const theme of ["dark", "light", "auto"]) {
    const r = await post("/api/config", { theme });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).config.theme, theme);
  }
  assert.equal((await post("/api/config", { theme: "neon" })).status, 400);
  const r = await post("/api/config", { themeIfMissing: "dark" });
  assert.equal(JSON.parse(r.body).config.theme, "auto");
});

test("settings API: a page save preserves CLI changes made since the page loaded", async () => {
  const starting = JSON.parse((await http("GET", "/api/state")).body).config;
  const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));
  const cooldown = starting.cooldown_seconds === 47 ? 48 : 47;
  execFileSync(process.execPath, [cli, "config", "set", "cooldown_seconds", String(cooldown)]);
  const target = starting.volume.speakers.target === 67 ? 68 : 67;
  const r = await post("/api/config", { volume: { speakers: { target } } }, { "sec-fetch-site": "same-origin" });
  assert.equal(r.status, 200);
  const saved = JSON.parse(r.body).config;
  assert.equal(saved.cooldown_seconds, cooldown);
  assert.equal(saved.volume.speakers.target, target);
  assert.equal(saved.volume.speakers.cap, starting.volume.speakers.cap);
  await post("/api/config", { cooldown_seconds: starting.cooldown_seconds, volume: starting.volume });
});

test("settings API: the config banner gets recovery details and reports get only the category", async () => {
  const config = join(DATA, "config.json");
  const good = readFileSync(config, "utf8");
  writeFileSync(config, '{"agent_instructions":"private broken contents",}');
  try {
    const state = JSON.parse((await http("GET", "/api/state")).body);
    assert.equal(state.config_problem.using, "config.last-good.json");
    assert.match(state.config_problem.message, /invalid JSON/);
    const report = JSON.parse((await post("/api/report/preview", {})).body).details;
    assert.match(report, /^Recent notes: config(?:,|$)/m);
    assert.doesNotMatch(report, /private broken contents|config.last-good|invalid JSON/);
  } finally { writeFileSync(config, good); }
  const state = JSON.parse((await http("GET", "/api/state")).body);
  assert.equal(state.config_problem, null);
});

test("settings API: strict JSON media type, non-empty body, and UTF-8 byte cap", async () => {
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "application/jsonp" }, body: "{}" })).status, 415);
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "application/json; charset=utf-8" }, body: "{}" })).status, 200);
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "application/json" }, body: "" })).status, 400);
  assert.equal((await post("/api/config", { pad: "界".repeat(40000) })).status, 413);
});

test("settings API: conflicting volume limits return 400 with conflicting values and change nothing", async () => {
  const before = JSON.parse((await http("GET", "/api/state")).body).config;
  const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));
  execFileSync(process.execPath, [cli, "config", "set", "volume.speakers.floor", "60"]);
  try {
    const r = await post("/api/config", { volume: { speakers: { cap: 5 } } });
    assert.equal(r.status, 400);
    const err = JSON.parse(r.body).error;
    assert.match(err, /floor.*60%|60%.*floor/i);
    assert.match(err, /target.*65%|65%.*target/i);
    assert.match(err, /cap.*5%|5%.*cap/i);
    const after = JSON.parse((await http("GET", "/api/state")).body).config.volume.speakers;
    assert.deepEqual(after, { floor: 60, target: 65, cap: 80 });
  } finally {
    await post("/api/config", { volume: before.volume });
  }
});

test("settings API: wrong setting values trigger the config banner via config.mjs check", async () => {
  const config = join(DATA, "config.json");
  const good = readFileSync(config, "utf8");
  writeFileSync(config, JSON.stringify({ enabled: "wrong", theme: "dark", max_per_hour: "wrong", chime: "wrong", voice: "wrong" }));
  try {
    const state = JSON.parse((await http("GET", "/api/state")).body);
    assert.ok(state.config_problem);
    const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));
    const checked = spawnSync(process.execPath, [cli, "config", "check", "--json"], { encoding: "utf8" });
    assert.equal(checked.status, 1);
    const problems = JSON.parse(checked.stdout).problems;
    assert.deepEqual(state.config_problem.problems, problems);
    const report = JSON.parse((await post("/api/report/preview", {})).body).details;
    assert.match(report, /^Recent notes: config(?:,|$)/m);
  } finally { writeFileSync(config, good); }
  assert.equal(JSON.parse((await http("GET", "/api/state")).body).config_problem, null);
});

test("settings page: text colours meet WCAG AA in light and dark", () => {
  const page = settingsPage();
  assert.match(page, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  const rgb = (hex) => (hex.length === 4 ? [...hex.slice(1)].map((c) => c + c) : hex.slice(1).match(/../g)).map((h) => parseInt(h, 16) / 255);
  const lum = (hex) => rgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const light = page.slice(page.indexOf(":root {"), page.indexOf(':root[data-theme="dark"] {'));
  const dark = page.slice(page.indexOf(':root[data-theme="dark"] {'), page.indexOf("* { box-sizing"));
  for (const [mode, block] of Object.entries({ light, dark })) {
    const color = (name) => block.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{3,6})\\b`))[1];
    for (const name of ["--ink", "--ink-2", "--ink-3", "--accent-ink", "--amber", "--red"]) {
      const r = ratio(color(name), color("--base"));
      assert.ok(r >= 4.5, `${mode} ${name} on the page: ${r.toFixed(2)}`);
    }
    for (const name of ["--accent-a", "--accent-b"]) {
      const r = ratio(color(name), color("--on-accent"));
      assert.ok(r >= 4.5, `${mode} button text on ${name}: ${r.toFixed(2)}`);
    }
  }
});

test("settings API: rejected values match CLI diagnostics and preserve the file", async () => {
  const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));
  const file = join(DATA, "config.json"), before = readFileSync(file, "utf8");
  for (const [name, value, patch] of [
    ["cooldown_seconds", "5000", { cooldown_seconds: 5000 }],
    ["muted_until", "2001-01-01T10:00:00Z", { muted_until: "2001-01-01T10:00:00Z" }],
    ["projects.sample.spoken_name", "!!!", { projects: { sample: { spoken_name: "!!!" } } }],
    ["alerts.review.words", "!!!", { alerts: { review: { words: "!!!" } } }],
    ["live.enabled", "true", { live: { enabled: true } }],
  ]) {
    const checked = spawnSync(process.execPath, [cli, "config", "set", name, value, "--json"], { encoding: "utf8" });
    assert.equal(checked.status, 1, name);
    const response = await post("/api/config", patch);
    assert.equal(response.status, 400, name);
    assert.equal(JSON.parse(response.body).error, JSON.parse(checked.stdout).error, name);
  }
  assert.equal(readFileSync(file, "utf8"), before);
});

test("/api/resolve: the winning values, the words and why it would not play, with nothing recorded", async () => {
  const save = await post("/api/config", { greeting: { text: "Hi" }, projects: { "my.app": { greeting: "Boss", volume: { speakers: 55 }, alerts: { approval: { chime: "bell", words: "Look." } } } } });
  assert.equal(save.status, 200, save.body);
  const history = async () => JSON.parse((await http("GET", "/api/state")).body).history.length;
  const before = await history();
  const r = await post("/api/resolve", { alert: "approval", project: "my.app" });
  assert.equal(r.status, 200, r.body);
  const answer = JSON.parse(r.body);
  assert.deepEqual(answer.fields.greeting, { value: "Boss", from: "project" });
  assert.deepEqual(answer.fields.chime, { value: "bell", from: "project alert" });
  assert.deepEqual(answer.fields.volume.speakers, { value: 55, from: "project" });
  assert.deepEqual(answer.fields.volume.headphones, { value: null, from: "everything" });
  assert.deepEqual([answer.plays, answer.reason], [false, "disabled by HEADS_UP_DISABLED=1"]);
  assert.equal(typeof answer.line, "string");
  assert.equal(await history(), before);
  assert.equal(JSON.parse((await post("/api/resolve", { alert: "approval" })).body).fields.greeting.value, "Hi");
  for (const body of [{}, { alert: "nope" }, { alert: "approval", project: "__proto__" }, { alert: "approval", project: " constructor " }]) assert.equal((await post("/api/resolve", body)).status, 400, JSON.stringify(body));
  for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { host: "evil.example" }]) {
    assert.equal((await post("/api/resolve", { alert: "approval" }, headers)).status, 403, JSON.stringify(headers));
  }
});

test("/api/config and /api/state: set names, projects, chimes, and resetting one field", async () => {
  const state = async () => JSON.parse((await http("GET", "/api/state")).body);
  await post("/api/config", { alerts: { approval: { repeat: 2 } }, projects: { Solo: { enabled: false } } });
  let s = await state();
  assert.ok("alerts.approval.repeat" in s.was && s.was["projects.Solo.enabled"] === true, JSON.stringify(s.was));
  assert.equal(s.config.alerts.approval.repeat, 2);
  assert.equal(s.config.projects.Solo.enabled, false);
  assert.ok(s.projects.some((p) => p.name === "Solo"), "a project with a choice of its own is listed");
  const r = await post("/api/config", { reset: "projects.Solo.enabled" });
  assert.equal(r.status, 200, r.body);
  s = await state();
  assert.ok(!("projects.Solo.enabled" in s.was));
  assert.equal(s.config.projects?.Solo, undefined);
  for (const reset of ["nope", "projects.__proto__.chime", "answer.popup", 7]) assert.equal((await post("/api/config", { reset })).status, 400, String(reset));
  const bad = await post("/api/config", { alerts: { approval: { chime: "kazoo" } } });
  assert.equal(bad.status, 400, bad.body);
});

test("/api/chime serves the four chimes, and /api/test takes an alert name", async () => {
  for (const name of ["soft", "bell", "wood", "drop"]) {
    const r = await http("GET", `/api/chime?name=${name}`);
    assert.deepEqual([r.status, r.headers["content-type"]], [200, "audio/mpeg"], name);
  }
  for (const name of ["system", "../paths.mjs", ""]) assert.equal((await http("GET", `/api/chime?name=${encodeURIComponent(name)}`)).status, 404, name);
  assert.equal(parseTestBody({ alert: "approval", project: "my.app", voice: "indian-male" }).status, "approval");
  const r = await post("/api/test", { alert: "approval", project: "my.app", voice: "indian-male", preview: false });
  assert.match(r.body, /HEADS_UP_DISABLED/);
});

test("/api/state: every default, what each changed name goes back to, and a project's own name", async () => {
  const state = async () => JSON.parse((await http("GET", "/api/state")).body);
  const saved = await post("/api/config", {
    voice: "british-male",
    project_names: { aliases: { "page-app": "The page" } },
    projects: { "page-app": { voice: "indian-male" } },
    alerts: { review: { voice: "australian-male" } },
  });
  assert.equal(saved.status, 200, saved.body);
  const s = await state();
  assert.equal(s.defaults.voice, DEFAULTS.voice);
  assert.equal(s.defaults.greeting.text, DEFAULTS.greeting.text);
  assert.equal(s.was["alerts.review.voice"], "british-male", "an alert goes back to the main voice");
  assert.equal(s.was["projects.page-app.voice"], "british-male");
  const project = s.projects.find((p) => p.name === "page-app");
  assert.equal(project.default_name, "Page App", "what is said without the name the user gave it");
});

test("/api/resolve: `set` answers for an edit that isn't saved, and output says how loud", async () => {
  const file = join(DATA, "config.json"), before = readFileSync(file, "utf8");
  const ask = async (body) => JSON.parse((await post("/api/resolve", body)).body);
  const tried = await ask({ alert: "error", set: { alerts: { error: { words: "It broke.", chime: "drop" } } } });
  assert.deepEqual(tried.fields.words, { value: "It broke.", from: "alert" });
  assert.deepEqual(tried.fields.chime, { value: "drop", from: "alert" });
  assert.equal(tried.line, "Hello. Something went wrong. Please take a look.", "words no voice here can speak: what plays instead");
  assert.ok(["speakers", "headphones"].includes(tried.output.device), tried.output.device);
  assert.ok(tried.output.volume === null || (tried.output.volume >= 0 && tried.output.volume <= 100));
  assert.equal(readFileSync(file, "utf8"), before, "nothing saved");
  assert.notEqual((await ask({ alert: "error" })).fields.words.value, "It broke.");
  const bad = await post("/api/resolve", { alert: "error", set: { alerts: { error: { chime: "kazoo" } } } });
  assert.equal(bad.status, 400);
  await post("/api/config", { alerts: { error: { words: "It broke." } } });
  assert.equal((await ask({ alert: "error", set: { reset: ["alerts.error.words"] } })).fields.words.from, "everything", "what a reset would do");
  assert.equal((await ask({ alert: "error" })).fields.words.value, "It broke.", "still saved");
  for (const reset of [[1], ["nope"]]) assert.equal((await post("/api/resolve", { alert: "error", set: { reset } })).status, 400);
  await post("/api/config", { reset: "alerts.error.words" });
});

test("/api/test with ask: a paid voice says what it needs, and records and plays nothing", async (t) => {
  const main = { port, child };
  t.after(() => {
    child.kill();
    ({ port, child } = main);
  });
  assert.match((await post("/api/test", { ask: true, status: "completed", voice: "american-male", message: "The build is green." })).body, /HEADS_UP_DISABLED/, "no key, so nothing can be recorded");
  await start({ ELEVENLABS_API_KEY: "test-key-never-sent" });
  const ask = async (body) => JSON.parse((await post("/api/test", { ask: true, ...body })).body);
  const usage = async () => JSON.parse((await http("GET", "/api/state")).body).usage.today;
  const before = await usage(), message = "The build is green.";
  const { played, recording } = await ask({ status: "completed", voice: "american-male", message });
  assert.equal(played, false);
  assert.deepEqual([recording.voice, recording.provider], ["american-male", "elevenlabs"]);
  assert.ok(recording.chars >= message.length && recording.left >= 0, JSON.stringify(recording));
  assert.deepEqual(await usage(), before, "nothing recorded");
  await post("/api/config", { reset: ["greeting.text", "alerts.completed.words"] });
  // A line that is already recorded, and a test nobody asks about first, go straight to playing.
  for (const body of [{ status: "completed", voice: "american-male" }, { status: "completed", voice: "american-male", message, ask: false }])
    assert.match((await ask(body)).note, /HEADS_UP_DISABLED/, JSON.stringify(body));
});

test("/api/config: a list of resets goes in one save, and one bad name stops them all", async () => {
  const state = async () => JSON.parse((await http("GET", "/api/state")).body);
  const saved = await post("/api/config", { repeat: 2, alerts: { question: { repeat: 3, chime: "bell" } } });
  assert.equal(saved.status, 200, saved.body);
  assert.equal((await post("/api/config", { reset: ["repeat", "nope"] })).status, 400);
  assert.equal((await state()).config.repeat, 2, "nothing reset");
  const r = await post("/api/config", { reset: ["repeat", "alerts.question.repeat", "alerts.question.chime"] });
  assert.equal(r.status, 200, r.body);
  const s = await state();
  assert.equal(s.config.repeat, DEFAULTS.repeat);
  assert.ok(!Object.keys(s.was).some((name) => name.startsWith("alerts.question")), JSON.stringify(s.was));
});

test("only the page's own switch turns on Mac approvals, never /api/config", async () => {
  const on = async () => JSON.parse((await http("GET", "/api/state")).body).config.answer.popup;
  const before = await on();
  for (const answer of [{ popup: !before }, { popup: "yes" }, {}]) {
    const r = await post("/api/config", { answer, max_per_hour: 7 });
    assert.deepEqual([r.status, JSON.parse(r.body).error.replace("answer: ", "")], [400, "Only the user can change this, on the settings page"]);
  }
  const { answer, max_per_hour } = JSON.parse((await http("GET", "/api/state")).body).config;
  assert.deepEqual([answer.popup, max_per_hour === 7], [before, false], "nothing in that save is kept");
  assert.equal((await post("/api/config", { answer })).status, 200, "sent back as it is, it changes nothing");
  assert.equal((await post("/api/config", { reset: ["answer.popup"] })).status, 400);
  assert.equal((await post("/api/popup-approval", { enabled: true }, { origin: "https://evil.example" })).status, 403);
  assert.equal(await on(), before);
});

test("/api/voices/add: select false adds a voice and keeps the main one", async () => {
  const state = async () => JSON.parse((await http("GET", "/api/state")).body);
  const { voice } = (await state()).config;
  const add = { provider: "elevenlabs", provider_id: "testVoice1234567890", name: "Test", accent: "Test", gender: "female" };
  const r = await post("/api/voices/add", { ...add, select: false });
  assert.equal(r.status, 200, r.body);
  const { config } = JSON.parse(r.body), added = config.custom_voices.at(-1);
  assert.deepEqual([config.voice, added.name], [voice, "Test"]);
  assert.equal(JSON.parse((await post("/api/voices/remove", { id: added.id })).body).config.custom_voices.length, config.custom_voices.length - 1);
});
