import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { loadHistory, saveConfig } from "../core.mjs";
import { withFileLock } from "../storage.mjs";

test("30 simultaneous alerts keep their history even when the file lock stays busy", { timeout: 90000 }, async (t) => {
  saveConfig({ enabled: false });
  const core = JSON.stringify(new URL("../core.mjs", import.meta.url).href);
  const program = `
    import { createInterface } from "node:readline";
    import { alert } from ${core};
    console.log("ready");
    for await (const source of createInterface({ input: process.stdin })) {
      await alert("review", { source }).done;
      console.log("done");
    }
  `;
  const workers = Array.from({ length: 30 }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["pipe", "pipe", "inherit"] });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    return { child, lines };
  });
  const readAll = () => Promise.all(workers.map(({ lines }) => lines.next().then((line) => line.value)));
  assert.deepEqual(await readAll(), Array(30).fill("ready"));
  const send = (batch) => workers.forEach(({ child }, i) => child.stdin.write(`${batch}-${i}\n`));
  send("free");
  assert.deepEqual(await readAll(), Array(30).fill("done"));
  const free = loadHistory().filter((row) => row.source.startsWith("free-")).length;
  withFileLock(join(DATA, "state.json.lock"), () => {
    send("held");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
  });
  assert.deepEqual(await readAll(), Array(30).fill("done"));
  await Promise.all(workers.map(({ child }) => {
    const exited = once(child, "exit");
    child.stdin.end();
    return exited;
  }));
  const held = loadHistory().filter((row) => row.source.startsWith("held-")).length;
  assert.deepEqual({ free, held }, { free: 30, held: 30 });
});
