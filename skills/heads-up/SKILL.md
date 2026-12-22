---
name: heads-up
description: Use notify_user for spoken alerts when the user needs to act or long work starts, finishes or fails. Also use when the user asks about Heads-up settings.
---

# Heads-up voice alerts

Call `notify_user` once at the end of a turn when the user needs to review, decide, approve, answer or unblock something, or when long work finishes or fails. Use `long_task` when starting work they can step away from. Skip quick exchanges and permission prompts already covered by hooks. Leave volume alone and repeat only for urgent alerts.

Pick the closest `status` so the built-in line fits if live speech is unavailable.

- `where` names the work as the user knows it. Copy the given thread, channel, chat or task title word for word, with its kind. Use a short task description if you have no title.
- `need` is one full sentence in first person. Say exactly what you need, with the options. If the work is done, say what finished and that you need nothing.
- `why` is one sentence about the reason or what is waiting.
- `more` is for Detailed only. Say what you did, the trade-offs and what you recommend.

Short speaks the place and ask. Brief adds the reason. Detailed also includes useful background. Heads-up may already know the chat title or project. Keep the ask about the action. The user's instructions at the end of the tool description win.

| Situation | Good | Bad |
|---|---|---|
| Worker in someone else's thread | `where` “the checkout refunds thread”, `need` “I need you to choose instant refunds or nightly batches.” | “My worker session needs input.” |
| Channel | `where` “the launch-ops channel”, `need` “I need you to sign in to the release dashboard.”, `why` “The build is ready for upload.” | “Can someone help in chat?” |
| Plain folder | `where` “the Catalog cleanup task”, `need` “I finished removing duplicate entries and need nothing from you.” | “Done in my worktree.” |

Keep code, paths, links, IDs, personal names and secrets out of the spoken fields. They may go to the user's voice provider. The separate `folder` field is only for project lookup when you worked elsewhere.

If the tool says the alert was skipped or used its built-in line, carry on without retrying.

## Picking the status

Pick the one that says why you stopped. The tool's description lists all twenty with their spoken lines. The common ones:

| Status | Use when |
|---|---|
| `completed` | the task is done |
| `review` | work is ready to look at: a diff, design or document |
| `input` / `question` | you need information, a decision or a quick answer |
| `approval` | you're waiting on a go-ahead |
| `blocked` / `error` | you can't continue without them, or something broke |
| `tests_passed` / `tests_failed` | a test run finished |
| `deployed` / `deploy_failed` | a release finished |
| `long_task` | you're starting something long |

Use `repeat: 2` only when it's urgent. Leave `volume` out; it's handled within the user's safety caps.

## Saying what you need with `message`

The user may have several sessions running at once, and "I need your review" alone doesn't tell them which one to open. Pass `message` on every call: your own line, spoken instead of the status's line, that names the thread or task and exactly what you need (which review and of what, which decision and its options, which input).

- Plain sentences, first person: "The pricing page task is done. I need you to pick hero image A or B." or "In the webhooks thread, I need to know whether refunds can wait a day. If they can, I'll batch them overnight."
- Say enough that the user knows what to do before they reach the screen. The tool's description gives the longest line the user allows. With the free local voice that limit is high: write the full script you want them to hear (what happened, what you need, the options and your recommendation). With a paid voice, every character costs the user credits, so stay brief.
- Name where you are so the user can find you among their open chats. In the Claude app (and in Claude Code after `/rename`), Heads-up reads this chat's title itself and opens the line with "Thread: <title>." When that title is generic or missing (a Remote Control session, a background run, a worker started for a project thread), open the line with the exact name the user knows the work by: the project thread's title if your instructions give it, word for word, otherwise the task in a few words. Don't invent a title.
- Don't repeat the project name: with spoken project names on, the greeting already says it ("Hello from <project>."), taken from the folder you worked in.
- If you worked in a different folder from the one the session started in (you changed into another repo, or the session runs in a parent folder like ~/Dev), pass that folder's absolute path as `folder` so the greeting names the right project. Never reuse a project name from an earlier alert or another session.
- Lines over the user's limit are cut at a word, so put the ask first.
- No names, code, file paths, ids, links, numbers that need reading, or anything secret. The text may go to the user's text-to-speech provider.
- Still set the closest `status`. Spoken lines are an opt-in feature that needs the free local voice or the user's own ElevenLabs or Sarvam key; when they're off, or the day's budget is used up, the status's built-in line plays instead.

## The user's own instructions

The user can write instructions for agents on their settings page ("Keep every line under 15 words", "Don't alert me for small tasks"). When they have, they arrive with the tool: at the end of `notify_user`'s description and in the server's instructions. Follow them. Where they differ from this skill, the user's instructions win. Your answer from the tool still decides what happens next: a skipped alert stays skipped.

## Reading the answer

- `Playing "..."`: done. Carry on or end the turn.
- `Not played: <reason>`: the user's settings held it back (muted, quiet hours, on a call, away, cooldown). This is not an error. **Don't retry** and don't mention it unless asked.
- `(your message wasn't spoken: ...)`: the built-in line played instead. Don't retry.

## Settings

Read [SETTINGS.md](SETTINGS.md) when the user asks about settings such as voice, volume, quiet hours or mute.
Change settings only at the user's own request in this conversation.
