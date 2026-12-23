if (process.platform !== "darwin") process.exit(0);
try {
  const { accessSync, constants, readFileSync } = await import("node:fs");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  const env = process.env;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY || env.CLAUDE_CODE_REMOTE === "true"
    || /^sdk/.test(env.CLAUDE_CODE_ENTRYPOINT ?? "") || env.CLAUDE_CODE_SESSION_ATTENDED === "0") process.exit(0);
  const data = env.HEADS_UP_HOME || join(homedir(), "Library", "Application Support", "heads-up");
  if (JSON.parse(readFileSync(join(data, "config.json"), "utf8"))?.popup?.enabled !== true) process.exit(0);
  accessSync(join(data, "bin", "headsup-tray"), constants.X_OK);
  const { answerRequest } = await import("./answers.mjs");
  const result = await answerRequest(JSON.parse(readFileSync(0, "utf8")), process.argv[2]);
  if (result) console.log(JSON.stringify(result));
} catch { /* The agent's prompt handles unanswered requests. */ }
