# Heads-up: product landing page brief

*For the Brand Bakery Hub project. Version 2, 2 November 2026. Product version: 1.7.1 (on npm and the official MCP registry).*

This brief has everything needed to design, write and build the Heads-up product page inside the Brand Bakery products site. The page itself is built in Brand Bakery Hub. Facts here come from release 1.7.0 of the Heads-up repo (`abhishek207/headsup-mcp`), its README and the website docs (`heads-up/docs/WEBSITE_DOCS.md`, which go deeper on every feature).

**What changed since version 1 of this brief (25 October):** the repo is public under GPL-3.0-only (not MIT), Heads-up is on npm and the MCP registry, and Product Hunt is live. 1.6.0 added a free voice that runs on your computer, alerts that name the chat, a Stop button, and alerts that stop when the mic comes on. 1.7.0 added Linux and Windows. The "stay quiet while you type" check now ships off. Every **[pending]** item from version 1 is done; the launch checklist in section 15 is what's left.

---

## 1. One-line summary

Heads-up speaks a short line on your computer when Claude Code finishes a task or needs you, so you can walk away from the keyboard and still know which chat needs you, and why.

> "Hello from Brand Bakery Hub. Thread: Billing schema. The migration ran, but two tables need your review."

## 2. The problem it solves

Claude Code works for minutes at a time, then stops and waits: for a review, an approval, an answer. If you've gone to make tea, it just sits there. Screen notifications don't help when you aren't looking at the screen, and with five sessions open, "something needs you" isn't enough anyway. Heads-up speaks out loud, says which chat and what it needs, and stays quiet when you're on a call, in Focus or away from home.

## 3. Audience

**Primary:** developers and builders who run Claude Code for long tasks (agents, refactors, test runs, deploys) and step away while it works. Mac first; Linux and Windows users now too.

**Secondary:**
- People running several Claude sessions at once who need to know *which chat* is calling.
- Non-developers using Claude Code for docs, design or research work who leave it running.
- Indian users who want an Indian-accent voice (Aditya and Priya via Sarvam, or the local voice's Alpha and Omega).
- Privacy-minded users who want speech without sending text anywhere (the local voice).

**What they care about:** not babysitting the terminal; not getting spammed; not having their ears blasted through AirPods; nothing leaking off their machine; no paid key needed; zero setup pain.

## 4. Positioning

**Category:** voice alerts for AI coding agents (an MCP server and plugin for Claude Code).

**Positioning statement:** For people who leave Claude Code running, Heads-up is the voice alert that tells you, out loud, which chat needs you and exactly why. Unlike desktop notifications, you hear it from another room, and unlike a simple beep, it tells you what Claude needs before you sit down.

**Proof points (all true in 1.7.0):**
- A free voice that runs on your computer: Kokoro-82M, 12 English voices, no key, no account, no daily limit. Downloaded only when you ask, and checked against pinned checksums.
- Alerts that name the chat ("Thread: Fix Safari export button") and the project, and say what Claude needs in its own words.
- 20 alerts, 7 built-in voices, 140 clips that work with no download and no key.
- Polite by default: silent on a call (mic or camera in use), in Focus or Do Not Disturb, in quiet hours, or (optional) off your home network. Stops mid-sentence if the mic comes on, and there's a Stop button.
- Ear-safe volume: never turns speakers up past 90%, keeps headphones at 50% or lower, and puts the volume back after each alert.
- Automatic alerts through Claude Code hooks, so permission prompts and long tasks are announced even if Claude forgets to call the tool.
- Local only: one small Node server, no npm dependencies, no telemetry. Keys stay in the system key store.
- Free, for everyone, for good. No paid tier. Open source, GPL-3.0.
- macOS, Linux, and an early Windows build (see platform rules below).

**Platform rules (use these exact framings, everywhere):**
- **macOS:** the everyday platform. No caveat needed.
- **Linux:** "tested on PipeWire with GNOME; other desktops best effort".
- **Windows:** "early". It has never run on a real PC. Never write "supported" or "tested" for Windows without that note. A small "(early)" next to the Windows label is enough on the page.

**Brand voice for the page:** friendly, plain, a bit playful (it's a voice that says hello). Short sentences. First person where Heads-up "speaks". Sentence case everywhere, no all-caps labels.

## 5. Messaging

### Headline options (pick one)
1. **Claude needs you. Now you'll hear it.**
2. **Step away. Heads-up will call you back.**
3. **Spoken alerts for Claude Code.**
4. **Hear which chat needs you, and why.**

Recommended: option 1 as the H1 (it's on every launch asset already), option 3 as the SEO title.

### Subheadline
A small, free plugin that speaks up when Claude Code finishes a task, needs your review or hits a wall. It says which chat and what it needs, in a free voice that runs on your computer. Quiet when you're busy. Gentle on your ears.

### Supporting lines (for sections, social, the store listing)
- "Hello from Kosh. Thread: Fix Safari export button. I need your review."
- Hear it from the kitchen.
- It knows when to stay quiet.
- Which chat? It tells you.
- A free voice on your computer. Or your own key. Or neither.
- One command to install. One to remove.

### Words to avoid
"Revolutionary", "AI-powered" as a headline, "never miss a thing" (it deliberately skips alerts), "speakers never above 90%" (say "never turns speakers up past 90%"), "quiet while you type" as a default (it's an opt-in), Windows "supported" or "tested", anything about Codex support, anything about the "Instructions for agents" box (on main, not released yet).

## 6. Page structure

Order top to bottom. Each section lists purpose, content and assets.

### 6.1 Hero
- Ping logo + "Heads-up" wordmark, small "by Brand Bakery" tag.
- H1, subheadline.
- **Primary CTA:** "Install for Claude Code" (scrolls to Install, or copies the command).
- **Secondary CTA:** "Hear it" (plays the sample clip inline).
- A visual of the line being spoken: an animated waveform with the caption "Hello from Brand Bakery Hub. I need your review." The settings page already draws a live waveform with a playhead; reuse that look. `launch/images/ph-gallery-1-hero.png` shows the composition.
- Small trust row under the CTAs: "Free · Open source · Mac, Linux, Windows (early) · Claude Code".
- Credit line directly under the trust row, small: "Voices by ElevenLabs (elevenlabs.io) · Powered by Sarvam".

### 6.2 How it works (3 steps)
1. **Claude stops.** It finished, needs a review, or hit an error.
2. **Heads-up checks the room.** On a call? In Focus? At home? Quiet hours? Has it already spoken a moment ago?
3. **Your computer speaks.** "Hello from <your project>. Thread: <your chat>. I need your review." Volume comes up just enough, then goes back.

Asset: simple 3-panel illustration or a short looping animation.

### 6.3 Listen: sample audio
Two rows of play buttons.

- **Built-in voices:** one per voice, all saying the same line so the voice is the only difference.
- **Free local voice:** the same line from a few of the 12 local voices, plus one long line showing what Claude can say for free.

See section 9.2 for the exact files. Every one already exists; nothing needs recording.

### 6.4 The free local voice (new section)
This is the headline feature of the 1.6 and 1.7 releases. Give it its own band between Listen and Features.

- **Heading:** "A free voice that runs on your computer."
- **Copy:** Download it once and Claude can say everything it needs: which chat, what happened, which decision and the options. No key, no account, no daily limit. It loads, speaks and quits, so nothing sits in memory between alerts.
- **Facts row:** 12 voices (American, British, Indian) · about 360 MB, only when you ask · about 4 s per new line on an M4 MacBook Air · lines it has made before play instantly.
- **Small print:** Kokoro-82M by hexgrad, run with sherpa-onnx. Every file is checked against a pinned checksum. A smaller 140 MB model is there too, with a rougher sound.
- **Asset:** a settings page capture of the Local voice section (see section 8, screen 5).

### 6.5 Features
Grid of cards, one icon each:

| Feature | Copy |
|---|---|
| Free local voice | 12 voices that run on your computer. No key, no limit. |
| Which chat | Alerts open with the chat's title, so you know which window to go back to. |
| Claude's own words | When a fixed line isn't enough, Claude says exactly what it needs, with the options. Free with the local voice, or with your key. |
| Project names | "Hello from Brand Bakery Hub." Recorded once per project, then cached. |
| 20 alerts, 7 voices | Done, review, approval, question, stuck, error, tests, deploys, PR ready, usage limit and more, in American, British, Australian and Indian voices. Built in, no key. |
| Stays quiet | Skips alerts on a call, in Focus or Do Not Disturb, in quiet hours, or away from home. |
| Stop anytime | A Stop button and `headsup stop`. It also stops by itself when your mic or camera comes on. |
| Ear-safe volume | Raises a muted computer for the alert only, then restores it. Never turns speakers up past 90%; headphones stay at 50% or lower. |
| Automatic alerts | Hooks announce permission prompts and long turns even if Claude doesn't call the tool. Background sessions never trigger them. |
| Settings page | A local page to pick voices, download the local voice, switch alerts, edit wording, set limits and see usage. |
| Your own key, if you want | ElevenLabs or Sarvam voices with your own key, with a daily budget so it never runs up a bill. |
| Private by design | Runs on your computer. No account, no telemetry. Keys live in your system's key store and never touch a file. |
| Mac, Linux, Windows | macOS every day; Linux tested on PipeWire with GNOME; Windows early. |
| One-command setup | Install as a Claude Code plugin, or with one terminal command. Uninstall the same way. |

### 6.6 The tool (for the technical reader)
A compact card that shows what Claude actually calls:

```
notify_user {
  status:  "review",          // one of 20
  message: "The migration ran, but two tables need your review. Roll back or keep going?",  // optional
  folder:  "/Users/you/dev/billing",   // optional, names the right project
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
- **Other MCP clients.** `npx -y headsup-mcp serve` runs the server on its own.

### 6.7 Free, or bring your own key
Purpose: explain what's free and what a key adds, without making a key feel required. With the local voice, a key is now optional for everything.

**Free, with no download:** the 140 built-in clips. All 20 alerts in all 7 voices. Every guardrail and volume feature.

**Free, with the local voice:** project names, the chat's title on every alert, Claude's own words (up to 2,000 characters a line), your own wording, 12 more voices. No limit.

**With your own ElevenLabs or Sarvam key:**
- Everything the local voice does, in your provider's voices
- Any voice from your ElevenLabs account, or any of Sarvam's 37 speakers

Points to make clearly:
- Project names and Claude's own words are **off until you have the local voice or a key**. You turn them on.
- Keys go into your system's key store (macOS Keychain, your Linux keyring, Windows Credential Manager). Heads-up never writes them to a file, a log or the page.
- With a key you pay your provider directly, and usage is small: a project name is about 20 characters once per voice; all 20 alerts in a new voice is about 570 characters. A daily budget (1,000 characters per provider by default) caps everything recorded automatically, and new project names are capped at 20 a day.

Links: "Get an ElevenLabs key" (elevenlabs.io), "Get a Sarvam key" (sarvam.ai).

### 6.8 Privacy and safety
Short reassurance block, three columns:
- **On your computer.** No account, no server, no telemetry. The local voice speaks without sending anything. The only thing that ever leaves is text you send to your own voice provider, if you add a key.
- **Your ears.** Volume caps no setting can override. Unknown output devices get the headphone limits.
- **Your attention.** A gap between alerts, an hourly limit, quiet hours, mute for 15 minutes to 4 hours, and Stop.

Location detail worth one line: home is recognised by your router's hardware address, not GPS or location services.

### 6.9 Install
Two tabs.

**Terminal (recommended, the full setup)**
```
npx headsup-mcp install
```

**Claude Code plugin**
```
/plugin install heads-up --marketplace abhishek207/headsup-mcp
```
Note under it: the plugin-only install skips the call detector, the permission rule and the `headsup` command; the terminal command adds them.

What the installer does (show as a short checklist): checks Node and ffmpeg (and on Linux, the sound, call and keyring tools), builds the helper your system needs, installs the plugin and allows its tool so alerts don't wait on a permission prompt, removes any older setup so alerts don't double, adds the `headsup` command.

Then: `headsup` opens the settings page. `headsup test review` plays an alert now. `headsup local install` gets the free voice. `headsup stop` stops one mid-sentence. `headsup uninstall` removes everything and keeps your settings.

**Requirements:** Node.js 20+, Claude Code, and macOS, Linux or Windows 10/11 (early). ffmpeg for the local voice or a key. On a Mac, Xcode Command Line Tools for call detection.

**Platforms table** (small, under the requirements):

| | macOS | Linux | Windows |
|---|---|---|---|
| Status | everyday | tested on PipeWire + GNOME | early, not yet run on a real PC |
| Calls | ✓ | PipeWire or PulseAudio | ✓ |
| Focus / Do Not Disturb | Focus modes | GNOME, KDE, Xfce, dunst, SwayNC, mako | Do not disturb |
| Local voice | Apple silicon and Intel | x64 and arm64 | x64 |

**Codex:** leave it off the page.

### 6.10 Screenshots gallery
See section 8.

### 6.11 Demo video
See section 9.1. Place it between Features and The tool, or as a modal from the hero.

### 6.12 FAQ
See section 10.

### 6.13 Credits
- "Voices made with [ElevenLabs](https://elevenlabs.io) (elevenlabs.io)": Brian, Sarah, George, Alice, Charlie. **Required, see section 11.**
- "Powered by [Sarvam](https://www.sarvam.ai)": Aditya and Priya (Sarvam Bulbul v3).
- "Local voice: [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad, run with [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)." Downloaded on demand, not shipped with Heads-up.
- "Heads-up is an independent project. Not affiliated with Anthropic, ElevenLabs, Sarvam or hexgrad."
- Open source on [GitHub](https://github.com/abhishek207/headsup-mcp), GPL-3.0-only.

### 6.14 Final CTA
"Install Heads-up" + the terminal command with a copy button, "View on GitHub" secondary. Line above: "Free, open source, and it says hello."

### 6.15 Footer
Standard Brand Bakery products footer. Link back to other Brand Bakery products.

## 7. Visual direction

The page lives inside the Brand Bakery site, so the site's header, footer, grid and type scale win. Inside the Heads-up page, use these product cues:

- **Typeface:** SF Pro (system font stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui`). On Linux and Windows visitors get their system font through the same stack, which is fine. No italics, nothing decorative. Tabular numbers only in number fields.
- **Light mode:** the product's liquid glass look: frosted white cards on a soft indigo, violet and cyan gradient. Accent gradient `#5B5CF0` to `#8B5CF6`, ink `#0E1430`, amber `#B45309`.
- **Dark mode (shipped in the product, match it):** warm charcoal. Base `#110F0E`, cards `rgba(33,30,28,.72)` and `rgba(45,41,38,.86)`, ink `#F2EEEA`, secondary text `#A79F99`, accent gradient violet `#B48CFF` to rose `#F08CC4`, amber `#FBBF24`. **No blue or navy surfaces, no blue-tinted greys.** No glows and no visible edge or border lines: depth comes from layered soft black shadows only (e.g. `0 1px 2px rgba(0,0,0,.35), 0 10px 24px -10px rgba(0,0,0,.55), 0 28px 60px -28px rgba(0,0,0,.7)`). The exact tokens are in `settings.html` on main.
- **Accent:** one accent gradient per theme, used for "on" states and the primary CTA. Amber only for "silent now" style states. Don't introduce more accents.
- **Copy style:** sentence case, no all-caps labels.
- **Logo:** the "ping" mark: a gradient dot with two rings on a rounded warm charcoal tile (`#2A2523` to `#1A1615`), rings and dot in a violet, orchid, pink gradient (`#B48CFF`, `#D99BE6`, `#F7B4D2`). Use `assets/logo.svg` from main.
- **Motion:** the waveform and the ping rings are the natural motion motifs (rings pulsing outward as a line is "spoken"). Keep it subtle and respect `prefers-reduced-motion`.
- **Audio players:** custom, small, round play buttons with the waveform; never autoplay sound.
- **Reference renders:** `launch/images/` holds the hero, social card and gallery in this exact style, re-rendered for 1.7.0.

## 8. Screenshots to capture

From the settings page (`headsup` opens http://127.0.0.1:4777). Capture each in light and dark, at 2x, desktop width ~1280 px, plus 2 or 3 at phone width. Use a clean demo config (no personal network names, no real project names other than Brand Bakery ones, no keys visible). Capture on the Mac, so the page says "On this Mac" and "Focus".

| # | Screen | Shows | Already have |
|---|---|---|---|
| 1 | Status panel | Big state, live waveform, Play test (and Stop while speaking), mute buttons, recent alerts with project tags and a long line | |
| 2 | Voice section | The 7 voices plus a local voice selected | `heads-up/page-voices.png` (pre-local voice; recapture) |
| 3 | Alerts list | The 20 alerts grouped, switches, pencil to edit wording | |
| 4 | Edit wording | An alert being reworded | `heads-up/page-own-words.png` |
| 5 | Local voice | Both models with samples, the downloaded model, what a line took, speed and longest line | `heads-up/local-voice/preview2/5-full-ready-light.png` and `-dark.png` (check they match 1.7.0) |
| 6 | Project names | Per-project spoken names, preview, on/off | |
| 7 | Calls and Focus, Locations | Mic/camera/Focus switches, Home saved | |
| 8 | Limits and Volume | Away (off), quiet hours, gap, hourly limit, speaker and headphone caps | |
| 9 | Voice provider keys + usage | Key saved (masked), characters today and this month | |
| 10 | Add a voice | The local voices, then the ElevenLabs library | `heads-up/local-voice/preview/local-library-light.png` |
| 11 | Terminal | `headsup status` output showing `Local: ready (full), 12 voices` | |
| 12 | Claude Code | A session ending with the `notify_user` call and "Playing …" result | |

## 9. Demo video and sample audio

### 9.1 Demo video
The 30 s launch video is done: `launch/video/heads-up-launch.mp4` (1080p, captions burned in, real clips). Its quiet scene and end card still say Mac, which stays true for Mac users. Use it as is. If Brand Bakery Hub cuts a new one later, add one beat for the local voice: the settings page Download button, then a long line spoken in Michael ("Hello from Brand Bakery Hub. Thread: Billing schema. The migration ran, but two tables need your review. Should I roll back or keep going?").

### 9.2 Sample audio files
No new recording is needed for any of these.

**Built-in voice row (same line, every voice):** in the repo at `voices/<voice>/review.mp3` (mono, -16 LUFS, "Hello." + 0.6 s pause + the line), for `american-male` (Brian, default), `american-female` (Sarah), `british-male` (George), `british-female` (Alice), `australian-male` (Charlie), `indian-male` (Aditya), `indian-female` (Priya).

**Alert row (default voice, american-male):** `completed.mp3`, `approval.mp3`, `blocked.mp3`, `tests_passed.mp3`, `deploy_failed.mp3`, `long_task.mp3`.

**Local voice row:** in the repo at `assets/local-samples/voices/<id>.mp3`, one per local voice, all from the full model. Suggested four: `am_michael` (Michael, American male), `af_heart` (Heart, American female), `bf_emma` (Emma, British female), `hm_omega` (Omega, Indian male). `assets/local-samples/full.mp3` and `small.mp3` compare the two models on the same line.

**Key-feature line:** `launch/source/audio/e_key.wav` (Brian: "Hello from Brand Bakery Hub. The migration ran, but two tables need your review."), already made for the launch video. Export to MP3 for the page.

Label each player with the voice name and accent, and the line as text underneath (accessibility, and people browsing without sound).

## 10. FAQ

**Is it free?**
Yes, completely, and it stays that way. There's no paid tier. The built-in clips and the local voice need no account or key. If you'd rather use ElevenLabs or Sarvam voices, your own key is billed by them to you.

**Does it work on Windows or Linux?**
Yes, since 1.7. Linux is tested on PipeWire with GNOME; other desktops are best effort. Windows is early: it hasn't run on a real PC yet, so we'd love to hear how it goes.

**What's the local voice?**
A free speech model (Kokoro) that runs on your computer. It's what lets Claude say which chat and exactly what it needs, at no cost. About a 360 MB download, only when you ask.

**Will it slow my computer down?**
Only for a few seconds while it makes a new line. Then it quits and frees the memory. Nothing runs between alerts.

**Does it work with Cursor or other agents?**
It's built for Claude Code. Any MCP client can run the server and call `notify_user`, but the automatic hooks are Claude Code's.

**Will it talk over my meetings?**
No. It stays silent while your mic or camera is in use, while Focus or Do Not Disturb is on, and during quiet hours. If a call starts mid-sentence, it stops.

**Will it blast my AirPods?**
No. Headphones stay at 50% or lower, and it never turns speakers up past 90%. No setting can go past that. If your computer is muted it turns up just for the alert, then puts the volume back.

**Does anything leave my computer?**
Not with the built-in clips or the local voice. If you add a voice key, the short line being recorded goes to your provider. No telemetry, no Heads-up account.

**Where is my API key stored?**
In your system's key store: the macOS Keychain, your Linux keyring, or Windows Credential Manager. Never in a file or log, and the settings page never shows it back.

**What if Claude forgets to call it?**
Hooks cover the important cases: permission prompts, and any turn that runs longer than 2 minutes.

**Can I change what it says?**
Yes, with the local voice or a key: edit any alert's wording, add voices, or let Claude speak a line of its own.

**How do I turn it off?**
`headsup stop` for the one that's speaking, `headsup mute 30` for half an hour, `headsup off` until you turn it on. `headsup uninstall` removes it completely.

**Who made it?**
Brand Bakery. Voices made with ElevenLabs (elevenlabs.io). Powered by Sarvam. Local voice by Kokoro.

## 11. Credits: ElevenLabs and Sarvam (required)

The five ElevenLabs voices were generated on the ElevenLabs free plan. ElevenLabs' terms for free-plan content: it may only be used non-commercially, and when you publish it you must credit ElevenLabs with "elevenlabs.io" ([ElevenLabs help: Can I publish the content I generate?](https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform)). So:

- **Owner decision (25 Oct 2026): Heads-up is free, with no paid tier, and keeps the free-plan clips.** No regeneration on a paid plan.
- The page must carry a visible, linked credit: **"Voices made with ElevenLabs (elevenlabs.io)"** in three places: under the hero, next to the sample audio, and in Credits. The footer of the product page should repeat it.
- Also show **"Powered by Sarvam"** (linked to sarvam.ai) everywhere the ElevenLabs credit appears.
- Credit Kokoro and sherpa-onnx in the Credits section and next to the local voice samples. Both are Apache-2.0; a text credit with links is enough.
- Keep the page free of anything that reads as commercial use of the clips: no pricing table, no "pro" upsell, no paid bundle that includes Heads-up.
- The README and the settings page already carry the same credits.
- Don't use the ElevenLabs logo unless their brand guidelines allow it; a text credit is enough.

## 12. SEO

- **Title tag:** Heads-up: spoken alerts for Claude Code | Brand Bakery
- **Meta description (≈155 chars):** Heads-up says which Claude Code chat needs you and why, in a free voice on your computer. Quiet on calls, ear-safe volume. Mac, Linux, early Windows.
- **URL:** `/products/heads-up` (follow the site's product URL pattern).
- **H1:** the chosen headline. One H1 only.
- **Primary keywords:** Claude Code notifications, Claude Code voice alert, Claude Code MCP server, Claude Code plugin.
- **Secondary:** MCP notify tool, Claude Code sound when done, AI agent alerts, local text to speech, Kokoro TTS, Claude Code Linux notifications, ElevenLabs MCP.
- **Structured data:** `SoftwareApplication` (name Heads-up, operatingSystem "macOS, Linux, Windows", applicationCategory DeveloperApplication, offers price 0, license GPL-3.0-only), plus `FAQPage` for section 10 and `VideoObject` for the demo.
- **Open Graph / Twitter card:** use `launch/images/og-1200x630.png` (re-rendered for 1.7.0).
- **Alt text** on every screenshot describing what it shows; transcripts under every audio player.
- Link from the GitHub README to the page and back.

## 13. CTAs

| Where | Primary | Secondary |
|---|---|---|
| Hero | Install for Claude Code | Hear it |
| Local voice band | Install for Claude Code | Hear the local voices |
| After features | Install for Claude Code | View on GitHub |
| Free or your key | (none) | Get an ElevenLabs key / Get a Sarvam key |
| Install section | Copy command | Read the docs |
| Final | Install Heads-up | View on GitHub |

Copy buttons should show "Copied" for a second. Track clicks on install copy, "Hear it" and GitHub (if the site already has analytics; don't add a new tracker just for this).

## 14. Accessibility

- Every audio sample has its line as visible text.
- Play buttons are real buttons with labels ("Play Brian, American male: I need your review").
- No autoplaying sound. Video starts muted with captions.
- Contrast passes WCAG AA in both themes, glass cards included.
- Respect `prefers-reduced-motion` for the waveform and ring animations.

## 15. Launch checklist (what's left for the page)

| Item | Status | Owner |
|---|---|---|
| Repo public, GPL-3.0 license | done | |
| On npm as `headsup-mcp` (1.7.0) and on the official MCP registry | done | |
| Product Hunt listing | live; 1.7.0 edits ready in `launch/copy/product-hunt.md` | Abhishek |
| Launch images re-rendered for 1.7.0 | done (`launch/images/`) | |
| Screenshots (section 8) | to capture on the Mac from 1.7.0 | Heads-up project |
| Local voice samples | done (in the repo, `assets/local-samples/`) | |
| Docs pages | ready (`heads-up/docs/WEBSITE_DOCS.md`, checked against 1.7.0) | Brand Bakery Hub |
| Credits on page, README and settings page | README and settings page done; page in this brief | Brand Bakery Hub |
| A real Windows test | not done; until then Windows stays "early" on the page | Abhishek |

## 16. Facts sheet (copy-safe numbers)

- 20 alerts, 7 built-in voices, 140 built-in clips
- Built-in voices: Brian (American male, default), Sarah (American female), George (British male), Alice (British female), Charlie (Australian male), Aditya (Indian male), Priya (Indian female)
- Local voice: Kokoro-82M via sherpa-onnx, 12 voices (6 American, 4 British, 2 Indian); full model about 360 MB download / 420 MB on disk, smaller model about 140 / 210 MB; about 4 s and 730 MB of memory per new line on an M4 MacBook Air, freed after; speed 0.7× to 1.5×; up to 2,000 characters a line (1,000 default)
- Platforms: macOS (Apple silicon and Intel); Linux, tested on PipeWire with GNOME; Windows 10/11, early
- Away detection: off by default; when on, silent if keyboard or mouse used in the last 60 seconds (adjustable)
- Long-turn hook: alerts after turns of 2 minutes or more (adjustable)
- Volume: never turns speakers up past 90%; headphones 50% or lower
- With a key: daily recording budget 1,000 characters per provider (adjustable); up to 20 new project names a day. The local voice has neither limit.
- Settings page: local only, http://127.0.0.1:4777
- Requirements: Node.js 20+, Claude Code; ffmpeg for the local voice or a key
- Dependencies: none (plain Node, a small Swift helper on macOS, a small C# helper on Windows)
- License: GPL-3.0-only (built-in clips under their own terms)

Don't claim on the page: Windows "supported" or "tested", every Linux desktop, tested Codex support, "never miss an alert", "speakers never above 90%", any user counts or ratings.
