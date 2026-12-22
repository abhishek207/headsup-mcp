# Heads-up settings

Change settings only when the user asks in this conversation. Run commands on the computer that runs the alerts, with the plugin's `HEADS_UP_HOME` if it is set.

Use `headsup config` to find the file and see changes from defaults. Use `headsup config list` for current values and limits, `headsup config get <name>` to read one, `headsup config set <name> <value>` to change it, and `headsup config reset <name>` to restore its default. Add `--json` for structured output. If `headsup` is missing from PATH, run the same subcommand from the installed plugin folder, for example `node cli.mjs config list`.

Hand edit `config.json` only if the command is unavailable. Edit the new names and run `headsup config check` afterward.

- Alert switches and wording use `alerts.<alert>.enabled` and `alerts.<alert>.words`.
- Project names use `say_project_names`, `projects.<name>.say_name` and `projects.<name>.spoken_name`.
- `statuses`, `wording` and `project_names` are mirrors for old sessions. If both names exist, the new one wins. Use the command to keep both in sync.

Keep keys out of the file. The next alert reads the new settings. Agents see changed wording, alert detail and instructions in their next session.
