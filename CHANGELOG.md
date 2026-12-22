# Changelog

## Unreleased

- Spoken alerts use Short, Brief or Detailed to say where the work is, what the user needs to do, why and any useful background.
- The free local voice can describe permission prompts and summarize long turns when live speech is on.
- `headsup say` uses the session title and current project. Alert history records the chosen level and the line prepared for playback.

## 1.7.1

- Long alerts in the local voice no longer pause between sentences. The sentences play through one player, and playback starts once enough is recorded to play straight through (about 4.5 s to the first words on an idle Mac). Linux and Windows still play the sentences as files.
- Settings: "Instructions for agents" card. Agents get your instructions at the start of every session.
- README and settings page: the volume text now says what the volume cap does. An alert turns the volume up to at most 90% on speakers and 50% on headphones. Headphones set louder are turned down for the alert, and speakers you've set louder are left as they are.
- On Linux and Windows the tool description says "PC" instead of "Mac".
