// Atomic writes and short locks for the settings and alert history.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pause = new Int32Array(new SharedArrayBuffer(4));
export const jsonText = (value) => JSON.stringify(value, null, 2) + "\n";

export function atomicWrite(file, text, rename = renameSync) {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    for (let tries = 0; ; tries++) {
      try { return rename(temp, file); }
      catch (e) {
        if (!/^(EPERM|EACCES|EBUSY)$/.test(e.code) || tries >= 25) throw e;
        Atomics.wait(pause, 0, 0, 20);
      }
    }
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}
export const writeJson = (file, value, rename) => atomicWrite(file, jsonText(value), rename);

function release(path, owner) {
  try {
    if (owner) rmSync(join(path, owner), { recursive: true, force: false });
    rmdirSync(path);
  } catch {}
}

function reap(path) {
  try {
    const stat = statSync(path);
    const [owner] = stat.isDirectory() ? readdirSync(path) : [];
    if (!owner && Date.now() - stat.mtimeMs <= 5000) return;
    if (!stat.isDirectory()) return rmSync(path);
    const pid = Number(owner?.split("-")[0]);
    if (pid > 0) {
      try { process.kill(pid, 0); return; }
      catch (e) { if (e.code !== "ESRCH") return; }
    }
    release(path, owner);
  } catch {}
}

export function takeFileLock(path, waitMs = 1500) {
  const owner = `${process.pid}-${randomUUID()}`, candidate = `${path}.${owner}`;
  mkdirSync(join(candidate, owner), { recursive: true, mode: 0o700 });
  const until = Date.now() + waitMs;
  try {
    for (;;) {
      try { renameSync(candidate, path); break; }
      catch (e) { if (!["EEXIST", "ENOTEMPTY", "EPERM", "ENOTDIR", "EBUSY", "EACCES"].includes(e.code)) throw e; }
      reap(path);
      if (Date.now() >= until) throw Object.assign(new Error("File is busy. Try again."), { code: "EBUSY" });
      Atomics.wait(pause, 0, 0, 5);
    }
    return () => release(path, owner);
  } finally { release(candidate, owner); }
}

export function withFileLock(path, fn, waitMs) {
  const unlock = takeFileLock(path, waitMs);
  try { return fn(); } finally { unlock(); }
}
