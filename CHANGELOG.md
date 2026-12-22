# Changelog

Versions published to npm as `headsup-mcp`. Dates are the npm publish dates (UTC).

## Unreleased

- Spoken alerts use Short, Brief or Detailed to say where the work is, what the user needs to do, why and any useful background.
- The free local voice can describe permission prompts and summarize long turns when live speech is on.
- `headsup say` uses the session title and current project. Alert history records the chosen level and the line prepared for playback.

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
