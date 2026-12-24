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
import { DEFAULTS, HEADPHONE_TUNINGS, SAY_LEVELS, normalize } from "../core.mjs";
import { PINNED } from "../local.mjs";
import { ISSUE_URL, MAX_URL_LENGTH, isIssueUrl } from "../report.mjs";
import { parseTestBody } from "../settings.mjs";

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
before(async () => {
  port = await freePort();
  const fakeBin = join(DATA, "fake-bin");
  mkdirSync(fakeBin, { recursive: true });
  for (const bin of ["afplay", "pw-play", "paplay", "ffplay", "mpg123"]) {
    writeFileSync(join(fakeBin, bin), "#!/bin/sh\nexit 0\n");
    chmodSync(join(fakeBin, bin), 0o755);
  }
  const env = { ...process.env, PATH: `${fakeBin}:${process.env.PATH}`, HEADS_UP_HOME: DATA, HEADS_UP_PORT: String(port), HEADS_UP_DISABLED: "1" };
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
});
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
  const scripts = [...readFileSync(new URL("../settings.html", import.meta.url), "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2);
  for (const [, s] of scripts) assert.ok(csp.includes(`'sha256-${createHash("sha256").update(s).digest("base64")}'`), "every inline script is allowed by hash");
});

test("settings API: other hosts, origins, sites and form posts are refused", async () => {
  assert.equal((await http("GET", "/api/state", { headers: { host: "evil.example:4777" } })).status, 403, "DNS rebinding");
  assert.equal((await post("/api/config", { enabled: false }, { origin: "https://evil.example" })).status, 403, "cross-site fetch");
  assert.equal((await post("/api/config", { enabled: false }, { origin: "null" })).status, 403, "sandboxed frame");
  assert.equal((await http("POST", "/api/config", { headers: { "content-type": "text/plain" }, body: "{}" })).status, 415, "form post");
  assert.equal((await http("GET", "/api/clip?voice=american-male&id=completed", { headers: { "sec-fetch-site": "cross-site" } })).status, 403, "embedded by another site");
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
  const html = readFileSync(new URL("../settings.html", import.meta.url), "utf8");
  const elements = new Map(), future = new Date(Date.now() + 600_000).toISOString();
  const state = { waiting: 0, config: { stop: { quiet_minutes: 10 } } };
  let calls = 0, now = 1_000_000;
  const FakeDate = Object.assign(function (...a) { return new Date(...a); }, { now: () => now, parse: Date.parse });
  const ctx = {
    S: state, Date: FakeDate, document: {}, clock: () => "later", toast() {}, refresh() {}, setTimeout() {},
    $(key) {
      if (!elements.has(key)) elements.set(key, { dataset: {}, contains: () => false, setAttribute() {} });
      return elements.get(key);
    },
    api: async () => ({ quietUntil: calls++ ? future : null, message: "" }),
  };
  runInNewContext(html.slice(html.indexOf("const PLAY_ICON"), html.indexOf("function stateView")), ctx);
  ctx.showPlaying(true);
  await ctx.stopNow();
  now += 200;
  await ctx.stopNow();
  assert.equal(calls, 1, "nervous double-click within 1/3s counts once");
  assert.equal(elements.get("#stopBtn").hidden, false);
  now += 200;
  await ctx.stopNow();
  assert.equal(calls, 2);
  assert.equal(elements.get("#stopBtn").hidden, true);
  assert.equal(elements.get("#resumeBtn").hidden, false);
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

test("settings page: new controls have radiogroup semantics, CSP compliance and updated labels", async () => {
  const html = readFileSync(new URL("../settings.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "no inline event handlers (CSP)");
  assert.match(html, /id="sayDetailGroup"[^>]*role="radiogroup"/);
  assert.match(html, /id="soundHeadphonesGroup"[^>]*role="radiogroup"/);
  assert.match(html, /How much alerts say/);
  assert.match(html, /Say where it's from/);
  assert.match(html, /Sound in earphones/);
  assert.match(html, /Hear earphones sound/);
  assert.match(html, /Hear speaker sound/);
  assert.match(html, /Speaker limit/);
  assert.match(html, /How much alerts say sets how much of them is spoken./);
  const repoUrl = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).repository.url.replace(/^git\+|\.git$/g, "");
  assert.ok(html.includes(`<a href="${repoUrl}" target="_blank" rel="noopener">Star on GitHub</a>`), "quiet footer link to repo");
  assert.ok(html.includes('id="reportOpen">Report a problem</button>'), "quiet footer link opens report dialog");
  assert.match(html, /id="reportDialog"[^>]*aria-labelledby="reportTitle"/);
  assert.match(html, /id="configBanner"[^>]*role="status"/);
  assert.doesNotMatch(html, /api\.github\.com/, "no request to GitHub");
  // Dark mode primary button ink contrasts cleanly against the violet-to-rose gradient.
  const darkOnAccent = [...html.matchAll(/--on-accent:\s*(#[0-9A-Fa-f]{6})/g)].map((m) => m[1]);
  assert.deepEqual(darkOnAccent, ["#FFFFFF", "#110F0E", "#110F0E"]);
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

test("settings page: report link starts disabled, banner stays mounted, and theme/contrast tokens meet WCAG AA", () => {
  const html = readFileSync(new URL("../settings.html", import.meta.url), "utf8");
  assert.match(html, /id="reportSubmit"[^>]*aria-disabled="true"/);
  assert.doesNotMatch(html, /id="reportSubmit"[^>]*href="/);
  assert.match(html, /id="configBanner"[\s\S]*id="configBannerList"[\s\S]*id="checkConfigBtn"/);
  assert.match(html, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  assert.match(html, /id="stopBar"[^>]*role="region"[\s\S]*aria-live="polite"[\s\S]*id="stopBtn"[\s\S]*id="stopQuietBtn"[\s\S]*id="resumeBtn"/);
  assert.match(html, /\.stop-bar\[data-mode="speaking"\][^}]*position:\s*sticky/);
  assert.match(html, /e\.key === "Escape" && !e\.repeat/);
  assert.doesNotMatch(html, /id="unmuteBtn"/);
  assert.match(html, /Quiet time after a second Stop[\s\S]*min="0"[^>]*max="240"[^>]*data-k="stop\.quiet_minutes"/);
  assert.match(html, /id="stateTitle"[^>]*tabindex="-1"/);
  assert.match(html, /addEventListener\("storage"/);
  assert.doesNotMatch(html, /<footer class="credits">[\s\S]*id="reportOpen"/, "Report a problem sits apart from credits");
  assert.match(html, /\.field::placeholder\s*\{[^}]*color:\s*var\(--ink-2\)/);
  const lum = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const light = html.slice(html.indexOf(":root {"), html.indexOf("@media (prefers-color-scheme: dark)"));
  const getVar = (block, name) => block.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
  const base = getVar(light, "--base"), ink2 = getVar(light, "--ink-2"), a = getVar(light, "--accent-a"), b = getVar(light, "--accent-b"), on = getVar(light, "--on-accent");
  assert.ok(ratio(a, on) >= 4.5, `accent-a on primary button: ${ratio(a, on)}`);
  assert.ok(ratio(b, on) >= 4.5, `accent-b on primary button: ${ratio(b, on)}`);
  assert.ok(ratio(a, base) >= 4.5, `accent-a on light base: ${ratio(a, base)}`);
  assert.ok(ratio(ink2, base) >= 4.5, `ink-2 on light base: ${ratio(ink2, base)}`);
});


test("settings API: rejected values match CLI diagnostics and preserve the file", async () => {
  const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));
  const file = join(DATA, "config.json"), before = readFileSync(file, "utf8");
  for (const [name, value, patch, route = "/api/config"] of [
    ["cooldown_seconds", "5000", { cooldown_seconds: 5000 }],
    ["muted_until", "2001-01-01T10:00:00Z", { muted_until: "2001-01-01T10:00:00Z" }],
    ["projects.sample.spoken_name", "!!!", { projects: { sample: { spoken_name: "!!!" } } }],
    ["alerts.review.words", "!!!", { id: "review", text: "!!!" }, "/api/wording"],
    ["live.enabled", "true", { live: { enabled: true } }],
  ]) {
    const checked = spawnSync(process.execPath, [cli, "config", "set", name, value, "--json"], { encoding: "utf8" });
    assert.equal(checked.status, 1, name);
    const response = await post(route, patch);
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
  assert.deepEqual(s.chimes, ["system", "soft", "bell", "wood", "drop"]);
  assert.ok(s.set.includes("alerts.approval.repeat") && s.set.includes("projects.Solo.enabled"), s.set.join());
  assert.equal(s.config.alerts.approval.repeat, 2);
  assert.equal(s.projects.find((p) => p.name === "Solo").enabled, false);
  const r = await post("/api/config", { reset: "projects.Solo.enabled" });
  assert.equal(r.status, 200, r.body);
  s = await state();
  assert.ok(!s.set.includes("projects.Solo.enabled"));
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

test("/api/state: a project's recorded greeting is looked for in the project's own voice", { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 && "ffmpeg not installed" }, async () => {
  const { loadConfig, prepare, updateConfig } = await import("../core.mjs");
  updateConfig((c) => ({ ...c, project_names: { ...c.project_names, enabled: true }, projects: { Voiced: { voice: "british-female" } } }));
  process.env.HEADS_UP_FAKE_TTS = "1";
  try {
    await prepare("british-female", "completed", { project: "Voiced", force: true }, loadConfig());
  } finally {
    delete process.env.HEADS_UP_FAKE_TTS;
  }
  const { projects } = JSON.parse((await http("GET", "/api/state")).body);
  assert.equal(projects.find((p) => p.name === "Voiced").recorded, true);
});
