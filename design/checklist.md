# Heads-up 1.11 settings page: checklist

Mock: [settings-1.11.html](settings-1.11.html). Pictures: [pictures/](pictures/). First directions: [directions/](directions/).

Open the mock with `?theme=dark`, `?demo=new`, `?demo=night`, `?demo=muted` or `?demo=mistake`, and `?sheet=review.atlas#projects` to land on one alert in one project. It plays no sound and saves nothing.

## Direction

**A, chosen:** areas on the left, rows in the middle, one sheet on the right with "You will hear" at the top. **B:** one dense table of alerts with a dock at the bottom.

A won because every choice sits next to the exact line it changes, at any width. B was quicker to scan, but it opened like a spreadsheet, had no room for greetings, quiet times or spoken names, and broke at 360 wide.

## Everything the 1.10 page does, and where it lives

"Mock" means it works in the mock with fake data. "Real page" means the place is decided, but it needs the server, so the mock doesn't show it.

### Always in reach

| 1.10 | 1.11 | State |
|---|---|---|
| Turn off, turn on | Switch at the top left (top bar on a phone) | [x] Mock |
| Mute 15 min, 1 hour, 4 hours, unmute | Mute button on every area. Adds "Until 8 tomorrow morning" | [x] Mock |
| Stop | Stop button on every area | [x] Mock |
| Stop and stay quiet, second Stop within 10 seconds | The same button reads "Stay quiet" after the first Stop | [x] Mock |
| Resume after a quiet Stop | Mute menu, "Unmute now" | [x] Mock |
| How many alerts are waiting | Status line under "Speaking" | [ ] Real page |
| Status and reason | Top left. On a phone, a line under the top bar when silent | [x] Mock |
| Settings file mistake, Check again | Notice at the top of every area. The real one lists every mistake | [x] Mock |
| "Settings page stopped" message | Same notice place | [ ] Real page |
| Auto, light, dark | Bottom left, or the areas menu on a phone | [x] Mock |

### Overview and Recent

| 1.10 | 1.11 | State |
|---|---|---|
| Wave and test line, Play test | "You will hear" on Overview, for any alert in any project | [x] Mock |
| Location, output, volume, last input, calls, Focus | Overview, "Right now" | [x] Mock |
| Recent alerts, why one was silent, automatic or not | Overview (last 4) and Recent. Each opens its alert | [x] Mock |
| Report a problem: title, what happened, details, copy, open GitHub | Bottom left, Recent, and search | [x] Mock |
| Credits and links | Bottom of Recent | [x] Mock |

### Alerts and Projects

| 1.10 | 1.11 | State |
|---|---|---|
| Each of the 20 alerts on or off, play | Alerts rows | [x] Mock |
| Edit words, character count | Alert sheet, Words | [x] Mock |
| Save and record new words | Alert sheet, Record and play. Shows characters needed and left first | [x] Mock |
| Use original words | Reset on Words | [x] Mock |
| Say project names | Projects, Names. Off, with the reason, until there is a free voice or a key | [x] Mock |
| Spoken name, say it or not, play | Project sheet | [x] Mock |

### Voices

| 1.10 | 1.11 | State |
|---|---|---|
| Choose a voice, hear it | Voices, Main voice | [x] Mock |
| Add a voice: free, ElevenLabs, Sarvam, search, hear, add | Voices, Add a voice (opens the sheet) | [x] Mock |
| Remove an added voice | X on its row | [x] Mock |
| Record all alerts in a paid voice, with the cost | Voices, under the list, when a paid voice is the main one | [x] Mock |
| Free voice: two sizes, samples, download progress, switch, remove, measured time and memory | Voices, Free voice on this Mac | [x] Mock |
| Free voice: download error, not supported here | Same place, in the row's own text | [ ] Real page |
| Speaking speed, longest line in the free voice | Voices, Free voice on this Mac | [x] Mock |

### Sound

| 1.10 | 1.11 | State |
|---|---|---|
| Adjust the volume, lowest, target, highest per output | Sound, Volume. Target is now called "Usual" | [x] Mock |
| Chime on or off | Sound, Chime. Now six choices | [x] Mock |
| Softer sound in earphones, two hear buttons | Sound, In earphones | [x] Mock |

### Quiet times

| 1.10 | 1.11 | State |
|---|---|---|
| Quiet hours, start, end | Quiet times by day, up to 10 | [x] Mock |
| Mic, camera, Focus | When you're busy | [x] Mock |
| Live state, or "can't check" with the reason | Same rows, beside the title | [ ] Real page |
| Only when away, seconds | When you're busy | [x] Mock |
| Only at saved places, save this network, remove | Places | [x] Mock |
| Gap between alerts, most in an hour | Not too often | [x] Mock |
| Quiet after a second Stop, Stop shortcut | After you press Stop | [x] Mock |
| Windows and Linux shortcut help | Same row, text from the server | [ ] Real page |

### Agents

| 1.10 | 1.11 | State |
|---|---|---|
| Alert on permission, alert after a long task, minutes | When alerts play by themselves | [x] Mock |
| Remind me once, minutes | Same place | [x] Mock |
| Own words, how much to say, where it's from, example, play | What agents may say | [x] Mock |
| Try a line | What agents may say | [x] Mock |
| Instructions: ideas, count, save, clear, see what agents read | Your instructions | [x] Mock |

### Popup and menu bar

| 1.10 | 1.11 | State |
|---|---|---|
| Popup on or off, seconds | Popup. Adds a picture of the popup that follows the settings | [x] Mock |
| Approve actions, with a confirmation on the Mac before it turns on | Popup, Approve actions from the popup | [x] Mock |
| Menu bar icon, how many alerts, start at login | Menu bar | [x] Mock |
| Mac only, or helper missing | A line at the top of the area, and the switches are off | [ ] Real page |

### Keys and budget

| 1.10 | 1.11 | State |
|---|---|---|
| Daily characters, longest paid line, faster ElevenLabs model | Daily budget | [x] Mock |
| Cost today, this month, ElevenLabs plan | What it has cost | [x] Mock |
| Save, test, remove a key, and where it came from | Keys | [x] Mock |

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

## Checks run on the mock

- 27 behaviour checks in Chromium at 1440 and 390 wide: 27 passed.
- Text contrast in both modes, measured from the drawn pixels of 16 views: 2,844 texts, none under 4.5 to 1. Turned-off controls are left out.
- No sideways scroll at 1440, 1024, 768, 390 or 360 wide.
- Not run: Safari, Firefox, a screen reader, or a real Mac.

The pictures use the Inter font, because this server doesn't have the Mac's own font. On a Mac the page uses the system font, which is slightly narrower.

## Fit with the settings draft

Checked against `docs/api-1.11.md` on `feat/1.11-choices`. Names map one to one, except:

- The mock's "Off" chime is `chime: false`. The other five are `chime_sound`.
- Days are numbers in the mock and `mon` to `sun` in the file.
- A silenced project is silent for every alert, as in the draft, even one switched on for that project.
- A greeting made for one alert or project is said as written, without the project name.

## Size

| | Lines | Size |
|---|---|---|
| 1.10 page | 1,887 | 115 KB |
| Mock | 751 | 117 KB |
| Real page, expected | about 2,200 | about 135 KB |

The mock's lines are long. At the 1.10 page's usual line length it would be about 1,900 lines. The real page loses the sample data and gains saving, errors, live state and the "Real page" rows above, about 300 lines. That stays under the 2,400 target.
