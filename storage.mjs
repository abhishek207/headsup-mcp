// Atomic writes and short locks for the settings and alert history.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pause = new Int32Array(new SharedArrayBuffer(4));
export const jsonText = (value) => JSON.stringify(value, null, 2) + "\n";

export function atomicWrite(file, text) {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}
export const writeJson = (file, value) => atomicWrite(file, jsonText(value));

function release(path, owner) {
  try {
    if (owner) rmSync(join(path, owner), { recursive: true, force: false });
    rmdirSync(path);
    return true;
  } catch {}
  return false;
}

function reap(path) {
  try {
    if (Date.now() - statSync(path).mtimeMs <= 5000) return;
    const [owner] = readdirSync(path);
    const pid = Number(owner?.split("-")[0]);
    if (pid > 0) {
      try { process.kill(pid, 0); return; }
      catch (e) { if (e.code !== "ESRCH") return; }
    }
    return release(path, owner);
  } catch {}
}

export function takeFileLock(path, waitMs = 1500) {
  const owner = `${process.pid}-${randomUUID()}`, candidate = `${path}.${owner}`;
  mkdirSync(join(candidate, owner), { recursive: true, mode: 0o700 });
  const until = Date.now() + waitMs;
  try {
    for (;;) {
      try { renameSync(candidate, path); break; }
      catch (e) { if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(e.code)) throw e; }
      if (reap(path)) continue;
      if (Date.now() >= until) throw new Error("File is busy. Try again.");
      Atomics.wait(pause, 0, 0, 5);
    }
    return () => release(path, owner);
  } finally { release(candidate, owner); }
}

export function withFileLock(path, fn, waitMs) {
  const unlock = takeFileLock(path, waitMs);
  try { return fn(); } finally { unlock(); }
}
