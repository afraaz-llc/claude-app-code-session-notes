# Session Notes

A private notepad for each Claude Code session.

Type `/notes` and a notepad opens beside the chat. It's for what you'd rather Claude didn't see, such
as your own to-do list for the session, so your plans don't steer its work before you share them.

Every session gets its own notepad, saved as you type to a plain Markdown file on your computer. What
you write is for you alone: it's never added to the conversation, Claude's tools are kept out of it,
and the mod makes no network requests.

## Install

You need a recent version of Claude Code. This is a mod (a plugin with a hooks module), an
early-access Claude Code feature. Tested on macOS with Claude Code 2.1.358.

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
- Type, edit, copy and paste in it as in any text box. Option+Enter (Alt+Enter on Windows and Linux)
  starts a new line, and so does Shift+Enter. Enter on its own only saves, because the app sends a
  text box's contents when you press Enter.
- In the desktop app, a row under the notepad shows the key for a new line, a link to this
  repository on GitHub, and an ⓘ that explains how the notepad works and shows the file your notes
  are saved to.
- Every change is saved the moment you make it, so there's no save button.
- If the notepad can't hold all of a session's notes, it says so and leaves their file alone. That
  happens when the file can't be read, isn't plain text or is longer than 100,000 characters, and in
  VS Code, whose box holds one line, when the notes have more than one.
- In the desktop app and VS Code the box takes up to 16,384 characters, about 2,700 words. Longer
  notes, from a terminal or a text editor, still show there, but changes to them are saved only once
  they're down to that length.
- In a terminal, Ctrl+X then Tab moves between the prompt and the notepad.
- The notepad stays open until you close it. The desktop app takes down everything beside the chat
  when you click Stop, and again when a session has sat idle in the background, so the mod puts the
  notepad back both times. You may see it blink. Depending on the app's version, a notepad you
  minimized may come back full size.
- In the desktop app a session keeps its notes when you rewind it to an earlier message or run
  `/clear`. A fork is a new session, so it starts with an empty notepad.
- Notes are kept in `~/.claude/session-notes/` (on Windows, `%USERPROFILE%\.claude\session-notes\`),
  one file per session, named `<date> <folder> <session id>.md`. You can open them in any text editor,
  but don't change a session's notes there while you're also using its notepad: the notepad doesn't
  notice, and saves over the change at your next key.

## Privacy

- Notes are written only to your own disk, and the mod makes no network requests.
- They never go into the conversation, and Claude's tools are kept out of them. In every permission
  mode, the mod refuses a tool call that names the notes folder or a notes file, and withholds the
  result of one that came across a notes file, as a search of your whole home folder would. To show
  Claude something from your notes, paste it into the chat.
- That lock is there to keep your plans out of Claude's way, not to guard secrets, so don't keep
  passwords in the notepad. It works only in sessions that have the mod. A command that goes through
  all the files in a folder above the notes, and prints or deletes them without naming them, gets past
  it. So does a screenshot of your screen with the notepad on it. And Claude can see that you ran
  `/notes`, though not what you wrote.
- Where a session is shown somewhere other than your computer, such as the Claude mobile app through
  Remote Control, the notepad shows a placeholder instead of your notes.
- On your computer the mod reads and writes your notes in `~/.claude/session-notes/`. The only other
  thing it keeps is one small file of its own in Claude Code's plugin store, `~/.claude/plugins/store/`.
  That file says two things about a session, and holds none of your notes:
  - Whether its notepad was left open, minimized or closed, so the mod can put it back. This is kept
    for the newest 500 sessions.
  - Which notes file it has, by the id in the file's name, so it keeps its notes when Claude Code
    gives it a new id, as happens at a rewind or `/clear` in the desktop app.
- The mod reads these environment variables and no others: `HOME` (`USERPROFILE` on Windows) to find
  the notes folder, and `CLAUDE_CODE_HOST_SESSION_ID` and `CLAUDE_CODE_CHILD_SESSION`, which tell it
  which of the desktop app's sessions it's in. It runs no programs or commands.
- The notes files are plain Markdown and the store file is plain JSON, and nothing runs or loads
  either. The mod never writes a settings, instructions, start-up or build file.
- Its hooks do these things and no others. The first sees Claude's tool calls and their results; none
  of them reads anything else in the conversation:
  - When Claude uses a tool that can open a file or run a command, or any tool of a connected server,
    refuse the call if it names the notes folder or a notes file, and withhold its result if a notes
    file's name is in it. Every other call and result goes through unchanged, and the mod keeps and
    sends none of them.
  - When a session starts, register `/notes`, find the session's notes file, and put the notepad back
    as that session left it. A session the mod has no record of reopens its notes small, if it has
    any.
  - Answer the mod's own `/notes` command, and no other.
  - When you close the notepad, record that you did.
  - When you click Stop, and whenever Claude starts or finishes, have the app show the notepad again
    if it's still open.
  - When you click Stop, run `/notes`, come back to the session or click into the notepad, have the
    app draw your newest text if what it shows is older.
  - Draw the mod's own pane, and record whether the app shows it open or minimized.
- The only web address in the mod is the GitHub link under the notepad, which opens in your browser
  only when you click it.

## Development

`hooks/register.tsx` is the whole mod and `tests/notes.test.ts` holds its tests. Check changes with
`claude plugin validate .` and `claude plugin test .`, using a Claude Code new enough to read mods.

## License

MIT. See [LICENSE](LICENSE).
