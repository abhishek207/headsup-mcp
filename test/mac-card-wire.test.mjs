import { DATA } from "./helpers.mjs";
import { equal, deepEqual, match } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

const bin = process.env.HEADS_UP_TEST_NATIVE_TRAY;
test("real Swift card through the approval hook only approves Accept", { skip: process.platform !== "darwin" || !bin }, () => {
  const local = (file) => fileURLToPath(new URL(file, import.meta.url));
  const log = join(DATA, "native-card.log");
  writeFileSync(join(DATA, "popup-test"), "");
  writeFileSync(join(DATA, "mock-keychain"), "approved-v1");
  const config = (approval) => writeFileSync(join(DATA, "config.json"), JSON.stringify({
    popup: { enabled: true, seconds: 10 }, answer: { popup: approval }, calls: { mic: false, camera: false, focus: false },
  }));
  function run(action, command = "printf sample") {
    rmSync(log, { force: true });
    const input = {
      hook_event_name: "PermissionRequest", session_id: "native-card", tool_name: "Bash",
      tool_input: { command, description: "Print an example" }, cwd: DATA,
    };
    const result = spawnSync(process.execPath, ["--require", local("./fixtures/popup-preload.cjs"), local("../popup-hook.cjs"), "claude-code"], {
      input: JSON.stringify(input), encoding: "utf8", timeout: 14_000,
      env: { ...process.env, HEADS_UP_TEST_TRAY: bin, HEADS_UP_TEST_NATIVE_ACTION: action,
        HEADS_UP_NO_KEYCHAIN: "0", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ATTENDED: "1",
        SSH_CONNECTION: "", SSH_CLIENT: "", SSH_TTY: "" },
    });
    equal(result.status, 0, result.stderr || result.error?.message);
    match(readFileSync(log, "utf8"), /"readyMs":/);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.decision : null;
  }
  config(true);
  deepEqual(run("accept"), { behavior: "allow" });
  deepEqual(run("decline"), { behavior: "deny", message: "The user declined this." });
  deepEqual(run("change"), { behavior: "deny", message: "The user answered: Use the sample file." });
  equal(run("close"), null);
  equal(run("kill"), null);
  // The end of this one was never on screen.
  equal(run("accept", "printf sample\n".repeat(60)), null);
  config(false);
  equal(run("accept"), null);
});

test("the real Swift card closes when its hook is killed", { skip: process.platform !== "darwin" || !bin }, async () => {
  const local = (file) => fileURLToPath(new URL(file, import.meta.url));
  const log = join(DATA, "native-card.log"), pid = join(DATA, "native-card.pid");
  writeFileSync(join(DATA, "popup-test"), "");
  writeFileSync(join(DATA, "config.json"), JSON.stringify({ popup: { enabled: true, seconds: 30 }, calls: { mic: false, camera: false, focus: false } }));
  for (const file of [log, pid]) rmSync(file, { force: true });
  const hook = spawn(process.execPath, ["--require", local("./fixtures/popup-preload.cjs"), local("../popup-hook.cjs"), "claude-code"], {
    env: { ...process.env, HEADS_UP_TEST_TRAY: bin, HEADS_UP_TEST_NATIVE_ACTION: "wait", CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SESSION_ATTENDED: "1", SSH_CONNECTION: "", SSH_CLIENT: "", SSH_TTY: "" },
    stdio: ["pipe", "ignore", "ignore"],
  });
  hook.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", session_id: "native-kill", tool_name: "Bash", tool_input: { command: "printf sample" } }));
  const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
  const alive = () => { try { return process.kill(Number(read(pid)), 0); } catch { return false; } };
  for (let i = 0; i < 300 && !read(log).includes('"readyMs":'); i++) await sleep(30);
  equal(alive(), true);
  hook.kill("SIGKILL");
  for (let i = 0; i < 60 && alive(); i++) await sleep(30);
  equal(alive(), false);
});
