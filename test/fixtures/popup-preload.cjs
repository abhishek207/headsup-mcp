// Test-only Mac adapters. The npm package never loads or ships this file.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const cp = require("node:child_process");
const data = process.env.HEADS_UP_HOME;
const root = fs.realpathSync(os.tmpdir());
if (!data || !fs.realpathSync(data).startsWith(path.join(root, "heads-up-test-"))
    || !fs.existsSync(path.join(data, "popup-test"))) throw Error("A temporary Heads-up test home is required.");
const bin = path.join(data, "bin", "headsup-tray");
if (!fs.existsSync(bin)) {
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.copyFileSync(process.env.HEADS_UP_TEST_TRAY, bin);
  fs.chmodSync(bin, 0o700);
}
Object.defineProperty(process, "platform", { value: "darwin" });
process.getuid ??= () => 501;
os.homedir = () => data;
const spawn = cp.spawn;
cp.spawn = (command, args, options) => command === bin
  ? spawn(process.execPath, [bin, ...args], options) : spawn(command, args, options);
const spawnSync = cp.spawnSync;
cp.spawnSync = (command, args, options) => {
  const key = path.join(data, "mock-keychain");
  const job = path.join(data, "mock-launchd");
  if (command === "/usr/sbin/ioreg") return { status: 0, stdout: '"kCGSSessionOnConsoleKey"=Yes ' +
    (fs.existsSync(path.join(data, "mock-locked")) ? '"CGSSessionScreenIsLocked"=Yes' : "") };
  if (command === "/bin/launchctl") {
    if (args[0] === "print") return fs.existsSync(job) ? { status: 0, stdout: "\tstate = running\n" } : { status: 1 };
    if (args[0] === "bootstrap") fs.writeFileSync(job, fs.readFileSync(args[2]));
    if (args[0] === "bootout") fs.rmSync(job, { force: true });
    return { status: 0 };
  }
  if (command !== "/usr/bin/security") return spawnSync(command, args, options);
  if (!args.some((arg) => arg.startsWith("heads-up-popup-")) && !options?.input?.includes("heads-up-popup-")) return { status: 1 };
  if (args[0] === "find-generic-password") {
    return fs.existsSync(key) ? { status: 0, stdout: fs.readFileSync(key, "utf8") } : { status: 1 };
  }
  if (args[0] === "-i") {
    fs.writeFileSync(key, "approved-v1");
    return { status: 0, stderr: "" };
  }
  if (args[0] === "delete-generic-password") fs.rmSync(key, { force: true });
  return { status: 0 };
};
require("node:module").syncBuiltinESMExports();
