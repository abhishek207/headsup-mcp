// Tests for tools/headsup-tray.swift (macOS + swiftc only).
// Runs entirely offscreen via the hidden --headless test flag; never shows a window or menu bar icon.

import "./helpers.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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
    child.on("close", (code, signal) => {
      const lines = stdout.trim().split("\n").filter(Boolean);
      let json = null;
      if (lines.length === 1) {
        try { json = JSON.parse(lines[0]); } catch {}
      }
      resolve({ code, signal, stdout, stderr, lines, json });
    });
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

  test("rejects missing or invalid card inputs with a single dismiss JSON line", async () => {
    const cases = [
      ["empty stdin", ""],
      ["malformed json", "{not json\n"],
      ["wrong version", JSON.stringify({ v: 2, id: "bad-v", app: "Claude Code", kind: "permission", ask: "Run?" }) + "\n"],
      ["missing id", JSON.stringify({ v: 1, id: "   ", app: "Claude Code", kind: "permission", ask: "Run?" }) + "\n"],
      ["missing ask", JSON.stringify({ v: 1, id: "no-ask", app: "Claude Code", kind: "permission", ask: "  " }) + "\n"],
      ["invalid kind", JSON.stringify({ v: 1, id: "bad-kind", app: "Claude Code", kind: "unknown", ask: "Run?" }) + "\n"],
      ["question with no options", JSON.stringify({ v: 1, id: "q-empty", app: "Claude Code", kind: "question", ask: "Pick?", options: [] }) + "\n"],
      ["question with blank label", JSON.stringify({ v: 1, id: "q-blank", app: "Claude Code", kind: "question", ask: "Pick?", options: [{ label: " " }] }) + "\n"],
      ["negative seconds", JSON.stringify({ v: 1, id: "neg-sec", app: "Claude Code", kind: "permission", ask: "Run?", seconds: -5 }) + "\n"],
      ["invalid theme", JSON.stringify({ v: 1, id: "bad-theme", app: "Claude Code", kind: "permission", ask: "Run?", theme: "neon" }) + "\n"],
    ];

    for (const [name, payload] of cases) {
      const r = await runCard(payload);
      assert.equal(r.code, 0, `${name}: expected exit 0`);
      assert.equal(r.lines.length, 1, `${name}: expected exactly one JSON line`);
      assert.equal(r.json?.decision, "dismiss", `${name}: expected dismiss`);
      assert.deepEqual(r.json?.choices, [], `${name}: expected empty choices`);
    }
  });

  test("closes at once with dismiss when stdin ends", async () => {
    const payload = JSON.stringify({
      v: 1, id: "eof-1", app: "Claude Code", kind: "permission", ask: "Run tests?", accept: true, seconds: 30,
    }) + "\n";
    const t0 = Date.now();
    const r = await runCard(payload, { closeStdin: true, waitBeforeCloseMs: 120 });
    const elapsed = Date.now() - t0;
    assert.equal(r.code, 0);
    assert.equal(r.lines.length, 1);
    assert.deepEqual(r.json, { id: "eof-1", decision: "dismiss", text: null, choices: [] });
    assert.ok(elapsed < 2000, `expected quick exit after stdin EOF, took ${elapsed}ms`);
  });

  test("closes with timeout after seconds elapse while stdin stays open", async () => {
    const payload = JSON.stringify({
      v: 1, id: "timeout-1", app: "Codex", kind: "plan", ask: "Proceed?", accept: true, seconds: 0.25,
    }) + "\n";
    const t0 = Date.now();
    const r = await runCard(payload, { closeStdin: false });
    const elapsed = Date.now() - t0;
    assert.equal(r.code, 0);
    assert.equal(r.lines.length, 1);
    assert.deepEqual(r.json, { id: "timeout-1", decision: "timeout", text: null, choices: [] });
    assert.ok(elapsed >= 200 && elapsed < 3000, `expected ~250ms timeout, took ${elapsed}ms`);
  });

  test("allows only one active card per id", async () => {
    const payload = JSON.stringify({
      v: 1, id: "dup-shared-id", app: "Claude Code", kind: "permission", ask: "Run build?", seconds: 10,
    }) + "\n";

    const first = spawn(bin, ["card", "--headless"], { stdio: ["pipe", "pipe", "pipe"] });
    let firstOut = "";
    first.stdout.on("data", (d) => (firstOut += d.toString()));
    first.stdin.write(payload);

    // Give the first process time to acquire its per-id lock.
    await new Promise((r) => setTimeout(r, 250));

    const second = await runCard(payload, { closeStdin: false });
    assert.equal(second.code, 0);
    assert.equal(second.lines.length, 1);
    assert.deepEqual(second.json, { id: "dup-shared-id", decision: "dismiss", text: null, choices: [] });

    // Close the first card cleanly by ending stdin and verify it also emits exactly one answer.
    const firstDone = new Promise((resolve) => first.on("close", resolve));
    first.stdin.end();
    await firstDone;
    const firstLines = firstOut.trim().split("\n").filter(Boolean);
    assert.equal(firstLines.length, 1);
    assert.equal(JSON.parse(firstLines[0]).decision, "dismiss");
  });

  test("hidden test flag can never emit accept", async () => {
    const payload = JSON.stringify({
      v: 1, id: "no-fake-accept", app: "Claude Code", kind: "permission", ask: "Run rm -rf?", accept: true, seconds: 0.2,
    }) + "\n";
    const r = await runCard(payload, { args: ["--headless", "--accept", "--decision", "accept"], closeStdin: false });
    assert.equal(r.code, 0);
    assert.equal(r.lines.length, 1);
    assert.notEqual(r.json?.decision, "accept");
    assert.equal(r.json?.decision, "timeout");
  });

  test("accept defaults to false when missing and turns off when detail cannot be shown whole", async () => {
    const inspect = async (obj) => {
      const r = await runCard(JSON.stringify(obj) + "\n", {
        args: ["--headless", "--inspect-ui"],
        closeStdin: true,
        waitBeforeCloseMs: 60,
      });
      assert.equal(r.code, 0);
      assert.equal(r.json?.decision, "dismiss");
      return JSON.parse(r.stderr.trim().split("\n").pop());
    };

    const omitted = await inspect({ v: 1, id: "acc-omit", app: "Claude Code", kind: "permission", ask: "Run?" });
    assert.equal(omitted.acceptShown, false);
    assert.equal(omitted.acceptOffLine, true);
    assert.deepEqual(omitted.buttons, ["Decline", "Change"]);

    const explicitFalse = await inspect({ v: 1, id: "acc-false", app: "Codex", kind: "plan", ask: "Apply?", accept: false });
    assert.equal(explicitFalse.acceptShown, false);
    assert.equal(explicitFalse.acceptOffLine, true);
    assert.deepEqual(explicitFalse.buttons, ["Change"]);

    const explicitTrue = await inspect({ v: 1, id: "acc-true", app: "Claude Code", kind: "permission", ask: "Run?", detail: "npm test", accept: true });
    assert.equal(explicitTrue.acceptShown, true);
    assert.equal(explicitTrue.detailWhole, true);
    assert.equal(explicitTrue.acceptOffLine, false);
    assert.deepEqual(explicitTrue.buttons, ["Accept", "Decline", "Change"]);

    const hugeDetail = "echo " + "x".repeat(20_000);
    const oversized = await inspect({ v: 1, id: "acc-huge", app: "Claude Code", kind: "permission", ask: "Run?", detail: hugeDetail, accept: true });
    assert.equal(oversized.detailWhole, false);
    assert.equal(oversized.acceptShown, false);
    assert.equal(oversized.acceptOffLine, true);
    assert.deepEqual(oversized.buttons, ["Decline", "Change"]);
  });

  test("tray exits cleanly when tray.enabled becomes false and allows only one instance per folder", async () => {
    const dataDir = join(workDir, "tray-data");
    mkdirSync(join(dataDir, "requests"), { recursive: true });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ tray: { enabled: true, count: 10 } }));
    writeFileSync(join(dataDir, "state.json"), JSON.stringify({ history: [] }));

    const first = spawn(bin, ["tray", "--data", dataDir, "--node", process.execPath, "--cli", "/usr/bin/true", "--headless"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 250));

    // A second tray for the same data folder exits at once because of tray.lock.
    const dupCode = await new Promise((resolve) => {
      const dup = spawn(bin, ["tray", "--data", dataDir, "--node", process.execPath, "--cli", "/usr/bin/true", "--headless"], { stdio: "ignore" });
      dup.on("close", resolve);
    });
    assert.equal(dupCode, 0);

    // Flipping tray.enabled to false causes the running tray to leave.
    const exited = new Promise((resolve) => first.on("close", resolve));
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ tray: { enabled: false, count: 10 } }));
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 3000))]);
    if (code === "timeout") first.kill("SIGTERM");
    assert.equal(code, 0, "tray should exit when tray.enabled becomes false");
  });
});
