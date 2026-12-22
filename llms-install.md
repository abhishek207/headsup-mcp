# Install Heads-up for a user

Run `node --version` and check for Node.js 20 or newer on the computer that should play the alerts.

## Claude Code and Codex

1. Run `npx headsup-mcp install --dry-run` and show the user what would change.
2. With Claude Code installed, the installer edits `~/.claude/settings.json` to allow the plugin's `notify_user` tool and remove old Heads-up hooks. It uses `$CLAUDE_CONFIG_DIR/settings.json` if set. Before editing an existing file it saves a backup next to it as `settings.json.heads-up-backup`.
3. Wait for the user to agree, then run `npx headsup-mcp install`. Restart open Claude Code sessions. In Codex, open `/hooks` and have the user trust the Heads-up hooks.

## Other MCP clients

Add this entry under `mcpServers` in Cursor or `servers` in VS Code. For other clients, use their stdio settings with the same command and arguments.

```json
{
  "heads-up": {
    "command": "npx",
    "args": ["-y", "headsup-mcp", "serve"]
  }
}
```

Restart the client and check that it lists the `notify_user` tool.

## Verify

1. Run `headsup status` to see whether alerts are active and check for detector warnings.
2. Ask before running `headsup test completed`. It plays a sound and bypasses the usual quiet checks.

If the `headsup` command is unavailable, use `npx headsup-mcp status` and, with approval, `npx headsup-mcp test completed`.

To read or change settings at the user's request, follow the [settings guide](skills/heads-up/SETTINGS.md).

## Remove

Run `headsup uninstall` (or `npx headsup-mcp uninstall`). The installer keeps settings and recordings. If you added a standalone MCP server entry, remove it from the client's config.
