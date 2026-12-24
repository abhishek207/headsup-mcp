#!/usr/bin/env node
// headsup: control heads-up from the terminal.
//   headsup              open settings if stdin or stdout is a terminal; otherwise run the MCP server
//   headsup settings     open the settings page
//   headsup on | off     master switch
//   headsup mute [min]   mute for N minutes (default 60); unmute to undo
//   headsup stop [--quiet [min]]   stop and clear alerts; optionally stay quiet
//   headsup config       inspect and change settings
//   headsup status       show what would happen right now
//   headsup test [id]    play an alert now, ignoring guardrails
//   headsup say <words>  speak your own line now with your key or the local voice (like Claude's messages)
//   headsup usage        characters sent to your voice providers
//   headsup local [install [full | small] | remove]   the free local voice: status, download or switch model, delete
//   headsup version      version and maker
//   headsup install      install the plugin in Claude Code (and Codex); uninstall to undo
//   headsup serve        run the MCP server on stdio (what `npx headsup-mcp serve` starts for other MCP clients)

import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORM_WORDS, ROOT, STATUSES, activeFocus, alert, blockedReason, currentLocation, detectorProblems, loadConfig, probeDetectors, projectFor, resumePlayback, sessionTitle, stopPlaying } from "./core.mjs";
import { configCommand, configProblem, updateConfig } from "./config.mjs";
import { openUrl } from "./platform/index.mjs";
import { usageSummary } from "./speech.mjs";
import { PROVIDERS, elevenUsage, keySource } from "./tts.mjs";

const PORT = 4777;
const URL = `http://127.0.0.1:${PORT}`;
const [cmd = process.stdin.isTTY || process.stdout.isTTY ? "settings" : "serve", arg] = process.argv.slice(2);
function editConfig(fn) {
  try {
    let problem;
    updateConfig((c) => {
      problem = configProblem();
      return fn(c);
    });
    if (problem) console.log(problem.message);
    return true;
  } catch (e) {
    console.error(`Could not save settings. ${e.message}`);
    process.exitCode = 1;
    return false;
  }
}

async function up() {
  try {
    return (await (await fetch(`${URL}/api/ping`)).json()).app === "heads-up";
  } catch {
    return false;
  }
}

switch (cmd) {
  case "settings":
  case "open": {
    if (!(await up())) {
      spawn(process.execPath, [join(ROOT, "settings.mjs")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      for (let i = 0; i < 30 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
    }
    try {
      openUrl(URL);
    } catch {
      // no browser to open: the address below is enough
    }
    console.log(`Settings: ${URL}`);
    break;
  }
  case "config":
    process.exitCode = configCommand(process.argv.slice(3), process.platform === "darwin"
      ? (await import("./tray.mjs")).setTray : null);
    break;
  case "tray": {
    const action = process.argv[3] ?? "status";
    if (action === "prune") {
      const { listWaiting } = await import("./requests.mjs");
      listWaiting();
      break;
    }
    const { setTray, trayRunning } = await import("./tray.mjs");
    try {
      if (process.platform !== "darwin") throw new Error("Mac only for now.");
      if (!["on", "off", "status"].includes(action)) throw new Error("Use headsup tray on, off, or status.");
      if (action !== "status") setTray(action === "on", loadConfig().tray.start_at_login);
      console.log(trayRunning() ? "Menu bar icon is on." : "Menu bar icon is off.");
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case "on":
  case "off":
  case "unmute": {
    if (cmd !== "off") {
      try { resumePlayback(); }
      catch (e) { console.error(e.message); process.exitCode = 1; break; }
    }
    if (!editConfig((c) => {
      if (cmd !== "unmute") c.enabled = cmd === "on";
      if (cmd !== "off") c.muted_until = null;
    })) break;
    console.log(cmd === "unmute" ? "Unmuted." : `Voice alerts ${cmd}.`);
    break;
  }
  case "mute": {
    const min = Number(arg ?? 60);
    if (!(min > 0 && min <= 525600)) { console.error("Mute needs a number greater than 0 and at most 525600 minutes."); process.exitCode = 1; break; }
    const until = new Date(Date.now() + min * 60000);
    if (!editConfig((c) => ({ ...c, muted_until: until.toISOString() }))) break;
    console.log(`Muted until ${until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`);
    break;
  }
  case "stop": {
    const min = process.argv[4];
    if ((arg !== undefined && arg !== "--quiet") || (min !== undefined && !/^\d+$/.test(min)) || process.argv.length > 5) {
      console.error("Usage: headsup stop [--quiet [minutes]]");
      process.exitCode = 1;
      break;
    }
    try { console.log(stopPlaying({ quiet: arg === "--quiet", minutes: min === undefined ? undefined : Number(min) }).message); }
    catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case "status": {
    const c = loadConfig();
    const problem = configProblem();
    if (problem) {
      console.log(`Config:   ${problem.message}`);
      if (problem.kept.length) console.log(`Kept:     ${problem.kept.join(", ")}`);
    }
    const here = currentLocation(c);
    // Away detection is reported on its own line: running this command always counts as activity.
    const reason = blockedReason("completed", { ...c, alerts: undefined, away: { ...c.away, enabled: false } });
    console.log(`Alerts:   ${reason ? `blocked (${reason})` : "active"}`);
    console.log(`Away:     ${c.away.enabled ? `speaks after ${c.away.idle_seconds}s without keyboard or mouse input` : "off"}`);
    console.log(`Hooks:    permission ${c.hooks.permission ? "on" : "off"}, long tasks ${c.hooks.long_turn ? `on (${Math.round(c.hooks.long_turn_seconds / 60)} min)` : "off"}, reminder ${c.remind.enabled ? "on" : "off"}`);
    console.log(`Voice:    ${c.custom_voices.find((v) => v.id === c.voice)?.name ?? c.voice}`);
    console.log(`Live:     ${c.live.enabled ? `on, up to ${c.live.max_chars} characters a line, ${c.live.daily_chars} a day` : "off"}`);
    console.log(`Keys:     ElevenLabs ${keySource("elevenlabs") ?? "none"}, Sarvam ${keySource("sarvam") ?? "none"}`);
    const local = (await import("./local.mjs")).localStatus();
    console.log(`Local:    ${local.ready ? `ready (${local.model}), ${local.voices} voices` : local.supported ? "not downloaded (headsup local install)" : "not available here"}`);
    console.log(`Location: ${here.location ?? "unsaved network"}${c.location_lock ? " (location lock on)" : ""}`);
    const probe = probeDetectors();
    const m = probe.media;
    console.log(`Calls:    ${!(c.calls.mic || c.calls.camera) ? "off" : !m ? "unavailable" : m.camera ? "camera in use" : m.mic ? "mic in use" : "none"}`);
    // macOS names the Focus that's on ("Work"); Linux and Windows have one switch.
    const focus = activeFocus();
    const focusNow = focus === PLATFORM_WORDS.focus ? "on" : (focus ?? (PLATFORM_WORDS.focus === "Focus" ? "none" : "off"));
    const focusLabel = `${PLATFORM_WORDS.focus}:`;
    console.log(`${focusLabel.length < 10 ? focusLabel.padEnd(10) : `${focusLabel} `}${!c.calls.focus ? "off" : !probe.focus ? "unavailable" : focusNow}`);
    for (const p of detectorProblems(c, probe)) console.log(`Warning:  ${p}`);
    break;
  }
  case "test": {
    const id = arg && Object.hasOwn(STATUSES, arg) ? arg : "completed";
    const r = alert(id, { force: true, source: "cli test", since: performance.timeOrigin });
    if (!r.ok) {
      console.error(r.error);
      process.exit(1);
    }
    if (!r.played) { console.log(r.reason); await r.done; break; }
    console.log(`Playing "${r.line}"`);
    await r.done;
    break;
  }
  case "say": {
    const words = process.argv.slice(3).join(" ").trim();
    if (!words) {
      console.error('Usage: headsup say "The build is green."');
      process.exit(1);
    }
    const r = alert("completed", { force: true, source: "cli test", since: performance.timeOrigin, message: words, project: projectFor(process.cwd()), title: sessionTitle() });
    if (!r.played) { console.log(r.reason ?? r.error); await r.done; break; }
    const p = await r.prepared;
    console.log(p.stopped ? "Stopped before speaking." : p.live ? `Playing "${p.line}"` : `Playing "${p.line}" (yours wasn't spoken: ${p.note})`);
    await r.done;
    break;
  }
  case "usage": {
    const u = usageSummary();
    console.log(`Today:      ElevenLabs ${u.today.elevenlabs}, Sarvam ${u.today.sarvam} characters`);
    console.log(`This month: ElevenLabs ${u.month.elevenlabs}, Sarvam ${u.month.sarvam} characters`);
    const a = await elevenUsage();
    if (a) console.log(`ElevenLabs plan: ${a.used} of ${a.limit} credits used${a.resets ? `, resets ${new Date(a.resets).toLocaleDateString()}` : ""}`);
    break;
  }
  case "local": {
    const { DEFAULT_MODEL, MODELS, installLocal, isModel, localStatus, removeLocal } = await import("./local.mjs");
    const mb = (n) => `${Math.round(n / 1e6)} MB`;
    if (arg === "install") {
      const model = process.argv[4] ?? DEFAULT_MODEL;
      if (!isModel(model)) {
        console.error(`Pick ${Object.keys(MODELS).join(" or ")}: headsup local install ${DEFAULT_MODEL}`);
        process.exit(1);
      }
      let shown = "";
      const show = (p) => {
        const line = { unpacking: "Unpacking…", checking: "Checking that it speaks…" }[p.step] ?? `Downloading the ${p.step}: ${Math.floor((100 * p.done) / p.total)}%`;
        if (line !== shown) process.stderr.write(`\r${(shown = line).padEnd(40)}`);
      };
      try {
        const s = await installLocal({ model, onProgress: show });
        process.stderr.write("\n");
        const m = s.measured ? ` On this ${PLATFORM_WORDS.machine} a new line took ${s.measured.seconds} s and ${s.measured.memory} MB of memory.` : "";
        console.log(`The local voice (${MODELS[model].label.toLowerCase()}) is ready.${m} Pick one of its voices on the settings page: run headsup.`);
      } catch (e) {
        process.stderr.write("\n");
        console.error(`The local voice wasn't installed: ${e.message}`);
        process.exit(1);
      }
    } else if (arg === "remove") {
      removeLocal();
      // Like removing the last key on the settings page: the features that need one switch off.
      if (!PROVIDERS.some((p) => keySource(p))) editConfig((c) => ({ ...c, project_names: { ...c.project_names, enabled: false }, live: { ...c.live, enabled: false } }));
      console.log("The local voice is removed.");
    } else {
      const s = localStatus();
      const line = (m) => `  ${m.id.padEnd(6)} ${m.label}: ${mb(m.download)} download, about ${mb(m.disk)} on disk, about ${m.memory} MB of memory for ${m.seconds} s per new line`;
      if (!s.supported) console.log("Not available on this computer.");
      else if (s.ready) {
        const m = MODELS[s.model];
        const here = s.measured ? ` On this ${PLATFORM_WORDS.machine} a new line takes ${s.measured.seconds} s and ${s.measured.memory} MB of memory.` : "";
        console.log(`Ready: ${m.label.toLowerCase()}, ${s.voices} voices, about ${mb(m.disk)} on disk.${here}`);
        const other = s.models.find((x) => x.id !== s.model);
        console.log(`Switch with: headsup local install ${other.id}. Remove with: headsup local remove`);
      } else console.log(`Not downloaded. Get one with: headsup local install full (or small)\n${s.models.map(line).join("\n")}`);
    }
    break;
  }
  case "serve":
    // Nothing else may write to stdout from here on: it carries the JSON-RPC replies.
    await import("./server.mjs");
    break;
  case "install":
  case "uninstall":
    execFileSync(process.execPath, [join(ROOT, "tools", "install.mjs"), ...(cmd === "uninstall" ? ["--uninstall"] : []), ...process.argv.slice(3)], { stdio: "inherit" });
    break;
  case "version":
  case "--version":
  case "-v": {
    const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    console.log(`Heads-up ${version}. Built and maintained by Brand Bakery: https://brandbakery.tech`);
    break;
  }
  default:
    console.log("Usage: headsup [settings | on | off | mute [minutes] | unmute | stop [--quiet [minutes]] | status | config | test [alert] | say <words> | usage | local [install [full | small] | remove] | install | uninstall | version | serve]");
    console.log("With no command, opens settings if stdin or stdout is a terminal; otherwise runs the MCP server on stdio.");
    console.log(`Alerts: ${Object.keys(STATUSES).join(", ")}`);
}
