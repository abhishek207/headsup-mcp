# Heads-up: product landing page brief

*For the Brand Bakery Hub project. Version 1, 25 October 2026. Product version at launch: 1.5 (plugin release).*

This brief has everything needed to design, write and build the Heads-up product page inside the Brand Bakery products site. The page itself is built in Brand Bakery Hub. Facts here come from the Heads-up repo (`abhishek207/headsup-mcp`, main at 1.4 with the warm charcoal dark mode), its README and the project summary. Anything that isn't true yet on launch day is marked **[pending]** with what it depends on.

---

## 1. One-line summary

Heads-up speaks a short line on your Mac when Claude Code finishes a task or needs you, so you can walk away from the keyboard and still know when to come back.

> "Hello from Brand Bakery Hub. I need your review."

## 2. The problem it solves

Claude Code works for minutes at a time, then stops and waits: for a review, an approval, an answer. If you've gone to make tea, it just sits there. Screen notifications don't help when you aren't looking at the screen. Heads-up plays a spoken alert on the Mac's speaker that you can hear from across the room, and it stays quiet when you're right there, on a call, in Focus or away from home.

## 3. Audience

**Primary:** developers and builders on macOS who run Claude Code for long tasks (agents, refactors, test runs, deploys) and step away while it works.

**Secondary:**
- Non-developers using Claude Code for docs, design or research work who leave it running.
- People running several Claude sessions at once who need to know *which project* is calling (project names).
- Indian users who want an Indian-accent voice (Aditya and Priya, via Sarvam).

**What they care about:** not babysitting the terminal; not getting spammed; not having their ears blasted through AirPods; nothing leaking off their machine; zero setup pain.

## 4. Positioning

**Category:** voice alerts for AI coding agents (an MCP server and plugin for Claude Code).

**Positioning statement:** For Mac users who leave Claude Code running, Heads-up is the voice alert that tells you, out loud, when Claude needs you. Unlike desktop notifications, you hear it from another room, and unlike a simple beep, it tells you why it stopped and which project it's from.

**Proof points (all true in the product):**
- 20 alert types, 7 voices, 140 built-in clips. Works with no API key and no account.
- Polite by default: silent while you're typing, on a call (mic or camera in use), in a macOS Focus, or off your home network.
- Ear-safe volume: AirPods and headphones never go above 50%, speakers never above 90%, and the Mac's volume is put back after each alert.
- Automatic alerts through Claude Code hooks, so permission prompts and long tasks are announced even if Claude forgets to call the tool.
- Local only: one small Node server, no npm dependencies, no telemetry. Keys stay in the macOS Keychain.
- Free, for everyone, for good. No paid tier, no pro version. Open source **[pending: MIT license file and public repo]**.

**Brand voice for the page:** friendly, plain, a bit playful (it's a voice that says hello). Short sentences. First person where Heads-up "speaks". Sentence case everywhere, no all-caps labels.

## 5. Messaging

### Headline options (pick one)
1. **Claude needs you. Now you'll hear it.**
2. **Step away. Heads-up will call you back.**
3. **Spoken alerts for Claude Code.**
4. **Your Mac says hello when Claude is done.**

Recommended: option 1 as the H1, option 3 as the SEO title (it says what it is).

### Subheadline
A small, free Mac plugin that speaks up when Claude Code finishes a task, needs your review or hits a wall. Quiet when you're busy. Gentle on your ears.

### Supporting lines (for sections, social, the store listing)
- "Hello. I've completed the task."
- Hear it from the kitchen.
- It knows when to stay quiet.
- Which project? It tells you.
- Your key, your words, your voice. Or no key at all.
- One command to install. One to remove.

### Words to avoid
"Revolutionary", "AI-powered" as a headline, "never miss a thing" (it deliberately skips alerts), anything claiming Windows or Linux support.

## 6. Page structure

Order top to bottom. Each section lists purpose, content and assets.

### 6.1 Hero
- Ping logo + "Heads-up" wordmark, small "by Brand Bakery" tag.
- H1, subheadline.
- **Primary CTA:** "Install for Claude Code" (scrolls to Install, or copies the command).
- **Secondary CTA:** "Hear it" (plays the sample clip inline).
- A visual of the line being spoken: an animated waveform with the caption "Hello from Brand Bakery Hub. I need your review." The settings page already draws a live waveform with a playhead; reuse that look.
- Small trust row under the CTAs: "Free · Open source · macOS · Works with Claude Code".
- Credit line directly under the trust row, small: "Voices by ElevenLabs (elevenlabs.io) · Powered by Sarvam".

### 6.2 How it works (3 steps)
1. **Claude stops.** It finished, needs a review, or hit an error.
2. **Heads-up checks the room.** Are you typing? On a call? In Focus? At home? Has it already spoken a moment ago?
3. **Your Mac speaks.** "Hello from <your project>. I need your review." Volume comes up just enough, then goes back.

Asset: simple 3-panel illustration or a short looping animation.

### 6.3 Listen: sample audio
A row of play buttons, one per voice, all saying the same line so the voice is the only difference. Plus a few different alerts in the default voice. See section 9 for the exact files.

### 6.4 Features
Grid of cards, one icon each:

| Feature | Copy |
|---|---|
| 20 alerts | Done, review, approval, question, stuck, error, tests passed or failed, deployed, PR ready, usage limit and more. |
| 7 voices | American, British, Australian and Indian accents, male and female. Built in, no key needed. |
| Project names | "Hello from Brand Bakery Hub." Know which session is calling. Needs your own voice key. |
| Claude's own words | When a fixed line isn't enough, Claude adds a short sentence and it's spoken in your voice. Needs your key. |
| Stays quiet | Skips alerts while you're at the keyboard, on a call, in Focus, during quiet hours, or away from home. |
| Ear-safe volume | Raises a muted Mac for the alert only, then restores it. Hard caps: 50% on headphones, 90% on speakers. |
| Automatic alerts | Hooks announce permission prompts and long turns even if Claude doesn't call the tool. Background sessions never trigger them. |
| Settings page | A local page to pick voices, switch alerts on and off, edit wording, set limits and see usage. |
| Your wording | Change what any alert says. Only that line is recorded. Needs your key. |
| Cost you can see | Characters used today and this month, plus a daily budget so automatic recording never runs away. |
| Private by design | Runs on your Mac. No account, no telemetry. Keys live in the macOS Keychain and never touch a file. |
| One-command setup | Install as a Claude Code plugin, or with one terminal command. Uninstall the same way. |

### 6.5 The tool (for the technical reader)
A compact card that shows what Claude actually calls:

```
notify_user {
  status:  "review",          // one of 20
  message: "The migration ran, but two tables need your review.",  // optional, needs your key
  repeat:  1,                 // 1 to 3
  volume:  65                 // optional, always under the safety caps
}
```

Under it, a table of the 20 statuses grouped like the settings page:

| Group | Status | Spoken line |
|---|---|---|
| Needs you | `review` | I need your review. |
| | `feedback` | I need your feedback. |
| | `input` | I need your input. |
| | `approval` | I need your approval to continue. |
| | `question` | I have a quick question for you. |
| | `blocked` | I'm stuck, and I need your help. |
| | `sign_in` | I need you to sign in. |
| | `reminder` | I'm still waiting on you. |
| Finished | `completed` | I've completed the task. |
| | `tests_passed` | All the tests are passing. |
| | `deployed` | The deployment is live. |
| | `pr_ready` | The pull request is ready. |
| | `next_task` | I'm ready for the next task. |
| Problems | `error` | Something went wrong. Please take a look. |
| | `tests_failed` | Some tests are failing. |
| | `deploy_failed` | The deployment failed. |
| | `limit_warning` | I'm close to my usage limit. |
| | `limit_reached` | I've hit my usage limit. |
| Updates | `long_task` | This will take a while. I'll let you know when it's done. |
| | `progress` | Quick update. I'm still working on it. |

Every line starts with "Hello." (or "Hello from <project>.") and a short pause. Make each row's line playable if it's cheap to do (the 20 clips exist for every voice).

Also mention, in one line each:
- **Skill included.** The plugin ships a skill that teaches Claude when to call `notify_user` (once, at the end of a turn where you have to act) and when not to.
- **Hooks included.** Prompt start, permission prompts and long turns.
- **Skipped is not an error.** If a guardrail blocks an alert, the tool tells Claude "Not played: <reason>" and Claude doesn't retry.

### 6.6 Bring your own key (optional upgrade)
Purpose: explain what's free forever and what a key unlocks, without making a key feel required.

**Without a key (default):** the 140 built-in clips. All 20 alerts in all 7 voices. Every guardrail and volume feature.

**With your own ElevenLabs or Sarvam key:**
- Project names ("Hello from Brand Bakery Hub.")
- Claude's own words for an alert
- Your own wording for any alert
- Any voice from your ElevenLabs account, or any of Sarvam's 37 speakers

Points to make clearly:
- Project names and Claude's own words are **off until you add a key** and it's verified. You turn them on.
- The key goes into your macOS Keychain. Heads-up never writes it to a file, a log or the page.
- You pay your provider directly, and usage is small: a project name is about 16 to 25 characters, once per voice; all 20 alerts in a new voice is about 570 characters. ElevenLabs' free plan includes 10,000 characters a month.
- A daily budget (1,000 characters per provider by default) caps everything recorded automatically.
- Each project's name is recorded once and cached, so the next alert is instant. Up to 20 new names a day.

Links: "Get an ElevenLabs key" (elevenlabs.io), "Get a Sarvam key" (sarvam.ai).

### 6.7 Privacy and safety
Short reassurance block, three columns:
- **On your Mac.** No account, no server, no telemetry. The only thing that leaves your Mac is text you send to your own voice provider.
- **Your ears.** Volume caps no setting can override. Unknown output devices get the headphone limits.
- **Your attention.** A gap between alerts, an hourly limit, quiet hours, mute for 15 minutes to 4 hours.

Location detail worth one line: home is recognised by your router's hardware address, not GPS or Location Services.

### 6.8 Install
Two tabs.

**Claude Code plugin (recommended)**
```
/plugin install heads-up --marketplace abhishek207/headsup-mcp
```
**[pending: repo public]**

**Terminal**
```
npx headsup-mcp install
```
**[pending: npm publish.]** Until then the working command is `npx github:abhishek207/headsup-mcp install`. The npm name `headsup-mcp` was free on 25 Oct 2026 (registry returned 404); reserve it before the page goes live.

What the installer does (show as a short checklist): checks Node and ffmpeg, builds the call detector, installs the plugin and allows its tool so alerts don't wait on a permission prompt, removes any older setup so alerts don't double, adds the `headsup` command.

Then: `headsup` opens the settings page. `headsup test review` plays an alert now. `headsup uninstall` removes everything and keeps your settings.

**Requirements:** macOS, Node.js 20+, Claude Code. Xcode Command Line Tools for call detection. ffmpeg (Homebrew) only for lines recorded with your key.

**Codex:** the plugin is also packaged for OpenAI Codex, but it hasn't been tested there yet. Leave Codex off the page until it is, or show it as "Codex (beta)" in the requirements only.

### 6.9 Screenshots gallery
See section 8.

### 6.10 Demo video
See section 9.1. Place it between Features and The tool, or as a modal from the hero.

### 6.11 FAQ
See section 10.

### 6.12 Credits
- "Voices made with [ElevenLabs](https://elevenlabs.io) (elevenlabs.io)": Brian, Sarah, George, Alice, Charlie. **Required, see section 11.**
- "Powered by [Sarvam](https://www.sarvam.ai)": Aditya and Priya (Sarvam Bulbul v3).
- "Heads-up is an independent project. Not affiliated with Anthropic, ElevenLabs or Sarvam."
- Open source on GitHub, MIT license **[pending]**.

### 6.13 Final CTA
"Install Heads-up" + the plugin command with a copy button, "View on GitHub" secondary. Line above: "Free, open source, and it says hello."

### 6.14 Footer
Standard Brand Bakery products footer. Link back to other Brand Bakery products.

## 7. Visual direction

The page lives inside the Brand Bakery site, so the site's header, footer, grid and type scale win. Inside the Heads-up page, use these product cues:

- **Typeface:** SF Pro (system font stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui`). No italics, nothing decorative. Tabular numbers only in number fields.
- **Light mode:** the product's liquid glass look: frosted white cards on a soft indigo, violet and cyan gradient. The owner likes this as is. Accent gradient `#5B5CF0` to `#8B5CF6`, ink `#0E1430`, amber `#B45309`.
- **Dark mode (shipped in the product, match it):** warm charcoal. Base `#110F0E`, cards `rgba(33,30,28,.72)` and `rgba(45,41,38,.86)`, ink `#F2EEEA`, secondary text `#A79F99`, accent gradient violet `#B48CFF` to rose `#F08CC4`, amber `#FBBF24`. **No blue or navy surfaces, no blue-tinted greys.** No glows and no visible edge or border lines: depth comes from layered soft black shadows only (e.g. `0 1px 2px rgba(0,0,0,.35), 0 10px 24px -10px rgba(0,0,0,.55), 0 28px 60px -28px rgba(0,0,0,.7)`). The exact tokens are in `settings.html` on main.
- **Accent:** one accent gradient per theme, used for "on" states and the primary CTA. Amber only for "silent now" style states. Don't introduce more accents.
- **Copy style:** sentence case, no all-caps labels.
- **Logo:** the "ping" mark: a gradient dot with two rings on a rounded warm charcoal tile (`#2A2523` to `#1A1615`), rings and dot in a violet, orchid, pink gradient (`#B48CFF`, `#D99BE6`, `#F7B4D2`). Use `assets/logo.svg` from main; it's an SVG, so it scales to any size. (`heads-up/logo-preview.png` in project files shows the older navy tile; don't use it.)
- **Motion:** the waveform and the ping rings are the natural motion motifs (rings pulsing outward as a line is "spoken"). Keep it subtle and respect `prefers-reduced-motion`.
- **Audio players:** custom, small, round play buttons with the waveform; never autoplay sound.

## 8. Screenshots to capture

From the settings page (`headsup` opens http://127.0.0.1:4777). Capture each in light and dark, at 2x, desktop width ~1280 px, plus 2 or 3 at phone width. Use a clean demo config (no personal network names, no real project names other than Brand Bakery ones, no keys visible).

| # | Screen | Shows | Already have |
|---|---|---|---|
| 1 | Status panel | Big state, live waveform, play test, mute buttons, recent alerts with project tags | |
| 2 | Voice section | The 7 voices with play buttons | `heads-up/page-voices.png` (check it's current) |
| 3 | Alerts list | The 20 alerts grouped, switches, pencil to edit wording | |
| 4 | Edit wording | An alert being reworded, cost shown before recording | `heads-up/page-own-words.png` |
| 5 | Project names | Per-project spoken names, preview, on/off, locked state before a key | |
| 6 | Calls and Focus, Locations | Mic/camera/Focus switches, Home saved | |
| 7 | Limits and Volume | Away time, quiet hours, gap, hourly limit, speaker and headphone caps | |
| 8 | Voice provider keys + usage | Key saved (masked), characters today and this month | |
| 9 | Add a voice | ElevenLabs library list | |
| 10 | Dark mode, full page | Warm charcoal version | `heads-up/dark-warm-charcoal.png` (mockup; recapture from the real page, now on main) |
| 11 | Terminal | `headsup status` output showing why an alert would or wouldn't play | |
| 12 | Claude Code | A session ending with the `notify_user` call and "Playing …" result | |

**[pending]** The key-locked project names UI comes with the plugin release. Capture screen 5 after that lands. Everything else, dark mode included, can be captured from main now.

## 9. Demo video and sample audio

### 9.1 Demo video (45 to 60 seconds, with sound on, captions burned in)
Storyboard:
1. (0 to 5 s) Mac on a desk, Claude Code running a long task. Caption: "Claude's working. You don't have to watch."
2. (5 to 12 s) Person walks away: kitchen, couch.
3. (12 to 20 s) Mac speaks: "Hello from Brand Bakery Hub. I need your review." Person turns, walks back.
4. (20 to 30 s) Screen: the review in Claude Code, the `notify_user` call visible.
5. (30 to 40 s) Quick cuts: typing (no alert, caption "Quiet while you type"), on a video call ("Quiet on calls"), AirPods in, a soft alert ("Safe on headphones").
6. (40 to 50 s) Settings page: switch a voice, play British female.
7. (50 to 60 s) Install command, logo, "Heads-up. Free for Claude Code on Mac."

Also make a 6 to 10 second silent loop of beat 3 (waveform + caption) for the hero, and a 15 second vertical cut for social.

### 9.2 Sample audio files
All built-in clips are in the repo at `voices/<voice>/<status>.mp3` (mono, -16 LUFS, "Hello." + 0.6 s pause + the line). No new recording is needed for these.

**Voice row (same line, every voice):** `review.mp3` from each of `american-male` (Brian, default), `american-female` (Sarah), `british-male` (George), `british-female` (Alice), `australian-male` (Charlie), `indian-male` (Aditya), `indian-female` (Priya).

**Alert row (default voice, american-male):** `completed.mp3`, `approval.mp3`, `blocked.mp3`, `tests_passed.mp3`, `deploy_failed.mp3`, `long_task.mp3`.

**Key features (need recording, owner's go-ahead before spending credits):**
- Project name: "Hello from Brand Bakery Hub. I need your review." (Brian). About 28 characters.
- Claude's own words: "Hello from Brand Bakery Hub. The migration ran, but two tables need your review." (Brian). About 55 characters for the message part.

Label each player with the voice name and accent, and the line as text underneath (accessibility, and people browsing without sound).

## 10. FAQ

**Is it free?**
Yes, completely, and it stays that way. There's no paid tier. The 140 built-in clips need no account or key. Features that record new audio use your own ElevenLabs or Sarvam key, billed by them to you.

**Does it work on Windows or Linux?**
Not yet. It's macOS only for now. A Windows version is planned.

**Does it work with Codex, Cursor or other agents?**
It's built for Claude Code. A Codex version is packaged but still being tested. Any MCP client can call `notify_user`, but the automatic hooks are Claude Code's.

**Will it talk over my meetings?**
No. It stays silent while your mic or camera is in use, while a Focus mode is on, and during quiet hours. It also skips alerts if you've touched the keyboard or mouse in the last minute, because you're already there.

**Will it blast my AirPods?**
No. Headphones are capped at 50% and speakers at 90%, and no setting can go past that. If your Mac is muted it turns up just for the alert, then puts the volume back.

**Does anything leave my Mac?**
Only if you add a voice key: then the short line being recorded (a project name, or Claude's sentence) goes to your provider. No telemetry, no Heads-up account. Claude is told to keep code, paths and secrets out of spoken lines.

**Where is my API key stored?**
In the macOS Keychain. It's never written to a config file or log, and the settings page never shows it back.

**How much does a key cost me to use?**
Very little. A project name is 16 to 25 characters, recorded once per voice. A daily budget caps automatic recording at 1,000 characters per provider by default. ElevenLabs' free plan includes 10,000 characters a month.

**What if Claude forgets to call it?**
Hooks cover the important cases: permission prompts, and any turn that runs longer than 2 minutes.

**Can I change what it says?**
Yes, with a key: edit any alert's wording on the settings page, add voices from your ElevenLabs account or Sarvam's 37 speakers, or let Claude say a short line of its own.

**How do I turn it off?**
`headsup off`, or `headsup mute 30` for half an hour. `headsup uninstall` removes it completely.

**Who made it?**
Brand Bakery. Voices made with ElevenLabs (elevenlabs.io). Powered by Sarvam.

## 11. Credits: ElevenLabs and Sarvam (required)

The five ElevenLabs voices were generated on the ElevenLabs free plan. ElevenLabs' terms for free-plan content: it may only be used non-commercially, and when you publish it you must credit ElevenLabs with "elevenlabs.io" ([ElevenLabs help: Can I publish the content I generate?](https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform)). So:

- **Owner decision (25 Oct 2026): Heads-up is free, with no paid tier, and keeps the free-plan clips.** No regeneration on a paid plan.
- The page must carry a visible, linked credit: **"Voices made with ElevenLabs (elevenlabs.io)"** in three places: under the hero, next to the sample audio, and in Credits. The footer of the product page should repeat it.
- Also show **"Powered by Sarvam"** (linked to sarvam.ai) everywhere the ElevenLabs credit appears. Sarvam recorded the two Indian voices, Aditya and Priya (Bulbul v3). Its terms don't require a credit; the owner wants it anyway.
- Keep the page free of anything that reads as commercial use of the clips: no pricing table, no "pro" upsell, no paid bundle that includes Heads-up.
- The README and the settings page should carry the same two credits, so the clips are credited wherever they ship.
- Don't use the ElevenLabs logo unless their brand guidelines allow it; a text credit is enough.

## 12. SEO

- **Title tag:** Heads-up: spoken alerts for Claude Code on Mac | Brand Bakery
- **Meta description (≈155 chars):** Heads-up speaks up when Claude Code finishes or needs you. Free Mac plugin with 7 voices, smart quiet modes and ear-safe volume. Install in one command.
- **URL:** `/products/heads-up` (follow the site's product URL pattern).
- **H1:** the chosen headline. One H1 only.
- **Primary keywords:** Claude Code notifications, Claude Code voice alert, Claude Code MCP server, Claude Code plugin.
- **Secondary:** MCP notify tool, Claude Code sound when done, AI agent alerts Mac, text to speech alerts for developers, ElevenLabs MCP.
- **Structured data:** `SoftwareApplication` (name Heads-up, operatingSystem macOS, applicationCategory DeveloperApplication, offers price 0, license MIT once added), plus `FAQPage` for section 10 and `VideoObject` for the demo.
- **Open Graph / Twitter card:** 1200×630 image: logo, headline, waveform, "Hello from Brand Bakery Hub. I need your review."
- **Alt text** on every screenshot describing what it shows; transcripts under every audio player.
- Link from the GitHub README to the page and back.

## 13. CTAs

| Where | Primary | Secondary |
|---|---|---|
| Hero | Install for Claude Code | Hear it |
| After features | Install for Claude Code | View on GitHub |
| BYO key section | (none) | Get an ElevenLabs key / Get a Sarvam key |
| Install section | Copy command | Read the README |
| Final | Install Heads-up | View on GitHub |

Copy buttons should show "Copied" for a second. Track clicks on install copy, "Hear it" and GitHub (if the site already has analytics; don't add a new tracker just for this).

## 14. Accessibility

- Every audio sample has its line as visible text.
- Play buttons are real buttons with labels ("Play Brian, American male: I need your review").
- No autoplaying sound. Video starts muted with captions.
- Contrast passes WCAG AA in both themes, glass cards included.
- Respect `prefers-reduced-motion` for the waveform and ring animations.

## 15. Launch checklist (blockers for the page)

| Item | Status | Owner |
|---|---|---|
| Repo public | pending | Abhishek |
| MIT `LICENSE` file + `package.json` license field | agreed, not done | Abhishek |
| Publish to npm as `headsup-mcp` (name free on 25 Oct 2026) | pending, needs go-ahead | Abhishek |
| Plugin 1.5 merged to main and tested from a clean Mac | pending | Heads-up project |
| Warm charcoal dark mode and logo tile | done (on main) | Heads-up project |
| Key-locked project names on the settings page | pending (plugin release) | Heads-up project |
| Screenshots (section 8) | can start now; screen 5 after the item above | Heads-up project |
| Two key-feature sample clips (section 9.2) | needs go-ahead to spend ~85 characters | Heads-up project |
| Demo video | to plan | Brand Bakery Hub |
| "Voices made with ElevenLabs (elevenlabs.io)" and "Powered by Sarvam" on page, README and settings page | page: in this brief; README and settings page: to do | Brand Bakery Hub / Heads-up project |

## 16. Facts sheet (copy-safe numbers)

- 20 alerts, 7 voices, 140 built-in clips
- Voices: Brian (American male, default), Sarah (American female), George (British male), Alice (British female), Charlie (Australian male), Aditya (Indian male), Priya (Indian female)
- Away detection: silent if keyboard or mouse used in the last 60 seconds (adjustable)
- Long-turn hook: alerts after turns of 2 minutes or more (adjustable)
- Volume hard caps: headphones 50%, speakers 90%
- Daily recording budget: 1,000 characters per provider (adjustable)
- New project names: up to 20 a day
- Settings page: local only, http://127.0.0.1:4777
- Requirements: macOS, Node.js 20+, Claude Code
- Dependencies: none (plain Node, one small Swift helper)
- License: MIT **[pending]**

Don't claim on the page: Windows/Linux support, tested Codex support, "never miss an alert", any user counts or ratings.
