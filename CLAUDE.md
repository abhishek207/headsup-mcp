# Heads-up: working notes for Claude

Claude Code / Codex plugin (local MCP server + skill + hooks for macOS, Linux and Windows) that speak short alerts ("Hello from Kosh. I need your review."). Zero npm dependencies, plain Node ESM, a small Swift helper on macOS and a small C# helper on Windows. User-facing docs: `README.md`.

## Map

| File | Role |
|---|---|
| `.claude-plugin/` | `plugin.json` (Claude Code manifest, MCP server inline) and `marketplace.json` (this repo is its own marketplace, plugin source `./`). |
| `.codex-plugin/` | Codex manifest + `mcp.json`. Kept out of the repo root so Claude Code doesn't load it as a project `.mcp.json`. |
| `plugin.json`, `mcp.json`, `mcp_config.json` | Portable Agent Plugins manifest and MCP config for the skill and server. The `com.openai` extension points Codex at its hooks and mirrors its interface metadata. Antigravity uses `mcp_config.json` when the portable format is off. The root must not contain `.mcp.json`, which Claude Code treats as a project MCP config. |
| `skills/heads-up/SKILL.md` | Teaches the agent when/how to call `notify_user`. Replaces the old CLAUDE.md section. Provider-neutral wording. |
| `hooks/hooks.json`, `hooks/codex.json` | Plugin hooks → `hook.mjs` and `popup-hook.cjs`. Claude Code also has `Notification`; Codex has no such event. |
| `paths.mjs` | `ROOT` (code + built-in voices; the plugin cache copy when installed), `DATA` (`$HEADS_UP_HOME`, else `defaultData()`: `~/Library/Application Support/heads-up`, `$XDG_DATA_HOME/heads-up` or `~/.local/share/heads-up`, `%LOCALAPPDATA%\heads-up`), `HELPER` (`media-in-use` on macOS, `headsup-win.exe` on Windows, null on Linux; `DATA/bin` first). Writes `DATA/root` so the `headsup` shim finds the current copy. |
| `platform/` | The only OS-specific code. `index.mjs` picks `darwin.mjs`, `linux.mjs` or `win32.mjs` and re-exports one interface (header lists it): `words` (UI and status wording: Focus vs Do Not Disturb, Keychain vs keyring), `chimes`, `extraPath`, `play`, `audioReady`, `getVolume`/`setVolume`, `outputDevice` (+ headphones guess), `mediaInUse`, `callsReady`/`callsSetup`, `focusReadable`/`activeFocus`/`focusUnreadable`, `idleSeconds`, `currentNetworks`, `playStream` (raw 16-bit mono 44.1 kHz in, optional ffmpeg audio filter, no gaps; null where unsupported), `secretRead`/`secretSave`/`secretDelete`/`secretDeleteHint`, `openUrl`. Parsers are exported pure functions with fixture tests. `common.mjs`: `has`/`which` (PATH lookup, no shell), `clamp`, `MAC`, `C_LOCALE`. |
| `storage.mjs` | Atomic writes and short file locks shared by settings and alert history. |
| `config.mjs` | Settings table, `normalize()`, file names and legacy mirrors, recovery, locked writes, config commands, the override fields (`FIELDS`, `LEVELS`) and `resolve()`, the one place that says which level wins. |
| `core.mjs` | Re-exports settings and handles guardrails (`blockedReason`), detectors (location, idle, mic/camera, Focus), project names, volume safety, playback queue, `prepare()` (which clip and words, with fallbacks), `alert()`. |
| `sound.mjs` | Playback-time headphone/earphone tone tuning (`HEADPHONE_TUNINGS`, `headphoneFilter`, async `tunedFile` cached in `DATA/cache/tuned` with pruning and fallback to original if ffmpeg is missing/fails). Never alters saved recordings. |
| `say.mjs` | Pure spoken-line composition and hook text extraction. Exports `SAY_LEVELS`; all alert parts pass through `cleanMessage()`. |
| `speech.mjs` | Recording beyond the built-in clips: `compose()` (greeting + 0.6 s + message, cached), `cleanMessage()`, daily budget, usage log (`DATA/usage.json`), library-voice lookup. |
| `tts.mjs` | ElevenLabs/Sarvam synthesis with the user's own key (env → OS key store via `platform`), and the `local` provider (hands off to `local.mjs`), voice lists (ElevenLabs account, Sarvam speakers), key check, plan usage, key save/delete, ffmpeg join/extract. Also widens `PATH` for MCP/hook processes. |
| `local.mjs` | Optional free local voice: Kokoro-82M via sherpa-onnx 1.13.8, in two builds (`MODELS`: `full`, the default, and `small`, int8), one installed at a time; switching keeps the engine and drops recordings made in local voices. Downloaded on demand into `DATA/local` (npm platform tarball + sherpa model release, each checked against a pinned SRI hash before unpacking). The install speaks one line and saves the peak memory and time it took in `installed.json` (`measured`), which the page shows. 12 English voices (`LOCAL_VOICES`, library ids `local-<id>`). Speaks in a child process (`node local.mjs speak`) under `DATA/local/speaking.lock` with a 30 s timeout, at `local.speed` (recordings at other speeds are cached apart, `-x<speed>`). `speakLocalParts()` makes a script sentence by sentence in one child (the model loads once) and reports how long each sentence took; `composeStream()` (speech.mjs) levels each piece with async ffmpeg and holds them back until what's made will last while the rest is made (`SAFETY` × the current pace), so a long line starts as early as this computer allows and then never pauses; then it caches the whole clip. The player (`playPieces` in core.mjs) sends the pieces to one `platform.playStream` (macOS: ffmpeg into AudioToolbox, fed silence if a sentence is late) or, where there's none, joins what's ready into one WAV per player start. `localReady()`, `localStatus()`, `installLocal()`, `removeLocal()`, `speakLocal()`. |
| `server.mjs` | MCP stdio server (hand-rolled JSON-RPC, async replies). One tool: `notify_user { status, where, need, why?, more?, message?, folder?, repeat?, volume? }`. Project = `projectFor(folder)` when the agent says it worked elsewhere (absolute, existing, not ours), else the session's start folder. Each call runs in a detached worker (`server.mjs --alert`) that records and plays on its own, because Claude Code SIGKILLs its MCP servers within ~0.5 s of a session ending; the server waits up to 15 s for the worker's report so the answer says what was spoken. |
| `hook.mjs` | Hook entry (Claude Code + Codex): UserPromptSubmit (turn start), Notification / PermissionRequest (→ `approval`), Stop (long turn → `completed`/`input`). Ignores background sessions. Claude Code PermissionRequest saves sanitized words in `DATA/pending/<session>.json`; Notification uses them once, within a minute and only for the tool it names. Text reaches the detached playback child on stdin. Logs to `DATA/hook.log`. |
| `settings.mjs` | Local settings server on 127.0.0.1:4777 (host/origin/Sec-Fetch-Site checks, JSON-only POSTs, CSP with per-request script hashes, no framing). What it sends and takes is under "The settings page's server" below. `settingsPage()` puts the page's three files together on every request. |
| `settings.html`, `settings-page.css`, `settings-page.js` | The settings page: a small shell, its styles and its script, served as one document. In the script, `SET` lists every main setting (rows, search and Changed are built from it; a test fails if a setting has no row), `FIELD`/`FIELDS` list what an alert, a project or both can have, `M` is what the page holds itself (open sheet, drafts, errors), `draw()` writes the HTML and `morph()` changes only what differs, so a refresh never takes focus or typed text. |
| `cli.mjs` | `headsup` command: settings, config, on/off, mute/unmute, status, test, say, usage, install/uninstall, serve (the MCP server on stdio, for `npx -y headsup-mcp serve`). |
| `server.json`, `glama.json` | Official MCP registry entry (`mcp-publisher publish`, after the same version is on npm; the registry checks `mcpName` in package.json) and the Glama listing claim. Not in the npm package. |
| `tools/install.mjs` | `headsup install` / `npm run setup` / `npx github:abhishek207/headsup-mcp install`: call detector into `DATA/bin`, marketplace add + plugin install (Claude Code, Codex), allow rule, removes pre-plugin setup, `headsup` shim. Idempotent; `--dry-run`, `--uninstall`, `--source`. |
| `assets/logo.svg` | Logo ("ping"), served as the page's favicon and header mark. |
| `assets/local-samples/` | `{full,small}.mp3`: the same line (Michael) from each local model, so users can hear the difference before downloading (`/api/local/sample`). `voices/<id>.mp3`: each of the 12 voices from the full model at 1x (`/api/local/preview` serves these until the user has another model or speed; ~380 KB in all). Regenerate together if the models or `LOCAL_FX` change. |
| `popup-hook.cjs`, `popup.mjs`, `tray.mjs` | Mac popup answers and the menu bar icon. The hook is CommonJS so that with popups off it costs Node's start-up and one file read. `describeTool()` words the card so that equal cards mean equal inputs (`test/card.test.mjs`). |
| `templates.json` | Greeting + the 20 alerts (`id`, `text`, `when`). `when` feeds the MCP tool description. |
| `voices.json` | The 7 voices: accent, gender, speaker, provider, provider voice id. |
| `assets/chimes/`, `tools/chimes.mjs` | The four chimes (`soft`, `bell`, `wood`, `drop`; `system` is the computer's own), made from sine tones. |
| `voices/<voice>/<id>.mp3` | 140 built-in clips ("Hello." + 0.6 s + message, −16 LUFS mono). |
| `tools/local-bench.mjs` | Measures the local voice on this machine (load time, RTF, peak memory; `--both` adds the other model). Not in the npm package. |
| `tools/generate.mjs` | Rebuilds clips; caches raw segments in `DATA/segments` keyed by text hash so only changed text costs credits. `--dry-run` first, always. |
| `test/*.test.mjs` | `npm test` (node:test, no deps): config clamps, guardrail order, Focus parsing, detector warnings, play lock, MCP server, hooks, live lines/wording/library voices/budget (fake TTS), message scrubbing, installer edits and quoting, local voice install/checksums/free budget (fixture archives on 127.0.0.1), settings server security (own port via `HEADS_UP_PORT`). Runs in a temp `HEADS_UP_HOME`, never plays audio, never reads or writes real keys. |
| `tools/media-in-use.swift` | Builds `bin/media-in-use` (`npm run build`): prints `{"mic":bool,"camera":bool}` without opening devices. |
| `tools/headsup-win.cs` | Windows helper, C# 5 so the `csc.exe` in every Windows 10/11 builds it (`headsup install`): audio (Core Audio volume, mute, device), play (MCI), media (CapabilityAccessManager ConsentStore), dnd (WNF state), idle, cred-read/write/delete (Credential Manager, secret on stdin). `npm run build:win` compile-checks it with Mono `mcs`. |

## Rules

- Never write API keys to config, logs or the page. Keys come from env or the OS key store only (`tts.mjs` → `platform`: Keychain, Secret Service via `secret-tool`, Credential Manager). Secrets go to those tools on stdin, never as arguments. No key store on Linux means env only, never a file.
- User data goes in `DATA`, never in the repo. `.gitignore` backs this up.
- Project names and live lines are off by default and stay off without a provider key or the downloaded local voice (`settings.mjs` enforces it; removing the last one switches them off).
- The local voice is free: it skips the daily character budget, spend logging and the 20 new names/day cap. Paid voices keep all three.
- The local voice downloads only when the user asks (settings page or `headsup local install`), only over HTTPS, and is used only if every file matches its pinned hash. Keep sherpa-onnx pinned at 1.13.8: 2.x dropped espeak-ng and silently skips words that aren't in the lexicon. British voices use espeak lang `en` (`en-gb` fails). Full quality is the default and recommended: the int8 (`small`) build sounds buzzy (the owner heard it; spectral flatness ~70% higher) and is slower on Apple silicon, so it's only offered as the smaller download, with its sample. Model ids come from users: check them with `isModel()` (own keys only), never `MODELS[id]`.
- Define each setting in the table in `config.mjs`. Playback re-reads the file on every call. Use `updateConfig(c => ...)` to read, edit and save specific settings under one lock. Keep the legacy mirrors in sync while 1.8 sessions can still read the file. A broken file uses the last good settings or defaults with alerts off.
- Volume must stay under `HARD_CAP` (speakers 90, headphones 50): when `volume.auto` is on, both speakers and headphones above `limits.cap` are turned down for the alert and restored after. Unknown output device = headphone limits and tuning (`sound.headphones`, default `"soft"`).
- Playback uses the private account-wide folder documented in core.mjs, separate from DATA. The player lock keeps the volume to restore after a crash. Playing and rendering alerts poll the shared Stop marker every 0.3 s. Stop drops earlier alerts and quiet time blocks new ones, including forced CLI alerts. Only Play on the settings page bypasses that quiet time. Resume and unmute clear it for all copies. While an alert plays, watchCalls polls the call detector every 0.7 s for the mic or camera (except for forced tests).
- A detector that can't see (helper not built, Focus file unreadable) must be reported by `detectorProblems()`, never silently treated as "not on a call".
- A skipped alert is not an error: the tool returns "Not played: <reason>" and Claude must not retry.
- Guardrail order in `blockedReason`: env kill switch → master switch → no sound output (`platform.audioReady`: SSH, container, headless) → mute → per-alert switch → quiet hours → location lock → Focus → mic/camera → away (idle) → cooldown → hourly limit. `force` (tests) skips guardrails but never volume caps.
- Live alerts use `say.detail` (Short 160, Brief 360, Detailed up to the voice limit) and `say.place` (on by default). Prefer `where`, `need`, `why` and `more`; keep accepting legacy `message`. `alert()` honors a detail override only when forced.
- When place is enabled, `sessionTitle()` wins over `where`. It reads the matching Claude app session or the transcript's `/rename` title. Ignore generic titles and titles borrowed from a parent session. The local voice can add the project when the greeting doesn't already name it. Respect muted project names and avoid duplicating a place already in the ask. A paid voice adds context only when the agent supplies words for a live line.
- Rich hook text requires the local voice and live speech. Keep raw commands and paths out of permission text and use only sanitized prose from long turns. Claude Code permission alerts play from Notification only.
- Keep project lookup process-free. Read the repo's `.git` marker and a linked worktree's `commondir`; resolve the project and session title in the existing detached player.
- Live speech, edited wording, library voices and project names all go through `prepare()` → `compose()`: guardrails and volume caps apply as for any alert, automatic recording respects `live.daily_chars`, and every failure falls back to a built-in clip with a `note` (never an error).
- A release bumps the version in `package.json`, all three `plugin.json` files, `serverInfo` in `server.mjs` and `server.json` (twice); a test fails if they differ. `headsup serve` must print nothing but JSON-RPC to stdout.
- Spending: generating audio costs the user's credits. Dry-run, state the character count, and get a go-ahead before any batch. Project names are capped at 20 new names per day.
- The settings page runs under a strict CSP: only its inline `<script>` blocks (allowed by hash, computed when served), no inline event handlers (`onclick=`), no external scripts or fonts, `fetch` to itself only. Keep it that way: clicks, changes and typing go through the `ACT`, `CH` and `INPUT` tables. Put `esc()` around everything that isn't the page's own text.
- The page never works out which value wins, what an alert says or whether it would play: it asks `POST /api/resolve`. It saves one field at a time, keeps typed text when a save fails, and shows the error beside that field. It asks for state every 15 s and for playing every 1.5 s, never while hidden.
- Messages in `config.mjs` are written for the command line. `PLAIN` in the page's script gives the ones that reach it the page's own words; a test posts bad values and checks them.
- Page wording: plain English, no em dashes, and never "override", "inherit" or "scope". Words that differ by system come from `platform` (`S.words`).
- The user's instructions for agents (`agent_instructions`) reach agents only at runtime: `server.mjs` adds `agentInstructions(config)` to the initialize `instructions` and the end of the tool description. Never write them into SKILL.md, CLAUDE.md or other agent files.
- Anything sent to a TTS provider goes through `cleanMessage()`, which also swaps links, file paths, email addresses and key-like strings for plain words. Don't bypass it.
- Local voice audio goes through `LOCAL_FX` (a gentle compressor) before loudnorm: Kokoro's peaks sit ~20 dB over its loudness, and loudnorm alone limited them hard enough that the owner heard it as unclear.
- Keep the page's design language: areas on the left, rows in the middle, one sheet on the right (over the page on a phone). Glass only on what floats, on a quiet violet wash, with rows straight on the page and no cards. SF Pro (system font), one accent for "on" and "yours", amber only for "silent now", sentence case, no all-caps labels. "You will hear" is the one dark object in light mode.
- Dark mode is warm charcoal with a violet-to-rose accent: no blue or navy, no glows, no edge lines. Depth comes from shadow and fill only (the owner's call). Colours and depth are CSS variables on `:root` and `:root[data-theme="dark"]` in `settings-page.css`; change them there, not in component rules.

## One alert, one project

Any of these can be changed when the user asks, with `headsup config set <name> <value>` (`reset <name>` undoes it, `headsup config help` shows more):

- `alerts.approval.chime bell` (with `chime false`: a chime for approvals only)
- `projects.kosh.voice british-female`
- `projects.kosh.alerts.review.repeat 2`
- `projects.scratch.enabled false`
- `greeting.text "Hey"`

Rules: `resolve(config, {alert, project})` is the only copy of the winning order (project alert, project, alert, everything, one field at a time). Playback, hooks, popups, reminders and `POST /api/resolve` all ask it. Override values are written only when set, unknown keys stay in the file, and 1.9.0 and 1.10.0 must keep reading and saving it (`test/old-versions.test.mjs`, needs the git tags). `__proto__`, `constructor` and `prototype` are never project names.

- The main switch, mute, Stop, quiet times and a switched-off project beat everything. An alert that is off for everything can be on for one project.
- Quiet times add up: `quiet_hours`, everything, alert and project. A window that ends at or before its start ends the next day and belongs to the day it starts (`00:00` to `00:00` is that whole day).
- The most specific chime wins, so `chime: false` stands only for everything. A volume that is set beats the agent's and stays inside the user's floor and cap. The agent's `repeat` can only raise the user's, up to 3.
- A greeting set on an alert or a project is said as written. The main one becomes `<greeting> from <name>` with project names on.

## The settings page's server

- `GET /api/state`: `config` (own choices only where set), `defaults` in the same shape, `was` (for each alert or project setting that is set, what a reset goes back to), `projects` (`name`, and `default_name`: what is said without an alias), and what the computer reports now. Send only what the page shows: this runs every 15 s.
- `POST /api/config`: nested names; objects merge and lists are replaced. `reset` takes one name or a list, cleared after the other fields. One wrong name saves nothing (400 with `error`), and so does a changed `answer`: only `/api/popup-approval` sets that. It answers with the new state.
- `POST /api/resolve` `{alert, project?, set?}`: `fields` (each `{value, from}`, `from` is `project alert`, `project`, `alert` or `everything`), `line`, `note` (why it is a fallback), `plays`, `reason`, `recording` (`chars` still to record and `left` today; null for the free voice) and `output` (device and volume). `set` tries an edit that isn't saved, in the shape `POST /api/config` takes. It saves, records and plays nothing.
- `POST /api/test` with `ask: true`: if a paid voice would have to record the line first, it plays nothing and answers `recording` (`voice`, `provider`, `chars`, `left`). Every Play on the page asks this way, then sends the same again without it.
- It also takes `alert`, `project` and `voice`. `/api/voices/add` with `select: false` only adds the voice. `GET /api/chime?name=` serves the four shipped chimes.

## Testing without noise

- `npm test` before every commit. It runs on any platform; the test helpers set `HEADS_UP_ASSUME_AUDIO=1` so the no-sound-output guardrail doesn't hide the others.
- New OS code goes in `platform/<os>.mjs` behind the shared interface, never in `core.mjs` or the UI. Parse command output in the C locale (`C_LOCALE()`), and put each parser in an exported function with a fixture test.
- Linux has no helper to build: it uses `pactl`/`wpctl`, `pw-play`/`paplay`/`ffplay`, `pw-dump`, `gsettings`/`busctl`/`xfconf-query`/`dunstctl`/`swaync-client`/`makoctl`, `secret-tool`. Every one is optional; a missing one shows up in `detectorProblems()` or the installer, never as a crash.
- Test Linux sound for real with a headless PipeWire (`pipewire`, `wireplumber`, `pipewire-pulse` and a null sink). Windows can't be run here: compile-check the helper with `mcs -langversion:5` and test its JS parsers with fixtures.
- `HEADS_UP_DISABLED=1` makes every alert log "skipped" instead of playing.
- `HEADS_UP_FAKE_TTS=1` makes synthesis return a short tone instead of calling a provider (no credits); `HEADS_UP_NO_KEYCHAIN=1` ignores key store keys on every platform. The test helpers set both up so tests can never spend.
- MCP smoke test: `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"notify_user","arguments":{"status":"completed"}}}' | HEADS_UP_DISABLED=1 node server.mjs`
- Hooks: pipe event JSON into `node hook.mjs` (see `hook.log`). Headless sessions have `CLAUDE_CODE_SESSION_ATTENDED=0` and are ignored unless `HEADS_UP_ALLOW_HEADLESS=1`.
- Real end-to-end: `claude -p "... call notify_user ..." --model haiku` from a project folder, then read `DATA/state.json`.
- The page files are read on every request, so a reload shows a change. After changing `settings.mjs`, restart the page: `lsof -ti tcp:4777 | xargs kill; headsup`. Running Claude sessions keep the MCP code they started with until restarted.

## Gotchas

- Never call `execFileSync` (ffmpeg or anything slow) while a line streams: it freezes the player between sentences. afplay costs ~0.8 s of start-up per file, which is why streamed lines go through `playStream`. `HEADS_UP_NO_STREAM=1` (set by the test helpers) turns that player off so tests never play; `HEADS_UP_FAKE_TTS_MS` makes fake speech take that many ms per character, to test a busy computer.

- zsh doesn't word-split `$VAR` commands; use functions in test scripts.
- `font-variant-numeric: tabular-nums` widens punctuation in some faces; keep it to number fields.
- macOS redacts the Wi-Fi name without Location permission; locations use the router MAC instead.
- Focus detection reads `~/Library/DoNotDisturb/DB/*.json`: manual Focus and enabled schedules only; Sleep and smart triggers aren't visible there.

## Status and open items (26 Dec 2026)

- 1.11.0 is released (per-alert and per-project settings, new settings page).
- Open: Product Hunt relaunch (possible from 30 Dec; fix "Mac only" text and old violet pictures first); Glama claim (Abhishek); never heard on a real Windows PC; Safari, Firefox and the new chimes untried.
- Open work is in Linear, team Brand Bakery, project "Heads-up".
