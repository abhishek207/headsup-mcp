# Heads-up 1.11 settings page: checklist

Mock: [settings-1.11.html](settings-1.11.html). Pictures: [pictures/](pictures/). First directions: [directions/](directions/).

Open the mock with `?theme=dark`, `?demo=new`, `?demo=night`, `?demo=muted` or `?demo=mistake`, and `?sheet=review.atlas#projects` to land on one alert in one project. It plays no sound and saves nothing.

## Direction

**A, chosen:** areas on the left, rows in the middle, one sheet on the right with "You will hear" at the top. **B:** one dense table of alerts with a dock at the bottom.

A won because every choice sits next to the exact line it changes, at any width. B was quicker to scan, but it opened like a spreadsheet, had no room for greetings, quiet times or spoken names, and broke at 360 wide.

## Everything the 1.10 page does, and where it lives

Every row works on the real page. The last column names how it was checked: a browser check on the real server (its name in quotes), or a picture.

### Always in reach

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Turn off, turn on | Switch at the top left (top bar on a phone) | [x] "mute, unmute, main switch" |
| Mute 15 min, 1 hour, 4 hours, unmute | Mute button on every area. Adds "Until 8 tomorrow morning" | [x] "mute, unmute, main switch" |
| Stop | Stop button on every area | [x] "play: speaking state, stop button, Escape" |
| Stop and stay quiet, second Stop within 10 seconds | The same button reads "Stay quiet" after the first Stop | [x] "stop twice stays quiet" |
| Resume after a quiet Stop | Mute menu, "Unmute now" | [x] "mute, unmute, main switch" |
| How many alerts are waiting | Status line under "Speaking" | [x] "waiting alerts are counted" |
| Status and reason | Top left. On a phone, a line under the top bar when silent | [x] "phone: menu, sheet covers, reason shown" |
| Settings file mistake, Check again | Notice at the top of every area. The real one lists every mistake | [x] "a mistake in the file" |
| "Settings page stopped" message | Same notice place | [x] "server stops and comes back" |
| Auto, light, dark | Bottom left, or the areas menu on a phone | [x] "theme: saved, follows the system, other window" |

### Overview and Recent

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Wave and test line, Play test | "You will hear" on Overview, for any alert in any project | [x] "overview parts, pickers and links" |
| Location, output, volume, last input, calls, Focus | Overview, "Right now" | [x] "overview parts, pickers and links", "busy rows say what is happening now" |
| Recent alerts, why one was silent, automatic or not | Overview (last 4) and Recent. Each opens its alert | [x] "overview parts, pickers and links" |
| Report a problem: title, what happened, details, copy, open GitHub | Bottom left, Recent, and search | [x] "report a problem" |
| Credits and links | Bottom of Recent | [x] Picture, and the settings tests |

### Alerts and Projects

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Each of the 20 alerts on or off, play | Alerts rows | [x] "open an alert, change, reset, undo" |
| Edit words, character count | Alert sheet, Words | [x] "what you type is heard at once, saved on leaving" |
| Save and record new words | Alert sheet, Record and play. Shows characters needed and left first | [x] "paid voice says the cost first" |
| Use original words | Reset on Words | [x] "empty greeting means none, empty name and words mean default" |
| Say project names | Projects, Names. Off, with the reason, until there is a free voice or a key | [x] "new user: nothing yet" |
| Spoken name, say it or not, play | Project sheet | [x] "quick typing in several fields saves each one" |

### Voices

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Choose a voice, hear it | Voices, Main voice | [x] "paid voice says the cost first" |
| Add a voice: free, ElevenLabs, Sarvam, search, hear, add | Voices, Add a voice (opens the sheet) | [x] "voices: add from the library, use, remove, undo" |
| Remove an added voice | X on its row | [x] "voices: add from the library, use, remove, undo" |
| Record all alerts in a paid voice, with the cost | Voices, under the list, when a paid voice is the main one | [x] "paid voice says the cost first" |
| Free voice: two sizes, samples, download progress, switch, remove, measured time and memory | Voices, Free voice on this Mac | [x] "free voice: the right size, progress, done" |
| Free voice: download error, not supported here | Same place, in the row's own text | [x] "free voice: a failed download, and not available here" |
| Speaking speed, longest line in the free voice | Voices, Free voice on this Mac | [x] "every setting changes and resets from its own row" |

### Sound

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Adjust the volume, lowest, target, highest per output | Sound, Volume. Target is now called "Usual" | [x] "volume: numbers move while dragging, order kept, saved on release" |
| Chime on or off | Sound, Chime. Now six choices | [x] "every setting changes and resets from its own row" |
| Softer sound in earphones, two hear buttons | Sound, In earphones | [x] "every setting changes and resets from its own row", "hear buttons, the example and Try a line send the right thing" |

### Quiet times

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Quiet hours, start, end | Quiet times by day, up to 10 | [x] "every day: changing only the time stays in quiet_hours", "quiet times: add, days, last day, remove, undo, ten at most" |
| Mic, camera, Focus | When you're busy | [x] "every setting changes and resets from its own row" |
| Live state, or "can't check" with the reason | Same rows, beside the title | [x] "busy rows say what is happening now, or why they can't" |
| Only when away, seconds | When you're busy | [x] "every setting changes and resets from its own row" |
| Only at saved places, save this network, remove | Places | [x] "places: save, remove, undo" |
| Gap between alerts, most in an hour | Not too often | [x] "every setting changes and resets from its own row", "numbers: error beside the field, typed text kept" |
| Quiet after a second Stop, Stop shortcut | After you press Stop | [x] "every setting changes and resets from its own row" |
| Windows and Linux shortcut help | Same row, text from the server | [x] "words of each system" |

### Agents

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Alert on permission, alert after a long task, minutes | When alerts play by themselves | [x] "every setting changes and resets from its own row" |
| Remind me once, minutes | Same place | [x] "every setting changes and resets from its own row" |
| Own words, how much to say, where it's from, example, play | What agents may say | [x] "every setting changes and resets from its own row", "hear buttons, the example and Try a line send the right thing" |
| Try a line | What agents may say | [x] "hear buttons, the example and Try a line send the right thing" |
| Instructions: ideas, count, save, clear, see what agents read | Your instructions | [x] "instructions: ideas, save, clear" |

### Popup and menu bar

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Popup on or off, seconds | Popup. Adds a picture of the popup that follows the settings | [x] "every setting changes and resets from its own row" |
| Approve actions, with a confirmation on the Mac before it turns on | Popup, Approve actions from the popup | [x] "approval: only after the Mac says yes" (the Mac's own window is stood in for) |
| Menu bar icon, how many alerts, start at login | Menu bar | [x] What it sends, and the server's refusal shown beside the switch. Not switched on for real, that needs a Mac |
| Mac only, or helper missing | A line at the top of the area, and the switches are off | [x] "words of each system" |

### Keys and budget

| 1.10 | 1.11 | How it was checked |
|---|---|---|
| Daily characters, longest paid line, faster ElevenLabs model | Daily budget | [x] "every setting changes and resets from its own row" |
| Cost today, this month, ElevenLabs plan | What it has cost | [x] Picture |
| Save, test, remove a key, and where it came from | Keys | [x] "keys: error, save, test, remove" |

## New in 1.11

- [x] A choice for everything, one alert, one project, or one alert in one project. The closest one wins.
- [x] Default shown until changed, Reset on each changed field, Undo after a reset.
- [x] Changed view across all areas, with Reset on each line and Reset all.
- [x] You will hear: words, voice, volume, chime, repeat, where each comes from, and why it is silent now.
- [x] Search finds every setting by its name, old names too, and "review atlas" opens that alert in that project.
- [x] Silence a project in one click.

## 1.10 faults

- [x] Hard-to-read white text on gradient buttons in dark mode: now near-black on lilac to rose.
- [x] Focus lost every 15 seconds: a refresh now keeps focus. It also waits while a menu is open or typed text is unsaved.

## Checks run on the real page

All on the real server with a temporary settings folder, no sound and no credits.

- 54 behaviour checks in Chromium: 54 passed. They cover every area, both sheets, one alert in one project, reset, undo, Changed, search, silence, mute, Stop, quiet times, keys, report a problem, the approval confirmation, keyboard only, and every single setting changed and reset from its own row.
- Text contrast in both modes, measured from the drawn pixels: 3,414 texts. Seven read under 4.5 to 1, and all seven lie behind an open menu or message. Turned-off controls are left out.
- No sideways scroll at 1440, 1024, 768, 390 or 360 wide, light and dark.
- `npm test` covers the server parts, and that every setting has a row.
- Not run: Safari, Firefox, a screen reader, or a real Mac.

The pictures in `final/` use the Inter font, because this server doesn't have the Mac's own font. On a Mac the page uses the system font, which is slightly narrower.

## Left out on purpose

- Choosing a project above the Alerts list (from the second design). The project's own sheet already lists every alert for it, and the picker would make the same switch mean two things.

## Against 1.10

Measured on this server, both versions in turn. First paint is the middle of 20 loads. Memory is the settings process, the middle of 5 runs.

| | 1.10 | 1.11 |
|---|---|---|
| Lines | 1,888 in one file | 2,865: page 31, styles 677, script 2,157 |
| Page size | 112 KB | 153 KB |
| First paint | 172 ms (128 in an earlier run) | 112 ms (84 in the earlier run) |
| Memory after opening, default settings | 86.7 MB | 86.8 MB |
| Memory after 15 minutes of requests, default settings | 97 to 105 MB | 99 to 102 MB |
| Memory after opening, about 20 own choices | 86.5 MB | 87.4 MB |
| Memory after 15 minutes of requests, about 20 own choices | 100.6 MB | 105.6 MB |
| Asks for state | every 15 s | every 15 s, and one question about what would play |
| Asks if something plays | every 1.5 s | every 1.5 s |
| While the tab is hidden | nothing | nothing |

The extra memory with many own choices is the server working out which one wins, which 1.10 doesn't do.
