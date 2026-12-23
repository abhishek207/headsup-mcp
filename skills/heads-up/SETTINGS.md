# Heads-up settings

Change settings when the user asks. Use the plugin's `HEADS_UP_HOME` on the computer that runs the alerts.

Start with `headsup config list`, `headsup config get <name>`, `headsup config set <name> <value>`, or `headsup config reset <name>`. If `headsup` is missing from PATH, use `node cli.mjs config list` or the matching subcommand from the plugin folder. Use `headsup on`, `off`, `mute [minutes]` (60 by default), or `unmute` for quick changes. A timed mute needs a future ISO 8601 date and time with a zone, such as `2030-01-15T18:00:00+05:30`.

## Popup, menu bar and Stop

On Mac, set `popup.enabled` to turn on cards and `popup.seconds` to change the wait. In Codex, the terminal prompt appears after an unanswered card closes or runs out of time. Only the user can confirm `answer.popup` in settings. Use `headsup tray on|off|status` for the menu bar, and `tray.count` and `tray.start_at_login` for its settings. [See the Mac cards and menu bar](../../README.md#popup-menu-bar-and-stop).

Use `headsup stop` to stop the alert and clear the queue. A second Stop within 10 seconds stays quiet for `stop.quiet_minutes` (10 by default, 0 to turn this off). Use `headsup stop --quiet 60` for an hour or `headsup unmute` to resume.

Set `stop.shortcut` to `auto` (Command+Option+. on Mac, Ctrl+Alt+. on Windows), `off`, or a combination such as `ctrl+alt+s`. Use a letter, digit, or period with Ctrl, Alt, or Cmd (Mac only). You can add Shift. On Linux, bind `headsup stop` in your desktop settings.

Hand edit only as a fallback. Update both names in each affected pair, then run `headsup config check`. The new name wins when both exist, and 1.8 reads the old copy.

- `alerts.<alert>.enabled` ↔ `statuses.<alert>`
- `alerts.<alert>.words` ↔ `wording.<alert>` (leave the old entry out for the original words)
- `say_project_names` ↔ `project_names.enabled`. Keep `projects.<name>.say_name` in sync with `project_names.muted` (false means listed), and `projects.<name>.spoken_name` with `project_names.aliases.<name>`.

Built-in voices are `american-male`, `american-female`, `australian-male`, `british-male`, `british-female`, `indian-male`, and `indian-female`. Volume is per output device and applies to all alerts and projects. Live speech and project greetings need a local voice or provider key. Keep keys out of the config file.
