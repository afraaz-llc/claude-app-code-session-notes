# Session Notes

A private notepad for each Claude Code session.

Type `/notes` and a notepad opens beside the chat. Every session gets its own, saved as you type to a
plain Markdown file on your computer. What you write is never added to the conversation, so Claude
doesn't read it unless you ask it to open the file, and the mod makes no network requests.

## Install

You need a recent version of Claude Code. This is a mod (a plugin with a hooks module), an
early-access Claude Code feature. Tested on macOS with Claude Code 2.1.345.

**Claude desktop app:** click **+** next to the prompt box, then **Plugins**, then **Add marketplace**
with `afraaz-llc/claude-app-code-session-notes`, then **Add plugin**.

**Terminal**, at the prompt of a Claude Code session:

```
/plugin install session-notes --marketplace afraaz-llc/claude-app-code-session-notes
```

**Shell:**

```bash
claude plugin install session-notes --marketplace afraaz-llc/claude-app-code-session-notes
```

## Using it

- `/notes` opens the notepad with the cursor in it, and running it again puts the cursor back
  there. It opens while Claude is in the middle of a reply, too.
- Type, edit, copy and paste in it as in any text box. Shift+Enter starts a new line; Enter on
  its own only saves, because the app sends a text box's contents when you press Enter.
- In the desktop app, a row under the notepad shows the Shift+Enter hint, a link to this
  repository on GitHub, and an ⓘ that explains how the notepad works and shows the file your notes
  are saved to.
- Every change is saved the moment you make it, so there's no save button.
- In a terminal, Ctrl+X then Tab moves between the prompt and the notepad.
- The notepad stays the way you leave it: open, minimized or closed. The desktop app stops a
  session's Claude Code once the session has sat idle in the background, which closes everything
  beside the chat, so when the session starts again the mod puts the notepad back as it was.
- Notes are kept in `~/.claude/session-notes/` (on Windows, `%USERPROFILE%\.claude\session-notes\`),
  one file per session, named `<date> <folder> <session id>.md`. Open them in any text editor.

## Privacy

- Notes are written only to your own disk, and the mod makes no network requests.
- They never go into the conversation, so Claude doesn't see them unless you ask it to open the file.
- Where a session is shown somewhere other than your computer, such as the Claude mobile app through
  Remote Control, the notepad shows a placeholder instead of your notes.
- On your computer the mod reads and writes your notes in `~/.claude/session-notes/`. The only other
  thing it keeps is one small file of its own in Claude Code's plugin store, `~/.claude/plugins/store/`,
  which says for each session whether its notepad was left open, minimized or closed, so it can put
  the notepad back. That file holds none of your notes, and it remembers only the newest 500
  sessions. The mod reads the `HOME` variable (`USERPROFILE` on Windows) to find the notes folder,
  and it runs no programs or commands.
- The notes files are plain Markdown and the store file is plain JSON, and nothing runs or loads
  either. The mod never writes a settings, instructions, start-up or build file.
- Its hooks do four things: when a session starts it registers `/notes` and puts the notepad back as
  that session left it (a session it has no record of reopens its notes small, if it has any); it
  answers its own `/notes` command and no other; it records that you closed the notepad when you
  close it; and it draws its own pane, recording there whether the app shows it open or minimized.
- The only web address in the mod is the GitHub link under the notepad, which opens in your browser
  only when you click it.

## Development

`hooks/register.tsx` is the whole mod and `tests/notes.test.ts` holds its tests. Check changes with
`claude plugin validate .` and `claude plugin test .`, using a Claude Code new enough to read mods.

## License

MIT. See [LICENSE](LICENSE).
