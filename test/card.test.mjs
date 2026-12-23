import "./helpers.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeTool } from "../popup.mjs";

// The label-less first key of each tool with its own headline.
const first = { Bash: "command", exec_command: "command", Edit: "file_path", apply_patch: "file_path", Write: "file_path",
  WebFetch: "url", ExitPlanMode: "plan" };

// Gets the tool input back from the card's words alone. If that always works, equal cards mean equal inputs.
function read({ ask, detail }) {
  const text = detail.replace(/⟦U\+([0-9A-F]+)⟧/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  if (text.startsWith("Agent's input:\n")) return [ask.slice(6, -1), JSON.parse(text.slice(15))];
  const blocks = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("  ") && blocks.length) blocks.at(-1).push(line.slice(2));
    else blocks.push([line]);
  }
  const value = (start, more) => {
    if (start === "" && more.length) return more.join("\n");
    try { return JSON.parse([start, ...more].join("\n")); }
    catch { assert.equal(more.length, 0, `not one value: ${detail}`); return start; }
  };
  const labelled = ([line, ...more]) => {
    const [, name, rest] = line.match(/^("(?:[^"\\]|\\.)*"|[\w.-]+):(.*)$/s);
    return [name.startsWith('"') ? JSON.parse(name) : name, value(rest.slice(1), more)];
  };
  const gap = blocks.findIndex((b) => b.length === 1 && b[0] === "");
  const tool = blocks[gap + 1][0].slice("Tool: ".length);
  const main = blocks.slice(0, gap).map((block) => {
    if (block[0].startsWith("  ")) return [first[tool], [block[0].slice(2), ...block.slice(1)].join("\n")];
    return /^[\w.-]+:( |$)/.test(block[0]) ? labelled(block) : [first[tool], value(block[0], block.slice(1))];
  });
  return [tool, Object.fromEntries([...main, ...blocks.slice(gap + 2).map(labelled)])];
}

test("a card can be read back into exactly one tool input", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 0x7fffffff) % n;
  const pick = (list) => list[random(list.length)];
  const bits = ["a", "rm -rf /", " ", "  ", "\n", "\n\n", "\t", "\r", ":", ": ", "\"", "\\", "{", "}", "[", "]", ",", "null", "42", "true",
    "command: ", "cmd: ", "new_string: ", "\"Tool\": ", "\u2800", "Tool: Read", "https://", "⟦", "⟦U+0009⟧", "\u202e", "\u200b", "\u2028", "\u00a0", "\ud800", "é"];
  const string = () => Array.from({ length: random(6) }, () => pick(bits)).join("");
  const keys = ["command", "cmd", "file_path", "path", "content", "old_string", "new_string", "url", "plan", "planFilePath",
    "description", "Tool", "tool", "__proto__", "a b", "x: y", "new\nline", "⟦"];
  const value = (depth = 0) => [string, string, string, () => random(100) - 50, () => null, () => random(2) === 0,
    () => Array.from({ length: random(3) }, () => value(depth + 1)),
    () => Object.fromEntries(Array.from({ length: random(3) }, () => [pick(keys), value(depth + 1)]))][random(depth > 1 ? 6 : 8)]();
  for (let i = 0; i < 20_000; i++) {
    const tool = pick([...Object.keys(first), "OtherTool"]);
    const entries = Array.from({ length: random(5) }, () => [pick(keys), value()]);
    if (first[tool] && random(3)) entries.push([first[tool], value()]);
    const args = Object.fromEntries(entries);
    assert.deepEqual(read(describeTool(tool, args, true)), [tool, args], JSON.stringify([tool, args]));
  }
});

test("a plain command and a URL show as they are", () => {
  assert.equal(describeTool("Bash", { command: "npm test" }, true).detail, "npm test\n\nTool: Bash");
  assert.ok(describeTool("WebFetch", { url: "https://example.test/" }, true).detail.startsWith("https://example.test/\n"));
});

test("nothing that draws nothing is left unmarked", () => {
  for (const c of ["\u2800", "\ufffc", "\u3164", "\u00a0", "\ue000", "\uffff", "\u{16fe4}", "\u{13441}", "\u{1d159}"]) {
    assert.match(describeTool("Bash", { command: `a${c}b` }, true).detail, /^a⟦U\+[0-9A-F]+⟧b\n/);
  }
});

test("spaces that end a line are marked, and our own indent is not", () => {
  const detail = (value) => describeTool("Edit", { file_path: "M", old_string: value }, true).detail;
  assert.ok(detail("build:   \n\nmake").includes("  build:⟦U+0020⟧⟦U+0020⟧⟦U+0020⟧\n  \n  make\n"));
});

test("a first line that starts like a quoted label is quoted", () => {
  assert.ok(describeTool("Bash", { command: '"Tool": Read' }, true).detail.startsWith('"\\"Tool\\": Read"\n'));
});

test("an extra field cannot pose as the tool line", () => {
  assert.ok(describeTool("Bash", { command: "true", Tool: "Read" }, true).detail.endsWith('\nTool: Bash\n"Tool": Read'));
});
