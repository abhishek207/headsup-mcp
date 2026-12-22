#!/usr/bin/env node
const { createInterface } = require("node:readline");
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const data = process.env.HEADS_UP_HOME;
const log = (row) => appendFileSync(join(data, "fake-cards"), JSON.stringify(row) + "\n");
process.stdin.on("end", () => { log({ eof: true }); process.exit(0); });
createInterface({ input: process.stdin }).once("line", (line) => {
  const card = JSON.parse(line);
  log(card);
  const a = JSON.parse(process.env.HEADS_UP_TEST_REPLY ?? "{}");
  if (a.mode === "hang") return;
  setTimeout(() => {
    const reply = JSON.stringify({ id: card.id, ...a }) + "\n";
    const output = a.mode === "double" ? reply + reply : a.mode === "bad" ? "broken\n" : a.mode === "blank" ? "" : reply;
    if (a.mode === "after-line") return process.stdout.write(output);
    process.stdout.write(output, () => process.exit(a.mode === "crash" ? 1 : 0));
  }, a.delay ?? 0);
});
