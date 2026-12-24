# Changelog

Versions published to npm as `headsup-mcp`. Dates are the npm publish dates (UTC).

## 1.11.0 (unreleased)

- Every part of an alert is now yours to change: for everything, for one alert, for one project, or for one alert in one project. That covers on or off, the words, the voice, the volume, the chime, how many times it is said, the greeting and quiet times. The most specific choice wins, one setting at a time, and what you don't change follows the rest.
- New settings page. "You will hear" shows the exact line an alert will say, where each part comes from, and whether it would play now. Changed lists everything you set, with a reset on each line. Search finds any setting, and one click silences a project.
- Four new chimes next to your computer's own: `soft`, `bell`, `wood` and `drop` (`chime_sound`). You can switch the chime off for everything and keep one for approvals only.
- Your own greeting instead of "Hello", or none at all (`greeting.text`).
- Say every alert once, twice or three times (`repeat`).
- Quiet times by day of the week, up to 10 (`quiet_times`). They add to the quiet hours you already have.
- The page shows what a new line needs in characters before a paid voice records it, and what is left today.
- With nothing changed, alerts sound the same as in 1.10.

Your agent can change these when you ask, or use the command:

- `headsup config set alerts.approval.chime bell`
- `headsup config set projects.my-app.voice british-female`
- `headsup config set projects.my-app.alerts.review.repeat 2`
- `headsup config set projects.my-app.enabled false` silences one project
- `headsup config reset projects.my-app.voice` goes back to what it followed before

Good to know:

- If you go back to 1.10, its settings page and `headsup config check` call the new names unknown. It keeps them in the file, and they work again when you update.
- With an empty greeting, a long line in the free local voice starts later, because the greeting is what plays while the rest is made.
- A new greeting or new words have to be recorded. That uses your credits with a paid voice, and needs the free local voice or a key.
- Turning on Accept in the popup still works only from the settings page, with your Mac's own confirmation.
- Not tried on a real Windows PC yet. The automatic tests run on Windows.

## 1.10.0 (2026-12-23)

- New on Mac: answer a waiting Claude Code or Codex session from a popup card. Accept, decline, pick an option or type a change, and the answer goes back to that session. Accept stays off until you turn it on yourself on the settings page, and it applies to one request at a time.
- New on Mac: a menu bar icon with the last alerts, who is waiting for you, and Stop. You choose how many alerts it shows (`tray.count`).
- Both are off until you turn them on under Popup and menu bar on the settings page. Run `headsup install` after you update, because it builds the Mac program they need.
- Stop has a keyboard shortcut you can change: Command+Option+. on Mac and Ctrl+Alt+. on Windows (`stop.shortcut`).
- An unanswered question can be repeated once, after five minutes. On for new installs. Existing settings keep what you had.
- Running the installer again now moves an installed Codex plugin to the new version. Codex then asks you to trust the Heads-up hooks again.
- From this version on, an app still open on an older Heads-up doesn't point the `headsup` command back at it.

Good to know:

- In Codex, the prompt in the terminal appears only after the card closes or its time runs out. `popup.seconds` sets how long that is.
- The repeat covers questions, not permission requests.
- Linux has no built-in Stop shortcut. Bind `headsup stop` to a key in your desktop's settings.
- Antigravity (agy) has no popup, because it has no hook for permission requests. Voice alerts work there as before.

## 1.9.0 (2026-12-23)

- Stop ends the alert that is playing and every alert waiting behind it, across all your sessions. Press it twice within 10 seconds, or use `headsup stop --quiet`, to stay quiet for 10 minutes. `stop.quiet_minutes` changes that time.
- One settings file with one name per setting. Use `headsup config` to list, read, change and check settings, or ask your agent to do it. A broken file falls back to the last good settings, and the settings page keeps changes made elsewhere.
- Report a problem on the settings page shows the exact text of a report before anything opens on GitHub.
- Heads-up records which sessions wait for a permission decision or an answer, until the session moves on.
- The recent list no longer loses alerts when several agents speak at the same moment.
- Fixed: on Windows, replacing the free local voice could fail while its files were still open.
- If an older Heads-up is still running, restart that app after you update: Stop from 1.9 ends a 1.8 alert in the same settings folder, but a 1.8 session that saves settings resets the ones it doesn't know.

## 1.8.0 (2026-12-23)

- Alerts say where they come from (thread, channel, project or folder), what you need to do, and why. Pick Short, Brief or Detailed on the settings page (`say.detail`), and whether the place is spoken (`say.place`).
- Permission prompts and long turns say what is being asked, in the free local voice with live lines on.
- Long lines in the local voice start sooner: the first words play while the rest is recorded (3.4 s instead of 5.2 s to the first words on a test Mac).
- Softer sound in earphones: less bass and less sharpness, with four strengths (`sound.headphones`). The chime is softer there too.
- The volume cap on speakers is now a firm limit. A louder setting is turned down while the alert plays, then put back. If you change the volume while an alert plays, your choice stays, and turning an alert up never leaves the computer quieter than before.
- Fixed: a finished turn stayed silent when another session had spoken since it started.
- Fixed: on Windows an alert could be lost when another program was reading the alert log at that moment.
- Fixed: a `wording` entry named like a built-in object property stopped the settings file from loading.
- Fixed: the free local voice can be downloaded from Git Bash on Windows.
- `headsup say` names the current thread and project.

## 1.7.1 (2026-12-22)

- Long alerts in the local voice no longer pause between sentences. The sentences play through one player, and playback starts once enough is recorded to play straight through (about 4.5 s to the first words on an idle Mac). Linux and Windows still play the sentences as files.
- Settings: "Instructions for agents" card. Agents get your instructions at the start of every session.
- README and settings page: the volume text now says what the volume cap does. An alert turns the volume up to at most 90% on speakers and 50% on headphones. Headphones set louder are turned down for the alert, and speakers you've set louder are left as they are.
- On Linux and Windows the tool description says "PC" instead of "Mac".

## 1.7.0 (2026-11-02)

- Linux and Windows. All system-specific code sits behind one interface, so the guardrails, play lock, volume caps and fallbacks work the same everywhere.
- Linux: PipeWire or PulseAudio playback, volume and output device, call detection, Do Not Disturb on common desktops, keys in the Secret Service.
- Windows: a small helper built at install time for volume, playback, mic and camera, Do not disturb and Credential Manager. Not yet tested on a real PC.
- Alerts are skipped with a reason where no sound can reach anyone (SSH, containers).
- The installer runs when started through a symlinked path.

## 1.6.0 (2026-11-02)

- Optional free local voice: Kokoro run on your computer, in a full and a smaller model, with a speed setting. No key and no cost.
- With the local voice, Claude can say the whole script, and a long line starts after its first sentence.
- Alerts open with the chat's title, so you know which one needs you.
- Stop an alert mid-sentence (`headsup stop` or the Stop button). Alerts also stop when the mic or camera comes on.
- Names the project the work happened in, not the folder the session started in.
- Each alert runs in its own process, so it finishes even when the session ends.

## 1.5.5 (2026-10-30)

Includes 1.5.2 to 1.5.4, which were not published.

- `headsup serve`, and the entry in the official MCP registry.
- "Quiet while you type" is off by default.
- Codex hooks run again, and Codex never names the plugin folder as the project.
- Alerts name the thread or task and say exactly what's needed.
- Security fixes.

## 1.5.1 (2026-10-25)

- Uninstall also forgets the recorded plugin path.

## 1.5.0 (2026-10-25)

- First public release: spoken alerts when Claude Code or Codex finishes a task or needs you, as a plugin for both.
- Built-in voices, plus Claude's own words, edited wording and library voices with your own ElevenLabs or Sarvam key.
- Local settings page with a voice library, a wording editor and usage.
- One-command installer. GPL-3.0 licence.
