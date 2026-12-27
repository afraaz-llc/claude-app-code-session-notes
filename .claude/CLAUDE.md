# claude-app-code-session-notes

This repo is the Claude Code mod **session-notes**: `/notes` opens a private notepad pane beside the
chat, one per session, saved as you type to `~/.claude/session-notes/<date> <folder> <session id>.md`.
It is public at https://github.com/afraaz-llc/claude-app-code-session-notes, and people install it
with `/plugin install session-notes --marketplace afraaz-llc/claude-app-code-session-notes`.

## Layout

- `hooks/register.tsx`: the whole mod, one hooks module. `hooks/hooks.json` names it.
- `tests/notes.test.ts`: the tests, run by `claude plugin test .`.
- `.claude-plugin/plugin.json`: the manifest. `.claude-plugin/marketplace.json` makes this repo its
  own marketplace (one entry, `source: "./"`).
- The directory listing's icon is icon.png beside plugin.json, which names it. Anthropic's directory
  takes the icon only the first time the plugin is saved or submitted in its developer portal, so
  changing the file after that changes nothing.
- This file lives in `.claude/`, not at the root: the repo root is the plugin folder, and a
  CLAUDE.md there draws a `plugin validate` warning.

## Working on it

- Load the `plugin-authoring` skill before changing code. It writes this build's API types
  (`types/claude-code.d.ts` in the skill's folder) and explains the API, which is early access and
  changes between releases. Read the types; don't guess.
- Edit the files here, in place. On the dev machine this folder is installed as a local directory
  marketplace, so `/reload-plugins` loads an edit. Don't also copy the mod into the skill's
  per-session mods folder: it would load twice.
- `~/.claude/plugins/installed_plugins.json` still points at a 0.1.0 copy in the plugin cache from
  the first install, and the app's log says an update is available. Ignore both: `claude plugin
  list` shows the engine reads this folder.
- The desktop app stops a session's Claude Code once the session has sat hidden and idle for 15
  minutes (`Idle timeout reached, disconnecting` in `~/Library/Logs/Claude/main.log`) and starts it
  again when the session is used. That closes every pane and runs `session.start` again, so the mod
  keeps how each session left its notepad in `$.store` (`notepad:<lasting id>`: open, minimized or
  closed) and reopens it from there. The kit can't play a person closing a pane (its engine has no
  close call); check that in the app.
- The app carries a session on under a new Claude Code id when the person rewinds it (it starts
  Claude Code again with `--resume`, `--resume-session-at` and `--fork-session`, or afresh for the
  first message) or runs `/clear`. The app's own id for the session never changes, and it passes that
  id to Claude Code as `CLAUDE_CODE_HOST_SESSION_ID`. So everything the mod remembers about a session
  goes by the lasting id (`idsOf`), and `file:<id>` in `$.store` holds the id its notes file is named
  with. A command's own `claude` inherits the variable, and `CLAUDE_CODE_CHILD_SESSION` tells it apart.
- The app's window also forgets a session's panes at a Stop: at the click, and again once a message
  Claude hadn't answered is back in the prompt box. Claude Code still has them open, and tells the
  window which panes are open only when something about one changes, so `showAgain` opens the pane
  with other `rows`. If a later app stops doing this, `showAgain`, `showAgainAfterStop` and the
  `session.state` hook can go.
- The window keeps a pane's last drawing and reuses it, without asking the mod, for a pane it puts
  back with the same focus and size. Typing draws nothing, and the app's Stop button leaves the
  keyboard in the notepad, so that drawing can lack what was typed since, and the next key would
  save over it. `drawAfresh` prevents that: call it wherever the app may put the pane back. Never
  redraw at each key or on a timer: a redraw loses keys still on their way to the mod and clears
  the box's undo history.
- Whatever the box holds replaces the file at the next key, so the box must never hold less than the
  file does. `textOf` answers `undefined` for notes the mod can't give whole, and the pane then shows
  a message with no box in it. Never let a failed read stand for "no notes".
- What a pane can hold, measured on 2.1.358: Claude Code draws the first 100,000 characters of its
  text and drops the rest without a word, and draws nothing at all if the text has a control character
  in it (tab and line breaks aside), which a paste can bring. From the app and VS Code it refuses an
  edit longer than 16,384 characters, and their boxes stop there too.
- A terminal and VS Code empty the box at Enter, and fill it again only if the next drawing has other
  text or another key. Up to 0.5.2 a second Enter left it empty, and the next key saved over the
  notes. So after each Enter there the box gets a new key (`box`), and what's typed before the new
  box is up goes after the notes (`whole`). The app's box keeps its text, so it keeps its key. The
  kit has no such box; `typist` in the tests stands in for one.
- VS Code's box holds one line and joins the lines of longer notes, so those get the message there.
  Once its extension draws `rows`, `isCut` can go. A new box there starts without the cursor: the
  extension ignores `$.ui.focus` (both read in the extension's 2.1.301).
- Desktop app 19.56994 ignores `placement: 'widget'`, so a minimized notepad comes back full size.
- The keys in the app's box are the app's to decide. In desktop app 20.3155.1 Option+Enter and
  Shift+Enter both make a new line there, and Enter alone always submits, whatever the mod draws
  (read in its code, and tried with real keys). In a terminal both do too.
- The lock on the notes (`namesNotes` and the `tool.call` hook) is the mod's own because nothing built
  in does the job, measured on 2.1.358: Claude Code ignores permission rules that a mod adds in a
  `settings.read` hook or ships in its own settings, and a deny rule in the person's settings still
  lets a search of a folder above the notes show them. Keep the hook to the tools that can reach a
  file: on WebFetch or WebSearch it would stop their move to the background.
- Where the mod is loaded, the lock holds for you too. A command that names the notes folder or a
  notes file is refused, those of a test's stand-in home included, and a result with a notes file's
  name in it is withheld, a failed test's included. What Write and Edit write isn't checked, so put
  such a command in a script and run that, and have the script print `<id>` for the ids.
- No test can play the app's window. The points above were read from the app's own code and replayed
  against the real engine (`claude -p --input-format stream-json` with a script answering as the
  window does, a stub for the API and a `HOME` of its own), so after any change here, check two
  things in the app: click Stop with the cursor in the notepad, and rewind a session that has notes.
  Each time the notepad should come back holding what you last typed. In a terminal, press Enter
  twice in the notepad and type a letter: it should go after the notes.
- Check every change with a Claude Code new enough to read mods: `claude plugin validate .` and
  `claude plugin test .`. If the `claude` on your PATH is older (validate says `hooks: expected
  record`), use the Claude desktop app's bundled engine, the newest
  `~/Library/Application Support/Claude/claude-code/<version>/<id>/claude.app/Contents/MacOS/claude`.
- Type-check with `tsc` and the tsconfig in the types file's header, kept outside this folder, its
  `include` naming the types file, `hooks` and `tests`.
- Try the mod in a real session with `--plugin-dir` on a copy of this folder, never on the folder
  itself: Claude Code writes a `tsconfig.json` and its types into the one it's given.
- `plugin validate` refuses `$` passed to a helper unless the helper is a top-level function of the
  file, so module state and helpers live at the top level, not inside `register`.
- The test kit can't stand in for the mod's own `$.ui.focus` call: no test stub hears it (checked on
  2.1.326). The tests check when `/notes` asks for the keyboard; check where the cursor lands in
  the app.
- In the desktop app, Tab in the prompt box accepts Claude's suggested prompt, and a mod never sees
  keys typed there. No key can be made to jump from the prompt into the notepad; `/notes` does it.
- Before a release, check what the directory will see: export the commit with `git archive HEAD`
  into an empty folder outside this repo, and run `claude plugin validate --profile directory
  --strict` on that folder. It should pass with no warnings.

## Rules

- Privacy is the point. The notes are for the person alone: the text never goes into the conversation,
  Claude's tools can't open it, the mod makes no network calls, and any surface that isn't local
  (desktop, terminal, vscode) gets a placeholder, never the notes. Add nothing that has a session read
  or write them.
- The notepad is for things like the person's own to-do list for a session, which would steer Claude if
  it saw them. It isn't for secrets, so the lock needn't be airtight, and a way past it for someone who
  tries hard is fine (the owner's call, 2026-12-26). Don't harden it further.
- Keep it light and simple: a notepad, with nothing to set up. Weigh every addition against that.
- Never open a real notes folder while developing; the tests use the kit's mocks.
- Changing where notes are saved, or how their files are named, strands everyone's existing notes.
  Keep the scheme, or ship a migration with the change. Dropping a `file:` key from the store does the
  same to a rewound session: nothing else leads to its notes.
- Release by committing to `main` and pushing, with a `version` bump in `plugin.json` for anything
  users should pick up. Once the plugin is listed in Anthropic's directory, the directory follows
  `main` too: it scans each new commit before that version goes live.
- The README is the directory listing's description, and the directory's security scan checks the
  code against it. Keep its Privacy section's list of what the mod reads and writes complete.
- Never write a bundled image's path in backticks or a code block, in any file here. The directory
  holds a plugin that does for a reviewer.
