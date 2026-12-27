import type { EngineInterface, Register } from 'claude-code'

// session-notes: a private notepad for each Claude Code session.
//
// /notes opens it: the notes in one box to edit, with the cursor in it. What
// you type is saved as you type, to a plain Markdown file on this computer,
// one per session:
//   ~/.claude/session-notes/<date> <folder> <session id>.md
// The text is never added to the conversation, and nothing here uses the network.
// The mod keeps Claude's tools out of that folder, too.
//
// A session keeps its notes when you rewind it in the desktop app or clear it
// with /clear, though Claude Code gives it a new id both times: the mod goes by
// the app's own id for the session, and remembers which file is its.
//
// The notepad stays as you leave it. The desktop app stops a session's Claude
// Code once the session has sat idle in the background, and starts it again
// when you come back, and that closes every pane. So the mod remembers
// whether each session's notepad was open, minimized or closed, and puts it
// back that way whenever the session starts. The app also takes every pane
// down when you click Stop, so the mod has it put the notepad back up.
//
// Notes the mod can't read, or can't show whole, get a message in place of the
// box, and their file is left alone.

const PANE = 'session-notes'
const TITLE = 'Notes'
// Where the app's notepad links to; it opens only when the person clicks it.
const REPO = 'https://github.com/afraaz-llc/claude-app-code-session-notes'

type Save = { path: string; text: string }

// The longest notes a box can hold: Claude Code draws a pane's first 100,000
// characters and leaves out the rest.
const LONGEST = 100_000

// How a session last left its notepad. It's kept in the mod's own store, a
// small file in Claude Code's plugins folder that every session shares, as
// one word under "notepad:<session id>", never with any of the notes.
type Seat = 'open' | 'minimized' | 'closed'
const SEAT_KEY = 'notepad:'
// The store keeps the newest sessions' words, and forgets those past this.
const SEATS_KEPT = 500

// The store also says which notes file is a session's: under "file:<session
// id>", for each of its ids that isn't in the file's name, the id that is.
// These are never forgotten, or the session would lose sight of its notes.
const FILE_KEY = 'file:'

// The file is the record. These only remember, for this load of the module,
// where each session's file is, which of those aren't made yet, the newest text
// typed into it (so a redraw while a save is under way never shows older text),
// the text last drawn in the app's box, the word last stored for each session's
// notepad, whether the pane was last drawn in its small form, and whether the
// app shows the note about the notepad in place of the notes. A reload starts
// them over from the file and the store.
const paths = new Map<string, string>()
const unmade = new Set<string>()
const drafts = new Map<string, string>()
const drawn = new Map<string, string>()
const seats = new Map<string, Seat>()
let queued: Save | undefined
let isSaving = false
let isWidget = false
let isInfoShown = false

// The box's key, and how many times Enter has emptied the box. A terminal and
// VS Code empty it, and drawing it again with the same notes doesn't fill it. So
// after each Enter there it gets a new key: a new box starts with the notes in it.
let box = 'notes'
let timesEmptied = 0

// How often the mod has had the app show the notepad again, and how many
// Stops it has heard.
let timesShown = 0
let stops = 0

// This session's id in Claude Code, and the id that lasts as long as the
// session does. In the desktop app those differ: a rewind or a /clear carries
// the session on under a new Claude Code id, and the app's own id, which it
// passes to Claude Code in a variable, stays the same. A Claude Code that one of
// the session's commands starts inherits that variable but is another session,
// so it goes by its own id, as every session does outside the app.
async function idsOf($: EngineInterface): Promise<{ id: string; lasting: string }> {
  const [id, appId, isNested] = await Promise.all([
    $.session.id(),
    $.env.get('CLAUDE_CODE_HOST_SESSION_ID'),
    $.env.get('CLAUDE_CODE_CHILD_SESSION'),
  ])

  return { id, lasting: appId && !isNested ? appId : id }
}

// Beside Claude's own files in the home folder: HOME on macOS and Linux,
// USERPROFILE on Windows, whose file calls take forward slashes too.
async function folderOf($: EngineInterface): Promise<string> {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  if (home === undefined || home === '') {
    throw new Error('No home folder is set, so there is nowhere to keep notes')
  }

  return `${home.replace(/[\\/]+$/, '')}/.claude/session-notes`
}

// A file name that reads well in Finder: "2026-11-15 Developer <id>.md".
async function labelOf($: EngineInterface): Promise<string> {
  const now = new Date(await $.clock.now())
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(part => String(part).padStart(2, '0'))
    .join('-')
  const cwd = await $.session.cwd()
  const folder = (cwd.split(/[\\/]/).filter(Boolean).pop() ?? '')
    .replace(/[^\w .-]/g, '')
    .slice(0, 40)
    .trim()

  return `${day} ${folder === '' ? 'session' : folder}`
}

// This session's file: the one the store says is its, else the one saved under
// its Claude Code id, else a new one.
async function pathOf($: EngineInterface): Promise<string> {
  const { id, lasting } = await idsOf($)
  const known = paths.get(lasting)
  if (known !== undefined) {
    return known
  }
  const folder = await folderOf($)
  // No folder means no notes yet. One that is there but can't be looked into
  // may hold this session's, so no second file is started for them.
  const entries = await $.fs.list(folder).catch(async error => {
    if (await $.fs.exists(folder)) {
      throw error
    }

    return []
  })
  const files = entries.filter(entry => entry.kind === 'file').map(entry => entry.name)
  const kept = await Promise.all(
    [lasting, id].map(each => $.store.get(`${FILE_KEY}${each}`).catch(() => undefined)),
  )
  const saved = [...kept, id]
    .filter(end => typeof end === 'string')
    .map(end => files.find(name => name.endsWith(` ${end}.md`)))
    .find(name => name !== undefined)
  const path = `${folder}/${saved ?? `${await labelOf($)} ${id}.md`}`
  paths.set(lasting, path)
  if (saved === undefined) {
    unmade.add(path)
  } else {
    void keepFile($, path).catch(() => undefined)
  }

  return path
}

// Stores which file is this session's, so the session finds it again once
// Claude Code's id for it has changed.
async function keepFile($: EngineInterface, path: string): Promise<void> {
  const { id, lasting } = await idsOf($)
  const end = path.slice(path.lastIndexOf(' ') + 1, -'.md'.length)
  for (const each of new Set([lasting, id])) {
    const key = `${FILE_KEY}${each}`
    if (each !== end && (await $.store.get(key)) !== end) {
      await $.store.set(key, end)
    }
  }
}

// Claude Code draws no pane that has a control character in its text, and a
// paste can bring one along: some programs use one for a line break, and one
// for a new page. Those two become new lines, and the others are left out.
function plain(text: string): string {
  return text.replace(/[\v\f]/g, '\n').replace(/[\0-\x08\x0e-\x1f\x7f-\x9f]/g, '')
}

// Whether the file holds this text and nothing else. What isn't UTF-8 is read
// as "�", and would be saved as that.
async function isAll($: EngineInterface, path: string, text: string): Promise<boolean> {
  const held = atob((await $.fs.read(path, { as: 'bytes' })).base64)
  const bytes = new TextEncoder().encode(text)

  return bytes.length === held.length && bytes.every((byte, n) => byte === held.charCodeAt(n))
}

// The notes in the file: none if there is no file yet, and undefined if it's
// there but can't be read as text.
async function notesIn($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const text = await $.fs.read(path)

    return text.includes('\ufffd') && !(await isAll($, path, text)) ? undefined : plain(text)
  } catch {
    return (await $.fs.exists(path).catch(() => true)) ? undefined : ''
  }
}

// The notes to put in the box, or undefined if it can't hold them whole. What
// is in the box replaces the file at the next key, so a box that lacks any of
// the notes would lose them.
async function textOf($: EngineInterface, path: string): Promise<string | undefined> {
  const text = drafts.get(path) ?? (await notesIn($, path))

  return text === undefined || text.length > LONGEST ? undefined : text
}

async function hasNotes($: EngineInterface): Promise<boolean> {
  try {
    const text = await textOf($, await pathOf($))

    return text === undefined || text.trim() !== ''
  } catch {
    return false
  }
}

// One write at a time, always of the newest text, so the file never ends on
// an older version than the box shows.
async function save($: EngineInterface, path: string, typed: string): Promise<void> {
  const text = plain(typed)
  drafts.set(path, text)
  queued = { path, text }
  if (isSaving) {
    return
  }
  isSaving = true
  try {
    while (queued !== undefined) {
      const job: Save = queued
      queued = undefined
      await $.fs.write(job.path, job.text)
      if (unmade.delete(job.path)) {
        void keepFile($, job.path).catch(() => unmade.add(job.path))
      }
      // The box can't hold these again, so from here on the file has them.
      if (job.text.length > LONGEST && drafts.get(job.path) === job.text) {
        drafts.delete(job.path)
      }
    }
  } catch {
    $.ui.toast("Your notes couldn't be saved to disk. Keep typing to try again.")
  } finally {
    isSaving = false
  }
}

function isSeat(value: unknown): value is Seat {
  return value === 'open' || value === 'minimized' || value === 'closed'
}

// How this session left its notepad, if the mod has a word on it. Up to 0.5.1
// the mod kept it under Claude Code's id in the app too.
async function seatOf($: EngineInterface): Promise<Seat | undefined> {
  const { id, lasting } = await idsOf($)
  const value: unknown =
    (await $.store.get(`${SEAT_KEY}${lasting}`)) ?? (await $.store.get(`${SEAT_KEY}${id}`))

  return isSeat(value) ? value : undefined
}

// Stores how this session leaves its notepad, when that changes. Each word
// moves to the end of the store, so the sessions forgotten first are the ones
// left alone longest.
async function keepSeat($: EngineInterface, seat: Seat): Promise<void> {
  const { lasting } = await idsOf($)
  if (seats.get(lasting) === seat) {
    return
  }
  seats.set(lasting, seat)
  const key = `${SEAT_KEY}${lasting}`
  try {
    // Gone or not, the word is set next, at the end.
    await $.store.delete(key).catch(() => undefined)
    await $.store.set(key, seat)
  } catch {
    // Not stored, so the next change tries again.
    seats.delete(lasting)
  }
}

// Keeps the store small: the newest SEATS_KEPT sessions' words, no more.
async function forgetOldSeats($: EngineInterface): Promise<void> {
  const keys = (await $.store.keys()).filter(key => key.startsWith(SEAT_KEY))
  for (const key of keys.slice(0, -SEATS_KEPT)) {
    await $.store.delete(key)
  }
}

// Puts the notepad back as this session left it. A session the mod has no
// word on, as one from before it kept them, gets its notes back small if it
// has any.
async function reopen($: EngineInterface): Promise<void> {
  // A reload of the mod leaves its pane up, as it was.
  if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
    return
  }
  const seat = await seatOf($).catch(() => undefined)
  if (seat !== undefined) {
    // Kept again, under the lasting id if an earlier version kept it, and as
    // one of the newest, so that it isn't forgotten next.
    await keepSeat($, seat).catch(() => undefined)
  }
  if (seat === 'open') {
    void $.ui.open({ id: PANE, title: TITLE })
  } else if (seat === 'minimized' || (seat === undefined && (await hasNotes($)))) {
    void $.ui.open({ id: PANE, title: TITLE, placement: 'widget' })
  }
}

// Has the app show the notepad again, if it's still open. The app's window
// forgets a session's panes when you click Stop, or take back a message
// Claude hasn't started on, though Claude Code still has them open. It hears
// which panes are open again only when something about one changes, so this
// changes something nobody sees: the rows the notepad asks for, which only a
// terminal goes by. In the app a pane is as tall as the space it's in.
async function showAgain($: EngineInterface): Promise<void> {
  const surfaces = await $.session.surfaces()
  const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
  if (!isOpen || !surfaces.includes('desktop')) {
    return
  }
  timesShown += 1
  await $.ui.open({
    id: PANE,
    title: TITLE,
    rows: 30 + (timesShown % 10),
    placement: isWidget ? 'widget' : undefined,
  })
}

// Has the app draw the box again if the notes have changed since it last did.
// Typing doesn't draw it again, and the app keeps the last drawing: a pane it
// puts back can hold the notes without what was typed since, and the next key
// would then save over them.
async function drawAfresh($: EngineInterface): Promise<void> {
  const path = await pathOf($)
  const [typed, shown] = [drafts.get(path), drawn.get(path)]
  if (typed !== undefined && shown !== undefined && typed !== shown) {
    await $.ui.invalidate('ui.render')
  }
}

// How long the mod waits each time before it has the app show the notepad
// again after a Stop, five seconds in all. The app can forget the notepad
// twice: at the click, and again once it has put a message Claude hadn't
// answered back in the prompt box.
const SHOW_AGAIN_MS = [0, 100, 100, 100, 200, 250, 250, 500, 500, 1000, 2000]

async function showAgainAfterStop($: EngineInterface): Promise<void> {
  stops += 1
  const stop = stops
  await drawAfresh($).catch(() => undefined)
  for (const wait of SHOW_AGAIN_MS) {
    await $.clock.sleep(wait)
    // A newer Stop, or the same one heard twice, has started its own.
    if (stop !== stops) {
      return
    }
    await showAgain($)
  }
}

// How long /notes waits each time before asking for the keyboard again.
const ASK_AGAIN_MS = [100, 250, 500]

// Puts the cursor in the notes once the pane holds the keyboard. /notes asks
// for the keyboard as it opens the pane, but the app hands it over only while
// the prompt box is empty, which it may not be until the command has run. So
// this asks again for under a second, then moves the cursor to the notes.
async function focusNotes($: EngineInterface): Promise<void> {
  for (const wait of [...ASK_AGAIN_MS, undefined]) {
    const pane = (await $.ui.panes()).find(open => open.id === PANE)
    if (pane === undefined || !pane.isPlaced) {
      return
    }
    if (pane.isFocused) {
      await $.ui.focus({ requestId: PANE, key: box })
      return
    }
    if (wait === undefined) {
      return
    }
    await $.clock.sleep(wait)
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
  }
}

// Swaps the notes for the note about the notepad, or back, and on the way
// back puts the cursor in the notes again.
async function showInfo($: EngineInterface, isShown: boolean): Promise<void> {
  isInfoShown = isShown
  await $.ui.invalidate('ui.render')
  if (!isShown) {
    await $.ui.focus({ requestId: PANE, key: box })
  }
}

// The notes are for the person alone, so Claude's tools are kept out of them. A
// call that names the notes folder or a notes file is refused, and the result of
// one that came across a notes file, as a search of the whole home folder would,
// is withheld. That goes for the tools that can open a file or run a command, and
// for every connected server's. A command that prints all the files it finds, or
// deletes them, without naming them still gets through.
const FILE_TOOLS =
  /^(?:Artifact|ArtifactData|Bash|DesignSync|Edit|Glob|Grep|LSP|Monitor|NotebookEdit|PowerShell|Projects|Read|ReadMcpResourceDirTool|ReadMcpResourceTool|SendFile|SendUserFile|Write)$|^mcp__/

// A notes file's name as labelOf makes it, its spaces perhaps escaped.
const NOTES_FILE =
  /\d{4}-\d\d-\d\d[\w .\\%-]{1,130}?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.md/i

// What Claude reads in place of the result.
const OFF_LIMITS =
  "The user's private notes are in ~/.claude/session-notes, and Claude's tools are kept out of that folder. Don't look for another way in. If something in the notes is needed, ask the user to paste it. To search around them, use --exclude-dir=session-notes or -not -path '*/session-notes/*'."

// What a call says it does, or writes, isn't a path it opens: a page Claude
// writes may well mention the folder.
const NOT_PATHS = ['description', 'content', 'old_string', 'new_string', 'new_source']

function wordsIn(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value]
  }

  return typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, each]) => (NOT_PATHS.includes(key) ? [] : wordsIn(each)))
    : []
}

// One spelling for all: no quotes, small letters, forward slashes, and a Windows
// drive the way Git Bash has it (/c/Users).
function oneSpelling(text: string): string {
  return text
    .replace(/["'`()]/g, '')
    .replace(/\\/g, '/')
    .toLowerCase()
    .replace(/\b([a-z]):(?=\/)/g, '/$1')
}

// Whether a call names a notes file or their folder: in full, from a folder above
// it that the session is in or the call names, or put together as a program does.
async function namesNotes($: EngineInterface, call: unknown): Promise<boolean> {
  const folder = oneSpelling(await folderOf($).catch(() => ''))
  if (folder === '') {
    return false
  }
  const claude = folder.slice(0, folder.lastIndexOf('/'))
  const home = claude.slice(0, claude.lastIndexOf('/'))
  const words = wordsIn(call).join('\n')
  const said = oneSpelling(`${await $.session.cwd()}\n${words}`)
    .replace(/~(?=[/\s;&|]|$)|\$\{?home\}?/g, () => home)
    .replace(/\/(?:[\w.-]*\w\/\.\.\/|\.?\/)+/g, '/')
  const names = (path: string) =>
    said.split(path).some((rest, n) => n > 0 && /^\/?(?:[\s;&|]|$)/.test(rest))

  return (
    NOTES_FILE.test(words) ||
    said.includes(folder) ||
    (names(claude) && /(?:^|[\s;&|<>])(?:\.\/)?session-notes(?![\w-])/.test(said)) ||
    (names(home) && /(?:^|[\s;&|<>])(?:\.\/)?\.claude\/session-notes(?![\w-])/.test(said)) ||
    /(?:~|home(?:dir)?|userprofile|\.\.)\W{1,9}\.claude\W{1,9}session-notes/.test(said)
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'notes',
      description: 'Open a private notepad for this session, saved only on this computer',
      immediate: true,
    })
    await reopen($).catch(() => undefined)
    void forgetOldSeats($).catch(() => undefined)
    // Finds the file even if the notepad stays closed, so the store has it
    // before the session is next rewound.
    void pathOf($).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'notes' }, async $ => {
    // A surface reads the seat only when it first shows a pane, so the small
    // form is closed first to open full size.
    const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
    if (isOpen && isWidget) {
      await $.ui.close({ id: PANE })
    }
    isWidget = false
    // /notes always shows the newest notes, even if the note about them was up.
    if (isInfoShown) {
      isInfoShown = false
      void $.ui.invalidate('ui.render')
    }
    void drawAfresh($).catch(() => undefined)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    if (!opened.isPlaced) {
      return { text: `The notepad can't be shown here: ${opened.reason}` }
    }
    void keepSeat($, 'open').catch(() => undefined)
    // Not awaited: the prompt box lets go of the keyboard only once this
    // command has finished.
    void focusNotes($).catch(() => undefined)

    return {}
  })

  // Refused before Claude Code asks the person about the call or runs it. A call
  // that can't be checked is refused too; one that has run fails only at a Stop,
  // which goes on as it was.
  on('tool.call', { tool: FILE_TOOLS }, async ($, e, next) => {
    if (await namesNotes($, e)) {
      return { deny: OFF_LIMITS }
    }
    const ran = await next(e)

    return NOTES_FILE.test(ran.text ?? '') ? { deny: OFF_LIMITS } : ran
  }).catch(($, e, next) => (next.called ? next(e) : { deny: OFF_LIMITS }))

  // Closing the notepad by hand keeps it closed when the session starts
  // again. The mod's own close, on the way to full size, doesn't count, and
  // a session's Claude Code stopping closes it without a word to the mod.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    if (e.origin.kind === 'person') {
      await keepSeat($, 'closed').catch(() => undefined)
    }

    return closed
  })

  // Not awaited, so a Stop is never held up.
  on('session.stop', async ($, e, next) => {
    void showAgainAfterStop($).catch(() => undefined)

    return next(e)
  })

  // Nothing tells the mod of a message being taken back, so the app also gets
  // to show the notepad again whenever Claude starts or finishes.
  on('session.state', async ($, e, next) => {
    void showAgain($).catch(() => undefined)

    return next(e)
  })

  // The app also takes the pane down and puts it back as you leave the session
  // and return, so the notes are checked then, and whenever the keyboard goes
  // into the box, before anything is typed.
  on('session.attach', { surface: ['desktop', 'vscode'] }, async ($, e, next) => {
    const attached = await next(e)
    void drawAfresh($).catch(() => undefined)

    return attached
  })

  on('ui.focus', { requestId: PANE, element: /^notes/ }, async ($, e, next) => {
    void drawAfresh($).catch(() => undefined)

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Link, Text } = $.ui.resolve(e)
    isWidget = e.props.placement === 'widget'

    // The person can minimize the pane in the app, or bring it back from its
    // small form, and the drawing is where the mod hears of that.
    if (e.surface === 'desktop') {
      void keepSeat($, isWidget ? 'minimized' : 'open').catch(() => undefined)
    }

    // Only the app, a terminal or VS Code on this computer get the text. A
    // phone, or any other surface, reaches the session over the internet.
    const isLocal =
      e.surface === 'desktop' || e.surface === 'terminal' || e.surface === 'vscode'
    if (!isLocal) {
      return (
        <Text dimColor>These notes stay on your computer, so they aren't shown here.</Text>
      )
    }

    const path = await pathOf($).catch(() => undefined)
    const text = path === undefined ? undefined : await textOf($, path)

    if (isWidget) {
      const first = text
        ?.split('\n')
        .map(line => line.trim())
        .find(line => line !== '')

      return (
        <Text dimColor={first === undefined} wrap="truncate-end">
          {first ?? (text === undefined ? "Notes can't be opened here" : 'No notes yet')}
        </Text>
      )
    }

    // Every change is saved as it is typed, so there is no save button. The
    // desktop app and VS Code draw one only for a field given a submitLabel.
    // The terminal draws a key hint instead, "⏎ submit" unless told
    // otherwise, which would read as if the notes were sent somewhere.
    const isTerminal = e.surface === 'terminal'
    const isDesktop = e.surface === 'desktop'
    const bodyRows = e.props.scroll.bodyRows

    // The app's box takes Option+Enter as a new line, and off a Mac that key is
    // called Alt. A Mac keeps its home folders in /Users.
    const newLineKey = path?.startsWith('/Users/') ? 'Option+Enter' : 'Alt+Enter'

    // In the app a row along the bottom holds the key for a new line, a link to
    // the repository and an ⓘ that swaps the notes for a note about them.
    const footer = isDesktop && (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
        <Text dimColor wrap="truncate-end">
          {`${newLineKey} to create a new line`}
        </Text>
        <Box flexDirection="row" alignItems="center" gap="sm">
          <Link href={REPO} label="GitHub" />
          <Button
            key="info"
            plain
            dimColor
            onPress={() => void showInfo($, !isInfoShown).catch(() => undefined)}
          >
            ⓘ
          </Button>
        </Box>
      </Box>
    )

    // The terminal gives the notes every row. The app takes three rows for the
    // row along the bottom and the padding (two left the box running past the
    // pane's bottom on 2.1.330); VS Code, which draws no such row, two.
    const rows = Math.min(200, Math.max(3, bodyRows - (isTerminal ? 0 : isDesktop ? 3 : 2)))

    // The Box is the pane's rows tall (a percentage height isn't honoured
    // there), and the box and the row under it sit at its top and bottom,
    // inside a padding that is even on every side and gives the focus outline
    // room (a ring and a glow drawn outside a field, which the app cuts off at
    // the pane's edges). What the box's lines leave over goes between the two:
    // the apps measure a pane in rows of their code font, which don't match
    // the box's lines, so the box can't fill the pane to the pixel.
    const layout = {
      height: Math.max(bodyRows, rows + 3),
      padding: 'xs',
      justifyContent: 'space-between',
    } as const

    // No box for notes it can't hold whole: what's typed in one would replace
    // the rest. VS Code's box holds one line, and would join theirs into it.
    const isCut = e.surface === 'vscode' && /[\r\n]/.test(text?.trimEnd() ?? '')
    if (path === undefined || text === undefined || isCut) {
      return (
        <Box flexDirection="column" {...(isTerminal ? {} : layout)}>
          <Box flexDirection="column" gap="md">
            <Text bold>Your notes can't be opened here</Text>
            <Text>
              {isCut
                ? 'In VS Code the notepad holds one line, and these notes have more, so it has left them alone:'
                : "The notepad can't read everything that's saved here, so it has left it alone:"}
            </Text>
            <Text dimColor>{path ?? (await folderOf($))}</Text>
            <Text>
              {isCut
                ? 'Open that file in the editor to read or change them.'
                : 'It may be longer than 100,000 characters or hold more than plain text, or Claude Code may not be allowed to read it. A text editor may still open it.'}
            </Text>
            <Box alignSelf="flex-start">
              <Button key="again" onPress={() => void showInfo($, false).catch(() => undefined)}>
                Try again
              </Button>
            </Box>
          </Box>
        </Box>
      )
    }

    if (isDesktop && isInfoShown) {
      return (
        <Box flexDirection="column" {...layout}>
          <Box flexDirection="column" gap="sm">
            <Text bold>Session Notes</Text>
            <Text>
              A private notepad for this session. Each session has its own, and
              it stays open until you close it.
            </Text>
            <Text>
              {`${newLineKey} creates a new line, and so does Shift+Enter. Enter on its own only saves: the app sends a text box's contents when you press Enter, and a plugin can't change that.`}
            </Text>
            <Text>
              Your notes are for you alone. They're saved as you type to the file
              below, on this computer, and never sent to Claude or anywhere
              online, and Claude's tools are kept out of that file. On a phone,
              through Remote Control, the notepad shows a note in their place.
            </Text>
            <Text dimColor>{path}</Text>
            <Text dimColor>Made by Afraaz LLC · MIT license</Text>
            <Box alignSelf="flex-start">
              <Button key="back" onPress={() => void showInfo($, false).catch(() => undefined)}>
                Back to notes
              </Button>
            </Box>
          </Box>
          {footer}
        </Box>
      )
    }

    if (!isTerminal) {
      drawn.set(path, text)
    }

    // The notes this box lacks: none, until Enter empties it. What's typed from
    // then until the new box is up goes after them, not over them. VS Code may
    // not have emptied it yet, and then what it sends still starts with them.
    let lacking = ''
    const whole = (value: string) => (value.startsWith(lacking) ? value : lacking + value)

    return (
      <Box flexDirection="column" {...(isTerminal ? {} : layout)}>
        <Input
          key={box}
          rows={rows}
          value={text}
          submitLabel={isTerminal ? 'save' : undefined}
          autoFocus
          onInput={value => void save($, path, whole(value))}
          onSubmit={value => {
            // Enter only saves, and every change is saved already.
            const notes = whole(value)
            if (!isDesktop) {
              lacking = notes
              timesEmptied += 1
              box = `notes-${timesEmptied}`
            }
            void save($, path, notes).then(() => $.ui.invalidate('ui.render'))
          }}
        />
        {footer}
      </Box>
    )
  })
}
