// Tests for tools/headsup-tray.swift (macOS + swiftc only).
// Runs entirely offscreen via the hidden --headless test flag; never shows a window or menu bar icon.

import "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { has } from "../platform/common.mjs";

const skip = process.platform !== "darwin" ? "macOS only" : !has("swiftc") ? "swiftc not installed" : false;
const ROOT = join(import.meta.dirname, "..");

let workDir = "";
let bin = "";

function runCard(input, { args = ["--headless"], closeStdin = true, waitBeforeCloseMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["card", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
    if (input !== null) child.stdin.write(input);
    if (closeStdin) {
      if (waitBeforeCloseMs > 0) setTimeout(() => child.stdin.end(), waitBeforeCloseMs);
      else child.stdin.end();
    }
  });
}

describe("headsup-tray (macOS helper)", { skip }, () => {
  before(() => {
    workDir = mkdtempSync(join(tmpdir(), "headsup-tray-test-"));
    bin = join(workDir, "headsup-tray");
    execFileSync("swiftc", ["-O", join(ROOT, "tools", "headsup-tray.swift"), "-o", bin], { stdio: "pipe" });
  });

  after(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  test("rejects missing or invalid card inputs cleanly and prints nothing", async () => {
    const cases = [
      ["empty stdin", ""],
      ["malformed json", "{not json\n"],
      ["wrong version", JSON.stringify({ v: 2, id: "bad-v", app: "claude-code", kind: "permission", ask: "Run?" }) + "\n"],
      ["missing id", JSON.stringify({ v: 1, id: "   ", app: "claude-code", kind: "permission", ask: "Run?" }) + "\n"],
      ["missing ask", JSON.stringify({ v: 1, id: "no-ask", app: "claude-code", kind: "permission", ask: "  " }) + "\n"],
      ["invalid kind", JSON.stringify({ v: 1, id: "bad-kind", app: "claude-code", kind: "unknown", ask: "Run?" }) + "\n"],
      ["question with no options", JSON.stringify({ v: 1, id: "q-empty", app: "claude-code", kind: "question", ask: "Pick?", options: [] }) + "\n"],
      ["question with blank label", JSON.stringify({ v: 1, id: "q-blank", app: "claude-code", kind: "question", ask: "Pick?", options: [{ label: " " }] }) + "\n"],
      ["negative seconds", JSON.stringify({ v: 1, id: "neg-sec", app: "claude-code", kind: "permission", ask: "Run?", seconds: -5 }) + "\n"],
      ["invalid theme", JSON.stringify({ v: 1, id: "bad-theme", app: "claude-code", kind: "permission", ask: "Run?", theme: "neon" }) + "\n"],
    ];

    for (const [name, payload] of cases) {
      const r = await runCard(payload);
      assert.equal(r.code, 0, `${name}: expected exit 0`);
      assert.equal(r.stdout, "", `${name}: expected empty stdout`);
    }
  });

  test("closes at once and prints nothing when stdin ends", async () => {
    const payload = JSON.stringify({
      v: 1, id: "eof-1", app: "claude-code", kind: "permission", ask: "Run tests?", accept: true, seconds: 30,
    }) + "\n";
    const t0 = Date.now();
    const r = await runCard(payload, { closeStdin: true, waitBeforeCloseMs: 120 });
    const elapsed = Date.now() - t0;
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
    assert.ok(elapsed < 2000, `expected quick exit after stdin EOF, took ${elapsed}ms`);
  });

  test("closes at once and prints nothing on SIGTERM", async () => {
    const payload = JSON.stringify({
      v: 1, id: "sigterm-1", app: "claude-code", kind: "permission", ask: "Run tests?", accept: true, seconds: 30,
    }) + "\n";
    const child = spawn(bin, ["card", "--headless"], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stdin.write(payload);
    await new Promise((r) => setTimeout(r, 150));
    const t0 = Date.now();
    const done = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    child.kill("SIGTERM");
    const r = await done;
    assert.equal(r.code, 0);
    assert.equal(stdout, "");
    assert.ok(Date.now() - t0 < 2000, "expected quick exit after SIGTERM");
  });

  test("closes and prints nothing after seconds elapse while stdin stays open", async () => {
    const payload = JSON.stringify({
      v: 1, id: "timeout-1", app: "codex", kind: "plan", ask: "Proceed?", accept: true, seconds: 0.25,
    }) + "\n";
    const t0 = Date.now();
    const r = await runCard(payload, { closeStdin: false });
    const elapsed = Date.now() - t0;
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
    assert.ok(elapsed >= 200 && elapsed < 3000, `expected ~250ms timeout, took ${elapsed}ms`);
  });

  test("allows only one active card per id", async () => {
    const payload = JSON.stringify({
      v: 1, id: "dup-shared-id", app: "claude-code", kind: "permission", ask: "Run build?", seconds: 10,
    }) + "\n";

    const first = spawn(bin, ["card", "--headless"], { stdio: ["pipe", "pipe", "pipe"] });
    let firstOut = "";
    first.stdout.on("data", (d) => (firstOut += d.toString()));
    first.stdin.write(payload);

    await new Promise((r) => setTimeout(r, 250));

    const second = await runCard(payload, { closeStdin: false });
    assert.equal(second.code, 0);
    assert.equal(second.stdout, "");

    const firstDone = new Promise((resolve) => first.on("close", resolve));
    first.stdin.end();
    await firstDone;
    assert.equal(firstOut, "");
  });

  test("hidden test flags can never emit accept", async () => {
    const payload = JSON.stringify({
      v: 1, id: "no-fake-accept", app: "claude-code", kind: "permission", ask: "Run rm -rf?", accept: true, seconds: 0.2,
    }) + "\n";
    const r = await runCard(payload, { args: ["--headless", "--accept", "--decision", "accept"], closeStdin: false });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
  });

  test("accept defaults to false, turns off when detail overflows, and confirm card uses its own buttons without Stop", async () => {
    const inspect = async (obj) => {
      const r = await runCard(JSON.stringify(obj) + "\n", {
        args: ["--headless", "--inspect-ui"],
        closeStdin: true,
        waitBeforeCloseMs: 80,
      });
      assert.equal(r.code, 0);
      assert.equal(r.stdout, "");
      return JSON.parse(r.stderr.trim().split("\n").pop());
    };

    const omitted = await inspect({ v: 1, id: "acc-omit", app: "claude-code", kind: "permission", ask: "Run?" });
    assert.equal(omitted.acceptShown, false);
    assert.equal(omitted.acceptOffLine, true);
    assert.equal(omitted.stopControl, true);
    assert.deepEqual(omitted.buttons, ["Decline", "Change"]);

    const explicitFalse = await inspect({ v: 1, id: "acc-false", app: "codex", kind: "plan", ask: "Apply?", accept: false });
    assert.equal(explicitFalse.acceptShown, false);
    assert.equal(explicitFalse.acceptOffLine, true);
    assert.deepEqual(explicitFalse.buttons, ["Change"]);

    const explicitTrue = await inspect({ v: 1, id: "acc-true", app: "claude-code", kind: "permission", ask: "Run?", detail: "npm test", accept: true });
    assert.equal(explicitTrue.acceptShown, true);
    assert.equal(explicitTrue.detailWhole, true);
    assert.equal(explicitTrue.acceptOffLine, false);
    assert.equal(explicitTrue.stopControl, true);
    assert.deepEqual(explicitTrue.buttons, ["Accept", "Decline", "Change"]);

    const confirmCard = await inspect({
      v: 1, id: "confirm-1", app: "other", kind: "confirm",
      ask: "Allow approval from Heads-up popups?",
      detail: "You can approve the exact action shown in a Heads-up popup.",
      accept: true, seconds: 30,
    });
    assert.equal(confirmCard.kind, "confirm");
    assert.equal(confirmCard.acceptShown, true);
    assert.equal(confirmCard.acceptOffLine, false);
    assert.equal(confirmCard.stopControl, false);
    assert.deepEqual(confirmCard.buttons, ["Allow", "Not now"]);

    const hugeDetail = "echo " + "x".repeat(20_000);
    const oversized = await inspect({ v: 1, id: "acc-huge", app: "claude-code", kind: "permission", ask: "Run?", detail: hugeDetail, accept: true });
    assert.equal(oversized.detailWhole, false);
    assert.equal(oversized.acceptShown, false);
    assert.equal(oversized.acceptOffLine, true);
    assert.deepEqual(oversized.buttons, ["Decline", "Change"]);
  });

  test("tray exits cleanly when tray.enabled becomes false, stays under 25 MB, and allows only one instance", async () => {
    const dataDir = join(workDir, "tray-data");
    const playLock = join(workDir, "tray-runtime", "playing.lock");
    mkdirSync(join(dataDir, "requests"), { recursive: true });
    mkdirSync(join(workDir, "tray-runtime"), { recursive: true });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ tray: { enabled: true, count: 10 }, stop: { quiet_minutes: 10, shortcut: "off" } }));
    writeFileSync(join(dataDir, "state.json"), JSON.stringify({ history: [] }));

    const first = spawn(bin, ["tray", "--data", dataDir, "--playing", playLock, "--node", "/bin/sh", "--cli", "/usr/bin/true", "--headless"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 350));

    const ps = spawnSync("ps", ["-o", "rss=", "-p", String(first.pid)], { encoding: "utf8" });
    const rssMb = (Number(ps.stdout.trim()) * 1024) / (1024 * 1024);
    assert.ok(rssMb > 0 && rssMb < 25, `expected tray RSS < 25 MB, got ${rssMb.toFixed(1)} MB`);

    const dupCode = await new Promise((resolve) => {
      const dup = spawn(bin, ["tray", "--data", dataDir, "--playing", playLock, "--node", "/bin/sh", "--cli", "/usr/bin/true", "--headless"], { stdio: "ignore" });
      dup.on("close", resolve);
    });
    assert.equal(dupCode, 0);

    const exited = new Promise((resolve) => first.on("close", resolve));
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ tray: { enabled: false, count: 10 }, stop: { quiet_minutes: 10, shortcut: "off" } }));
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 3000))]);
    if (code === "timeout") first.kill("SIGTERM");
    assert.equal(code, 0, "tray should exit when tray.enabled becomes false");
  });

  test("keys mode handles off, invalid shortcut, shared runtime lock across HEADS_UP_HOME, and --playing hold", async () => {
    const dataDir = join(workDir, "keys-data");
    const otherHome = join(workDir, "keys-other-home");
    const runtimeDir = join(workDir, "keys-runtime");
    const playLock = join(runtimeDir, "playing.lock");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(otherHome, { recursive: true });
    mkdirSync(runtimeDir, { recursive: true });

    // "off" exits immediately with no stderr.
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ stop: { shortcut: "off" } }));
    const offRes = spawnSync(bin, ["keys", "--playing", playLock, "--node", "/bin/sh", "--cli", "/usr/bin/true"], {
      env: { ...process.env, HEADS_UP_HOME: dataDir }, input: "", encoding: "utf8",
    });
    assert.equal(offRes.status, 0);
    assert.equal(offRes.stderr, "");

    // Invalid and duplicate-modifier shortcuts print once to stderr and exit 0 cleanly.
    for (const bad of ["not-a-valid-key", "ctrl+ctrl+s", "s"]) {
      writeFileSync(join(dataDir, "config.json"), JSON.stringify({ stop: { shortcut: bad } }));
      const badRes = spawnSync(bin, ["keys", "--playing", playLock, "--node", "/bin/sh", "--cli", "/usr/bin/true"], {
        env: { ...process.env, HEADS_UP_HOME: dataDir }, input: "", encoding: "utf8",
      });
      assert.equal(badRes.status, 0, bad);
      const badLines = badRes.stderr.trim().split("\n").filter(Boolean);
      assert.equal(badLines.length, 1, `${bad}: expected one stderr warning, got: ${badRes.stderr}`);
      assert.match(badLines[0], /shortcut/i);
    }

    // Valid shortcut: if the runner allows Carbon hotkeys, verify linger, --playing hold/reset, and shared runtime lock;
    // if the headless runner refuses Carbon hotkeys, verify clean exit 0 with one stderr line.
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ stop: { shortcut: "ctrl+alt+f19" } }));
    writeFileSync(join(otherHome, "config.json"), JSON.stringify({ stop: { shortcut: "ctrl+alt+f18" } }));
    writeFileSync(playLock, JSON.stringify({ pid: process.pid }));
    const child = spawn(bin, ["keys", "--node", "/bin/sh", "--cli", "/usr/bin/true", "--playing", playLock, "--linger", "0.35"], {
      env: { ...process.env, HEADS_UP_HOME: dataDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d.toString()));
    let exitedEarly = null;
    child.on("close", (code) => { exitedEarly = code; });
    await new Promise((r) => setTimeout(r, 300));

    if (exitedEarly !== null) {
      rmSync(playLock, { force: true });
      assert.equal(exitedEarly, 0);
      assert.equal(stderr.trim().split("\n").filter(Boolean).length, 1);
    } else {
      // A second keys process with a different HEADS_UP_HOME exits immediately because keys.lock lives in the shared runtime dir.
      const dup = spawnSync(bin, ["keys", "--node", "/bin/sh", "--cli", "/usr/bin/true", "--playing", playLock], {
        env: { ...process.env, HEADS_UP_HOME: otherHome }, input: "", encoding: "utf8", timeout: 2000,
      });
      assert.equal(dup.status, 0);
      assert.equal(dup.stderr, "");

      // Closing stdin while playing.lock holds a live PID must keep keys alive past the linger window.
      child.stdin.end();
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(exitedEarly, null, "keys should hold exit countdown while playing.lock has a live player");

      // Removing playing.lock starts the linger countdown and exits cleanly.
      const t0 = Date.now();
      const closed = new Promise((resolve) => child.on("close", resolve));
      rmSync(playLock, { force: true });
      const code = await Promise.race([closed, new Promise((r) => setTimeout(() => r("timeout"), 3000))]);
      if (code === "timeout") child.kill("SIGTERM");
      assert.equal(code, 0);
      assert.ok(Date.now() - t0 >= 250, "expected keys to linger after playing.lock clears");
    }
  });
});
