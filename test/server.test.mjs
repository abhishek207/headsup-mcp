import { DATA } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const SERVER = fileURLToPath(new URL("../server.mjs", import.meta.url));
const CLI = fileURLToPath(new URL("../cli.mjs", import.meta.url));
const json = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));

// Send JSON-RPC lines to a fresh server and return its replies by id.
const rpc = (...messages) => rpcVia([SERVER], ...messages);
function rpcVia(argv, ...messages) {
  const r = spawnSync(process.execPath, argv, {
    input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n",
    encoding: "utf8",
    env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1" },
  });
  return Object.fromEntries(r.stdout.trim().split("\n").map((l) => JSON.parse(l)).map((m) => [m.id, m]));
}

test("MCP server: initialize, list, call", () => {
  const out = rpc(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "notify_user", arguments: { status: "completed" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "notify_user", arguments: { status: "dancing" } } },
    { jsonrpc: "2.0", id: 5, method: "nope" },
    { jsonrpc: "2.0", id: 6, method: "ping" },
  );
  assert.equal(out[1].result.serverInfo.name, "heads-up");
  const [tool] = out[2].result.tools;
  assert.equal(tool.name, "notify_user");
  assert.equal(tool.inputSchema.properties.status.enum.length, 20);
  assert.deepEqual(tool.inputSchema.required, ["status", "where", "need"]);
  assert.match(tool.description, /chose brief alerts\. Leave more out\./);
  assert.match(tool.inputSchema.properties.message.description, /no code, paths, links or secrets/i);
  assert.match(out[3].result.content[0].text, /^Not played: disabled by HEADS_UP_DISABLED=1\. .*don't retry/);
  assert.equal(out[4].result.isError, true);
  assert.equal(out[5].error.code, -32601);
  assert.deepEqual(out[6].result, {});
});

test("MCP initialize identifies the client in detached alert history", () => {
  for (const [name, entrypoint, app] of [
    ["claude-code", "cli", "claude-code"], ["codex-mcp-client", "cli", "codex"],
    ["Antigravity", "cli", "antigravity"], ["claude-code", "t3-code", "t3"],
    ["a different client", "cli", "other"],
  ]) {
    const input = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name } } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "notify_user", arguments: { status: "completed" } } },
    ].map((row) => JSON.stringify(row)).join("\n");
    const result = spawnSync(process.execPath, [SERVER], {
      input, encoding: "utf8", env: { ...process.env, HEADS_UP_DISABLED: "1", CLAUDE_CODE_ENTRYPOINT: entrypoint },
    });
    assert.equal(result.status, 0, result.stderr);
    const [row] = JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history;
    assert.equal(row.app, app);
    assert.equal(row.voice, "american-male");
  }
});

test("MCP server: structured and legacy requests both respect the configured level", () => {
  writeFileSync(join(DATA, "config.json"), JSON.stringify({ say: { detail: "short" } }));
  const call = (args) => {
    rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notify_user", arguments: { status: "review", ...args } } });
    return JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history[0];
  };
  const h = call({ where: "the refunds thread", need: "I need your review.", why: "Checkout is waiting.", more: "Both flows passed.", detail: "detailed" });
  assert.equal(h.message, "This is the refunds thread. I need your review.");
  assert.equal(h.detail, "short");
  assert.equal(call({ message: "I need your review." }).message, "I need your review.");
  writeFileSync(join(DATA, "config.json"), JSON.stringify({ say: { detail: "detailed" } }));
  const out = rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.match(out[1].result.tools[0].description, /chose detailed alerts\. Include more/);
  writeFileSync(join(DATA, "config.json"), "{}");
});

test("MCP server: `headsup serve` (what the MCP registry's npx entry runs) is the same server, with nothing else on stdout", () => {
  const out = rpcVia(
    [CLI, "serve"],
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "notify_user", arguments: { status: "completed" } } },
  );
  assert.deepEqual(Object.keys(out), ["1", "2", "3"]);
  assert.equal(out[1].result.serverInfo.name, "heads-up");
  assert.equal(out[2].result.tools[0].name, "notify_user");
  assert.match(out[3].result.content[0].text, /^Not played: disabled by HEADS_UP_DISABLED=1/);
});

test("MCP server: bare `headsup` answers initialize and tools/list over pipes", () => {
  const out = rpcVia(
    [CLI],
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  );
  assert.deepEqual(Object.keys(out), ["1", "2"]);
  assert.equal(out[1].jsonrpc, "2.0");
  assert.equal(out[1].result.serverInfo.name, "heads-up");
  assert.ok(out[2].result.tools.some((tool) => tool.name === "notify_user"));
});

test("Release: one version everywhere, and the registry entry matches the npm package", () => {
  const pkg = json("package.json");
  const reg = json("server.json");
  const init = rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })[1].result;
  const versions = [json(".claude-plugin/plugin.json").version, json(".codex-plugin/plugin.json").version, json("plugin.json").version, init.serverInfo.version, reg.version, reg.packages[0].version];
  assert.deepEqual(versions, versions.map(() => pkg.version));
  assert.equal(reg.name, pkg.mcpName); // the registry checks this field in the published package
  assert.equal(reg.packages[0].identifier, pkg.name);
  assert.deepEqual(reg.packages[0].packageArguments, [{ type: "positional", value: "serve" }]);
  assert.ok(reg.description.length <= 100);
});

test("Plugin manifests: portable installs keep the Codex hooks and the same Antigravity server", () => {
  const codex = json(".codex-plugin/plugin.json");
  const openai = json("plugin.json").extensions["com.openai"];
  assert.equal(openai.hooks, codex.hooks);
  assert.deepEqual(openai.interface, codex.interface);
  const { type, ...server } = json("mcp.json").mcpServers["heads-up"];
  assert.equal(type, "stdio");
  assert.deepEqual(server, json("mcp_config.json").mcpServers["heads-up"]);
  for (const manifest of [json(".claude-plugin/plugin.json"), codex, json("plugin.json")]) {
    const skills = manifest.skills ?? "./skills/";
    const skill = new URL(`../${skills}/heads-up/`, import.meta.url);
    assert.match(readFileSync(new URL("SKILL.md", skill), "utf8"), /\[SETTINGS.md\]\(SETTINGS.md\)/);
    assert.match(readFileSync(new URL("SETTINGS.md", skill), "utf8"), /headsup config/);
  }
});

test("MCP server: bad JSON gets a parse error, not a crash", () => {
  const r = spawnSync(process.execPath, [SERVER], { input: "{oops\n", encoding: "utf8", env: { ...process.env, HEADS_UP_HOME: DATA } });
  assert.equal(JSON.parse(r.stdout).error.code, -32700);
});

test("MCP server: started in its own folder (Codex), it names the session's project from PWD", () => {
  const project = join(DATA, "brand-bakery");
  mkdirSync(project, { recursive: true });
  spawnSync(process.execPath, [SERVER], {
    cwd: dirname(SERVER),
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notify_user", arguments: { status: "review" } } }) + "\n",
    encoding: "utf8",
    env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", PWD: project },
  });
  const [last] = JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history;
  assert.equal(last.project, "brand-bakery");
});

test("MCP server: started in its own folder with no other clue, it names no project", () => {
  writeFileSync(join(DATA, "state.json"), JSON.stringify({ history: [] }));
  spawnSync(process.execPath, [SERVER], {
    cwd: dirname(SERVER),
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notify_user", arguments: { status: "review" } } }) + "\n",
    encoding: "utf8",
    env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", PWD: dirname(SERVER) + "/." },
  });
  const [last] = JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history;
  assert.equal(last.project ?? null, null);
});

test("MCP server: the folder argument names the project the work happened in", () => {
  const started = join(DATA, "kosh"), worked = join(DATA, "brand-bakery-hub");
  for (const d of [started, worked]) mkdirSync(d, { recursive: true });
  const call = (args) => {
    spawnSync(process.execPath, [SERVER], {
      cwd: started,
      input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notify_user", arguments: { status: "review", ...args } } }) + "\n",
      encoding: "utf8",
      env: { ...process.env, HEADS_UP_HOME: DATA, HEADS_UP_DISABLED: "1", PWD: started },
    });
    return JSON.parse(readFileSync(join(DATA, "state.json"), "utf8")).history[0].project ?? null;
  };
  assert.equal(call({}), "kosh");
  assert.equal(call({ folder: worked }), "brand-bakery-hub");
  for (const bad of ["brand-bakery-hub", join(DATA, "missing"), dirname(SERVER), 42]) assert.equal(call({ folder: bad }), "kosh", `ignored: ${bad}`);
});

const missingPackageFiles = () => json("package.json").files.filter((f) => !existsSync(new URL(`../${f}`, import.meta.url)));
test("package: listed files exist apart from the helper under development", () => {
  assert.deepEqual(missingPackageFiles().filter((f) => f !== "tools/headsup-tray.swift"), []);
});
test("package: every listed file exists", { todo: missingPackageFiles().includes("tools/headsup-tray.swift") ? "Waiting for the separate Swift helper" : false }, () => {
  assert.deepEqual(missingPackageFiles(), []);
});

test("package: every root module ships, and the dev tools don't", () => {
  const pkg = json("package.json");
  const root = new URL("..", import.meta.url);
  for (const f of readdirSync(root).filter((f) => f.endsWith(".mjs"))) assert.ok(pkg.files.includes(f), `${f} is missing from files`);
  assert.ok(!pkg.files.some((f) => f.includes("*")), "no globs: they also match tools/ and test/");
});

test("MCP server: the user's instructions for agents reach the server instructions and the tool description", () => {
  const file = join(DATA, "config.json");
  const plain = rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  const before = readFileSync(file, "utf8"); // the first run wrote the defaults
  assert.equal(plain[1].result.instructions, undefined);
  assert.doesNotMatch(plain[2].result.tools[0].description, /own instructions/);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(before), agent_instructions: "Start with what you need from me." }));
  try {
    const out = rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.match(out[1].result.instructions, /Start with what you need from me\.$/);
    assert.match(out[2].result.tools[0].description, /theirs win:\nStart with what you need from me\.$/);
  } finally {
    writeFileSync(file, before);
  }
});
