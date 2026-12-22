---
name: heads-up
description: When and how to call the heads-up notify_user tool, which speaks a short alert on the user's computer so they come back to the computer. Use at the end of any turn where the user has to act (review, input, approval, an answer), when a long task finishes or fails, and when starting work they can walk away from. Also use when the user asks to see or change Heads-up settings.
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

## Settings

Read [SETTINGS.md](SETTINGS.md) when the user asks about settings such as voice, volume, quiet hours or mute.
Change settings only at the user's own request in this conversation.
