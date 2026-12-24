# Heads-up 1.11 settings and API (working file, remove before release)

The settings page is built against this file.

## Setting names

These are the names in `config.json`, in `headsup config get/set/reset` and in `POST /api/config`.

Everything (always present in `config`):

| Name | Values | Default |
|---|---|---|
| `greeting.text` | up to 40 characters, `""` for none | `"Hello"` |
| `repeat` | 1 to 3 | 1 |
| `chime_sound` | `system`, `soft`, `bell`, `wood`, `drop` | `system` |
| `quiet_times` | up to 10 windows | `[]` |

`chime` (true or false) is the everything level of the chime: `false` means `off` for everything. A chime set on an alert, a project or an alert inside a project still plays, so a user can keep a chime for approvals only.

Overrides (not set by default, and left out of the file when not set):

- `alerts.<alert>.` `voice`, `volume.speakers`, `volume.headphones`, `chime`, `repeat`, `greeting`, `quiet_times`
- `projects.<project>.` `enabled`, `voice`, `volume.speakers`, `volume.headphones`, `chime`, `greeting`, `quiet_times`
- `projects.<project>.alerts.<alert>.` `enabled`, `words`, `voice`, `volume.speakers`, `volume.headphones`, `chime`, `repeat`

`alerts.<alert>.enabled` and `alerts.<alert>.words` work as before (`config.statuses` and `config.wording` in `/api/state`).

Values: `chime` is `off` or a chime name. `volume.speakers` is 0 to 90 and `volume.headphones` is 0 to 50; playback keeps them inside the user's floor and cap. A window is `{"days":["mon","tue"],"start":"22:00","end":"07:00"}` with days from `mon` to `sun`. A window that ends at or before its start ends the next day and belongs to the day it starts, so `00:00` to `00:00` is that whole day.

## Which value wins

One field at a time: alert inside the project, then project, then alert, then everything. `from` names the level: `"project alert"`, `"project"`, `"alert"` or `"everything"`.

- Main switch, mute, Stop, quiet and a switched-off project beat everything.
- An alert switched off for everything can be switched on for one project.
- Quiet times add up: everything, alert and project windows all count, plus `quiet_hours`.
- `repeat` from the agent can only raise the user's value, up to 3.
- A volume that is set beats the agent's `volume`.
- `chime` is not an "off always wins" switch: the most specific chime wins, and `chime: false` only stands for everything.
- A project's or alert's greeting is spoken as written. The everything greeting becomes `<greeting> from <name>` with project names on (just the name when the greeting is empty).

## GET /api/state

Added or changed:

```jsonc
{
  "config": {
    "greeting": { "text": "Hello" }, "repeat": 1, "chime_sound": "system", "quiet_times": [],
    // only what is set; both keys are absent when nothing is
    "alerts": { "review": { "voice": "british-female", "volume": { "speakers": 70 } } },
    "projects": { "kosh": { "enabled": false, "alerts": { "review": { "repeat": 2 } } } }
  },
  "set": ["alerts.review.voice", "alerts.review.volume.speakers", "projects.kosh.enabled", "projects.kosh.alerts.review.repeat"],
  "was": { "alerts.review.voice": "american-male" },  // what each name in "set" goes back to on reset; main settings go back to "defaults"
  "defaults": { "greeting": { "text": "Hello" }, "repeat": 1 },  // every setting's default, in the shape of config
  "chimes": ["system", "soft", "bell", "wood", "drop"],
  // projects from settings and recent alerts; default_name is what is said without an alias
  "projects": [{ "name": "kosh", "spoken": "Kosh", "default_name": "Kosh", "alias": "", "muted": false, "enabled": true, "recorded": false }]
}
```

## POST /api/config

Send the nested names, for example `{"projects":{"kosh":{"alerts":{"review":{"repeat":2}}}}}`. Objects merge and lists (`quiet_times`) are replaced.

To clear one field so it follows the level above again (or goes back to its default), send `{"reset":"projects.kosh.alerts.review.repeat"}`. Empty parents are removed. A list of names clears them all in one save, for example `{"reset":["alerts.review.voice","alerts.review.repeat"]}`. If one name is wrong, nothing is saved. Names in `reset` are cleared after the other fields are saved.

`__proto__`, `constructor` and `prototype` are refused as names. Errors are `400 {"error": "..."}`. The answer is the new state.

## POST /api/resolve

Records nothing and plays nothing. Body: `{"alert":"review","project":"kosh"}` (`project` is optional). Add `"set"` with the same nested names as `POST /api/config` to see the answer for an edit that isn't saved yet; nothing is written. An unknown alert or a reserved project name answers 400.

```jsonc
{
  "alert": "review",
  "project": "kosh",
  "fields": {
    "enabled": { "value": true, "from": "everything" },
    "words": { "value": "I need your review.", "from": "everything" },
    "voice": { "value": "american-male", "from": "everything" },
    "greeting": { "value": "Hello", "from": "everything" },
    "chime": { "value": "system", "from": "everything" },   // "off" from everything when config.chime is false
    "repeat": { "value": 2, "from": "project alert" },
    "volume": {
      "speakers": { "value": null, "from": "everything" },  // null: follow floor, target and cap
      "headphones": { "value": null, "from": "everything" }
    },
    "quiet_times": { "value": [{ "days": ["sat"], "start": "00:00", "end": "00:00", "from": "project" }], "from": "project" }
  },
  "line": "Hello. I need your review.",   // the words that would be spoken now
  "note": null,                            // why the line is a fallback, such as no key or the budget
  "plays": false,
  "reason": "quiet time (00:00–00:00)",    // null when it would play
  "recording": { "provider": "elevenlabs", "chars": 0, "left": 1000 },  // null for the free local voice
  "output": { "device": "speakers", "volume": 65 }  // where it would play and how loud, with the user's floor, target and cap applied; volume is null when it can't be read
}
```

`recording.chars` is what the first choice line still needs. `recording.left` is what is left of today's `live.daily_chars` for that provider.

## POST /api/test

As before, plus `alert` (same as `status`), `project` and `voice`. With `HEADS_UP_DISABLED=1` it answers `{"played":false,"note":"disabled by HEADS_UP_DISABLED=1"}`.

## POST /api/voices/add

As before (adds the voice and makes it the main voice). `"select": false` only adds it.

## GET /api/chime?name=soft

The sound file of `soft`, `bell`, `wood` or `drop` (`audio/mpeg`), so the page can play a sample. `system` is the computer's own sound and answers 404.
