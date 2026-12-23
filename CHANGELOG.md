# Changelog

Versions published to npm as `headsup-mcp`. Dates are the npm publish dates (UTC).

## Unreleased

- On Mac, use a popup to answer a waiting Claude Code or Codex session. Installing Heads-up leaves popups and the menu bar icon off.
- Heads-up can repeat an unanswered alert once. Existing reminder settings carry over.
- After upgrading, Codex asks you to trust the changed Heads-up hooks again.
- Stop clears speaking and waiting alerts across your Heads-up sessions, including sessions with separate settings. Press it twice within 10 seconds or use `headsup stop --quiet` to stay quiet for 10 minutes by default.
- Stop also ends a 1.8 alert that uses the same settings folder. Saving settings from 1.8 resets settings that version doesn't know.
- Use `headsup config` to inspect, edit and check settings. Broken files fall back to the last good settings. The settings page preserves changes made through the command and saves your theme.
- Heads-up tracks sessions waiting for a permission decision or an answer until the session moves on.
- Use Report a problem on the settings page to preview a diagnostic report before sharing it on GitHub.
- On Windows, close local voice downloads before clearing their temporary files.

- Settings recover safely from unreadable files, and pending requests follow new transcript entries.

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
