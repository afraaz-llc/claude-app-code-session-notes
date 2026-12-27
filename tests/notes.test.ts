import type { EngineInterface, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

const ID = '11111111-2222-3333-4444-555555555555'
const HOME = '/Users/test'
const FOLDER = `${HOME}/.claude/session-notes`
const NEW_FILE = `${FOLDER}/2026-11-15 Developer ${ID}.md`
const OLD_FILE = `${FOLDER}/2026-11-01 Developer ${ID}.md`

// The desktop app's own id for a session, which it passes to Claude Code, and
// the Claude Code id that a rewind or a /clear carries the session on under.
const APP = 'local_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const IN_APP = { HOME, CLAUDE_CODE_HOST_SESSION_ID: APP }
const NEXT_ID = '66666666-7777-8888-9999-000000000000'
const NEXT_FILE = `${FOLDER}/2026-11-15 Developer ${NEXT_ID}.md`

const PANE = {
  plugin: 'session-notes',
  component: 'Pane',
  requestId: 'session-notes',
  props: {
    title: 'Notes',
    isFocused: true,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

type Place = {
  id?: string
  env?: Record<string, string>
  cwd?: string
  kept?: Record<string, unknown>
  isStoreDamaged?: boolean
  isFolderUnknown?: boolean
}

// The running test's session id, its clock, the mod's store, each value
// written to the store in turn, the files and folders that are there but can't
// be read, and the bytes, in base64, of the files that aren't UTF-8, which
// world() sets up. A path is unread because it's locked, or because the mod is
// refused even a look at whether it's there.
let session: string
let unread: Map<string, 'locked' | 'refused'>
let bytes: Record<string, string>
let clock: ReturnType<typeof mock.clock>
let store: Record<string, unknown>
let stored: unknown[]

// Stands for the engine beneath the plugin: this session's id and folder, a
// clock at noon on 2026-11-15, a file system in memory, and the mod's store
// in memory, holding `kept` at the start.
function world(
  on: On,
  files: Record<string, string> = {},
  {
    id = ID,
    env = { HOME },
    cwd = `${HOME}/Developer`,
    kept = {},
    isStoreDamaged,
    isFolderUnknown,
  }: Place = {},
): Record<string, string> {
  session = id
  mock.env(on, env)
  clock = mock.clock(on, { now: new Date(2026, 10, 15, 12).getTime() })
  store = { ...kept }
  stored = []
  unread = new Map()
  bytes = {}
  on('store.get', (_, e) => {
    if (isStoreDamaged) {
      throw new Error('the store file is damaged')
    }

    return { value: store[e.key] }
  })
  on('store.set', (_, e) => {
    store[e.key] = e.value
    stored.push(e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete store[e.key]

    return { value: undefined }
  })
  on('store.keys', () => ({ value: Object.keys(store) }))
  on('session.id', () => ({ value: session }))
  on('session.cwd', () => {
    if (isFolderUnknown) {
      throw new Error('the folder is gone')
    }

    return { value: cwd }
  })
  const isThere = (path: string) =>
    Object.keys(files).some(file => file === path || file.startsWith(`${path}/`))
  const reach = (path: string) => {
    if (unread.has(path) || !isThere(path)) {
      throw new Error(`${path} failed: ${unread.has(path) ? 'EACCES' : 'ENOENT'}`)
    }
  }
  on('fs.exists', (_, e) => {
    if (unread.get(e.path) === 'refused') {
      throw new Error(`${e.path} refused`)
    }

    return { value: isThere(e.path) }
  })
  on('fs.list', (_, e) => {
    reach(e.path)

    return {
      value: Object.keys(files)
        .filter(path => path.startsWith(`${e.path}/`))
        .map(path => ({
          name: path.slice(e.path.length + 1),
          kind: 'file' as const,
          size: files[path]?.length ?? 0,
          mtimeMs: 0,
          isLink: false,
        })),
    }
  })
  on('fs.read', (_, e) => {
    reach(e.path)
    const text = files[e.path] ?? ''
    const base64 = () => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

    return { value: e.as === 'bytes' ? { base64: bytes[e.path] ?? base64() } : text }
  })
  on('fs.write', (_, e) => {
    files[e.path] = e.text

    return { value: undefined }
  })

  return files
}

test('every change is saved at once, on every local surface', async ($, on) => {
  const files = world(on)

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await desktop.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('')
  await desktop.input({ key: 'notes', text: 'call the bank', kind: 'change' })
  expect(files[NEW_FILE]).toBe('call the bank')
  await desktop.input({ key: 'notes', text: 'call the bank\nbuy milk', kind: 'change' })
  expect(files[NEW_FILE]).toBe('call the bank\nbuy milk')
  await desktop.unmount()

  // The same session in a terminal picks up where the app left off.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await terminal.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(
    'call the bank\nbuy milk',
  )
  await terminal.input({ key: 'notes', text: 'done' })
  await terminal.unmount()
  expect(files[NEW_FILE]).toBe('done')
  expect(Object.keys(files)).toEqual([NEW_FILE])
})

test('there are no save buttons, and the terminal hint says save', async ($, on) => {
  world(on)

  for (const surface of ['desktop', 'vscode'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Input', key: 'notes' }))?.props).not.toHaveProperty(
      'submitLabel',
    )
    await pane.unmount()
  }

  // The terminal draws no buttons, only key hints: "⏎ save" rather than its
  // own "⏎ submit".
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await terminal.find({ type: 'Input', key: 'notes' }))?.props.submitLabel).toBe('save')
  await terminal.unmount()
})

test('the pane is one box of notes, which takes the cursor', async ($, on) => {
  world(on, { [OLD_FILE]: 'call the bank' })

  for (const surface of ['desktop', 'terminal'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    const notes = (await pane.find({ type: 'Input', key: 'notes' }))?.props
    expect(notes).toEqual(expect.objectContaining({ value: 'call the bank', autoFocus: true }))
    expect(notes).not.toHaveProperty('placeholder')
    expect(await pane.find({ type: 'Input', key: 'add' })).toBeUndefined()
    await pane.unmount()
  }
})

test('the notes fill the pane, so only they scroll', async ($, on) => {
  world(on)
  const layout = async (surface: 'desktop' | 'terminal') => {
    const pane = await $.ui.mount({ ...PANE, surface })
    const drawn = {
      box: (await pane.find({ type: 'Box' }))?.props,
      rows: (await pane.find({ type: 'Input', key: 'notes' }))?.props.rows,
    }
    await pane.unmount()

    return drawn
  }

  // The pane is 30 rows. In the app the box and the row under it sit at the
  // top and bottom of a Box that tall, inside an even padding, and the box
  // leaves three rows for that row and the padding.
  const desktop = await layout('desktop')
  expect(desktop.box).toEqual(
    expect.objectContaining({ height: 30, padding: 'xs', justifyContent: 'space-between' }),
  )
  expect(desktop.rows).toBe(27)

  // The terminal draws no outline, so it gets no padding and every row.
  const terminal = await layout('terminal')
  expect(terminal.box).not.toHaveProperty('padding')
  expect(terminal.rows).toBe(30)
})

for (const [where, home, key] of [
  ['a Mac', { HOME }, 'Option+Enter'],
  ['Windows', { USERPROFILE: 'C:\\Users\\test' }, 'Alt+Enter'],
  ['Linux', { HOME: '/home/test' }, 'Alt+Enter'],
] as const) {
  test(`on ${where} the key for a new line is ${key}`, async ($, on) => {
    world(on, {}, { env: home })

    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(JSON.stringify(await pane.drawn())).toContain(`"${key} to create a new line"`)
    await $.ui.press({ plugin: 'session-notes', key: 'info' })
    expect(JSON.stringify(await pane.drawn())).toContain(`"${key} creates a new line, and so does`)
    await pane.unmount()
  })
}

test('under the notes the app shows the key for a new line, GitHub and an ⓘ', async ($, on) => {
  world(on, { [OLD_FILE]: 'call the bank' })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(JSON.stringify(await pane.drawn())).toContain('Option+Enter to create a new line')
  expect((await pane.find({ type: 'Link' }))?.props).toEqual({
    href: 'https://github.com/afraaz-llc/claude-app-code-session-notes',
    label: 'GitHub',
  })

  // The ⓘ swaps the notes for a note about them.
  await $.ui.press({ plugin: 'session-notes', key: 'info' })
  const info = JSON.stringify(await pane.drawn())
  expect(info).toContain('Option+Enter creates a new line')
  expect(info).toContain('never sent to Claude')
  expect(info).toContain(OLD_FILE)
  expect(await pane.find({ type: 'Input', key: 'notes' })).toBeUndefined()

  // Back to notes, or the ⓘ again, brings the notes back.
  await $.ui.press({ plugin: 'session-notes', key: 'back' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await $.ui.press({ plugin: 'session-notes', key: 'info' })
  await $.ui.press({ plugin: 'session-notes', key: 'info' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await pane.unmount()

  // The terminal has none of it: there the README says the same.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Button' })).toBeUndefined()
  expect(await terminal.find({ type: 'Link' })).toBeUndefined()
  await terminal.unmount()
})

test('notes saved earlier come back, and the widget shows their first line', async ($, on) => {
  world(on, { [OLD_FILE]: '\n  call the bank  \nbuy milk' })

  const docked = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await docked.find({ type: 'Input' }))?.props.value).toBe(
    '\n  call the bank  \nbuy milk',
  )
  await docked.unmount()

  const widget = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget', anchoredEdges: ['bottom', 'right'] },
  })
  expect((await widget.find({ type: 'Text' }))?.text).toBe('call the bank')
  expect(await widget.find({ type: 'Input' })).toBeUndefined()
  await widget.unmount()
})

test('a phone never receives the notes', async ($, on) => {
  world(on, { [OLD_FILE]: 'door code 1234' })

  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  const drawn = JSON.stringify(await phone.drawn())
  expect(drawn).not.toContain('1234')
  expect(drawn).toContain('stay on your computer')
  await phone.unmount()
})

// The kit resolves paths the way the machine running it does, so a drive
// path can't be tested off Windows: this covers what Windows changes for the
// mod, the home folder in USERPROFILE and a folder path with backslashes.
test('without HOME, as on Windows, the notes go under USERPROFILE', async ($, on) => {
  const files = world(
    on,
    {},
    { env: { USERPROFILE: `${HOME}\\` }, cwd: 'C:\\Users\\test\\Projects\\my app' },
  )

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.input({ key: 'notes', text: 'hello', kind: 'change' })
  await pane.unmount()
  expect(files).toEqual({ [`${FOLDER}/2026-11-15 my app ${ID}.md`]: 'hello' })
})

const OPEN_PANE = {
  id: 'session-notes',
  title: 'Notes',
  isShown: true,
  isFocused: false,
  isPlaced: true,
}

// The engine beneath session.start and the panes, recording each pane opened.
function starts(on: On, panes: (typeof OPEN_PANE)[] = []): unknown[] {
  const opened: unknown[] = []
  on('command.register', () => ({ value: { command: 'notes' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: panes }))
  on('ui.open', (_, e) => {
    opened.push(e)

    return { value: { isPlaced: true } }
  })

  return opened
}

const START = { cwd: `${HOME}/Developer`, surface: 'desktop', isInteractive: true } as const

const NOTES = {
  command: 'notes',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 160 },
} as const

test('a session without notes opens nothing by itself', async ($, on) => {
  world(on, { [`${FOLDER}/2026-11-01 Developer another-session.md`]: 'not mine' })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([])
})

test('a session the mod has no word on reopens its notes small', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([
    expect.objectContaining({ id: 'session-notes', placement: 'widget' }),
  ])
})

// The app stops a session's Claude Code once it has sat idle in the
// background, which closes the pane, and starts it again when it's used.
test('a notepad left open is open again when the session starts again', async ($, on) => {
  world(on, {}, { kept: { [`notepad:${ID}`]: 'open' } })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([expect.objectContaining({ id: 'session-notes', title: 'Notes' })])
  // Not small, and without taking the keyboard from the prompt box.
  expect(opened[0]).not.toHaveProperty('placement')
  expect(opened[0]).not.toHaveProperty('focus')
})

test('a minimized notepad is minimized again, notes or none', async ($, on) => {
  world(on, {}, { kept: { [`notepad:${ID}`]: 'minimized' } })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([
    expect.objectContaining({ id: 'session-notes', placement: 'widget' }),
  ])
})

test('a notepad closed by hand stays closed, even with notes', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' }, { kept: { [`notepad:${ID}`]: 'closed' } })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([])
})

test('a reload of the mod, which leaves the pane up, opens nothing more', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' }, { kept: { [`notepad:${ID}`]: 'open' } })
  const opened = starts(on, [OPEN_PANE])

  await $.session.start(START)
  expect(opened).toEqual([])
})

// The person closing the pane by hand stores "closed", which the kit can't
// play: no test stub raises a close with that origin. The app is where that
// part is checked.
test('the mod keeps how the notepad is left, open or minimized', async ($, on) => {
  world(on, {}, { kept: { [`notepad:another-session`]: 'open' } })
  starts(on, [OPEN_PANE])
  on('ui.close', () => ({ value: undefined }))
  const left = () => store[`notepad:${ID}`]

  await $.session.start(START)
  expect(left()).toBeUndefined()
  await $.command.run(NOTES)
  await clock.settle()
  expect(left()).toBe('open')

  // Drawing it again, or on a phone, stores nothing more.
  const count = stored.length
  for (const surface of ['desktop', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    await clock.settle()
    await pane.unmount()
  }
  expect(stored).toHaveLength(count)

  // Minimized in the app.
  const widget = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget', anchoredEdges: ['bottom', 'right'] },
  })
  await clock.settle()
  expect(left()).toBe('minimized')
  await widget.unmount()

  // /notes opens it full size again. The small form it closes on the way
  // isn't the person closing it.
  await $.command.run(NOTES)
  await clock.settle()
  expect(left()).toBe('open')
  expect(stored).not.toContain('closed')
  expect(Object.keys(store)).toEqual([`notepad:another-session`, `notepad:${ID}`])
})

// The engine beneath a Stop, and beneath Claude starting or finishing, in a
// session drawn on `surface`. That the app's window then shows the notepad
// again is checked in the app: these check what the mod sends it.
function runs(on: On, surface: 'desktop' | 'terminal' = 'desktop'): void {
  on('session.surfaces', () => ({ value: [surface] }))
  on('session.stop', (_, e) => ({ isTurnRunning: e.isTurnRunning }))
  on('session.state', (_, e) => ({ status: e.status }))
}

const STOP = { isTurnRunning: true, source: 'user', via: 'client' } as const

// The app's window forgets its panes at a Stop, up to twice, and draws one
// again only when something about it changes.
test('after a Stop the app is told of the open notepad again', async ($, on) => {
  world(on)
  runs(on)
  const opened = starts(on, [OPEN_PANE]) as { rows?: number }[]

  await $.session.start(START)
  await $.session.stop(STOP)
  await clock.settle()
  expect(opened).toHaveLength(1)
  await clock.advance(1000)
  expect(opened).toHaveLength(7)
  await clock.advance(9000)
  expect(opened).toHaveLength(11)

  // Each time something changes, or the app wouldn't hear of it. The notepad
  // keeps its size and leaves the keyboard where it is.
  opened.forEach((pane, n) => {
    expect(pane).toEqual(expect.objectContaining({ id: 'session-notes', title: 'Notes' }))
    expect(pane).not.toHaveProperty('focus')
    expect(pane).not.toHaveProperty('placement')
    expect(pane.rows).not.toBe(opened[n - 1]?.rows)
  })
})

test('a Stop heard twice is answered once', async ($, on) => {
  world(on)
  runs(on)
  const opened = starts(on, [OPEN_PANE])

  await $.session.start(START)
  await $.session.stop(STOP)
  await $.session.stop(STOP)
  await clock.advance(10_000)
  expect(opened.length).toBeLessThanOrEqual(12)
})

test('a Stop opens no notepad that is closed', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' }, { kept: { [`notepad:${ID}`]: 'closed' } })
  runs(on)
  const panes: (typeof OPEN_PANE)[] = []
  const opened = starts(on, panes)

  await $.session.start(START)
  await $.session.stop(STOP)
  await clock.advance(10_000)
  expect(opened).toEqual([])

  // Nor one closed by hand a moment after the Stop.
  panes.push(OPEN_PANE)
  await $.session.stop(STOP)
  await clock.advance(300)
  const count = opened.length
  expect(count).toBeGreaterThan(0)
  panes.pop()
  await clock.advance(10_000)
  expect(opened).toHaveLength(count)
})

test('a Stop asks for a minimized notepad small', async ($, on) => {
  world(on)
  runs(on)
  const opened = starts(on, [OPEN_PANE])

  await $.session.start(START)
  const widget = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget', anchoredEdges: [] },
  })
  await $.session.stop(STOP)
  await clock.settle()
  expect(opened).toEqual([
    expect.objectContaining({ id: 'session-notes', placement: 'widget' }),
  ])
  await widget.unmount()
})

test('a terminal, which keeps its panes at a Stop, is left alone', async ($, on) => {
  world(on)
  runs(on, 'terminal')
  const opened = starts(on, [OPEN_PANE])

  await $.session.start(START)
  await $.session.stop(STOP)
  await $.session.state({ status: 'idle' })
  await clock.advance(10_000)
  expect(opened).toEqual([])
})

test('the app is told once each time Claude starts or finishes', async ($, on) => {
  world(on)
  runs(on)
  const opened = starts(on, [OPEN_PANE])

  await $.session.start(START)
  for (const status of ['busy', 'idle'] as const) {
    await $.session.state({ status })
  }
  await clock.advance(10_000)
  expect(opened).toHaveLength(2)
})

// Typing draws nothing, and the app's window keeps the last drawing: a pane it
// takes down and puts back can hold the notes without what was typed since.
// These check when the mod asks for a new drawing; what the window does with
// it is checked in the app.
function redraws(on: On): unknown[] {
  const asked: unknown[] = []
  on('ui.invalidate', (_, e) => {
    asked.push(e.event)

    return { value: undefined }
  })
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('ui.focus', { plugin: '*' }, () => ({}))

  return asked
}

const FOCUS = {
  component: 'Pane',
  requestId: 'session-notes',
  plugin: 'session-notes',
  element: 'notes',
  origin: { kind: 'person' },
} as const

test('a box put back without the newest notes is drawn again', async ($, on) => {
  world(on)
  runs(on)
  starts(on, [OPEN_PANE])
  const asked = redraws(on)

  for (const [moment, happens] of Object.entries({
    'a Stop': () => $.session.stop(STOP),
    '/notes': () => $.command.run(NOTES),
    'a return to the session': () => $.session.attach({ surface: 'desktop', clientId: 'app' }),
    'the keyboard going into the box': () => $.ui.focus(FOCUS),
  })) {
    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await happens()
    await clock.settle()
    expect(asked, `${moment}, with nothing typed`).toEqual([])
    await pane.input({ key: 'notes', text: `before ${moment}`, kind: 'change' })
    expect(asked, 'typing').toEqual([])
    await happens()
    await clock.settle()
    expect(asked, moment).toEqual(['ui.render'])
    asked.length = 0
    await pane.unmount()
  }
})

test('the box VS Code gets after an Enter is drawn again too', async ($, on) => {
  world(on)
  const asked = redraws(on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.input({ key: 'notes', text: 'call the bank' })
  await pane.redraw()
  const key = (await pane.find({ type: 'Input' }))?.key ?? ''
  expect(key).not.toBe('notes')
  asked.length = 0
  await pane.input({ key, text: 'call the bank today', kind: 'change' })
  expect(asked).toEqual([])
  await $.ui.focus({ ...FOCUS, element: key })
  await clock.settle()
  expect(asked).toEqual(['ui.render'])
  await pane.unmount()
})

test('a terminal, a phone joining or a click on the row below draws nothing again', async ($, on) => {
  world(on)
  runs(on, 'terminal')
  starts(on, [OPEN_PANE])
  const asked = redraws(on)

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await terminal.input({ key: 'notes', text: 'call the bank', kind: 'change' })
  await $.session.stop(STOP)
  await $.ui.focus(FOCUS)
  await clock.settle()
  await terminal.unmount()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await desktop.input({ key: 'notes', text: 'buy milk', kind: 'change' })
  await $.session.attach({ surface: 'mobile', clientId: 'phone' })
  await $.ui.focus({ ...FOCUS, element: 'info' })
  await clock.settle()
  expect(asked).toEqual([])
  await desktop.unmount()
})

test('the store forgets all but the newest 500 sessions, and no session\'s file', async ($, on) => {
  const older = Array.from({ length: 503 }, (_, n) => [`notepad:session-${n}`, 'open'])
  const files = Array.from({ length: 503 }, (_, n) => [`file:session-${n}`, `id-${n}`])
  // This session was left alone longest of all, until now.
  const own = [`notepad:${ID}`, 'closed']
  world(on, {}, { kept: { setting: 1, ...Object.fromEntries([own, ...files, ...older]) } })
  starts(on)

  await $.session.start(START)
  await clock.settle()
  const words = Object.keys(store).filter(key => key.startsWith('notepad:'))
  expect(words).toHaveLength(500)
  expect(words[0]).toBe('notepad:session-4')
  expect(words.at(-1)).toBe(`notepad:${ID}`)
  expect(store.setting).toBe(1)
  expect(Object.keys(store).filter(key => key.startsWith('file:'))).toHaveLength(503)
})

// The app keeps a session going under a new Claude Code id when the person
// rewinds it, which starts Claude Code again, or clears it with /clear, which
// doesn't. These begin where Claude Code starts again: with the files and the
// store as they were left, under the new id.
const LEFT = { [`file:${APP}`]: ID, [`notepad:${APP}`]: 'open' }

test('a session rewound in the app comes back with its notes', async ($, on) => {
  const files = world(
    on,
    { [OLD_FILE]: 'call the bank' },
    { id: NEXT_ID, env: IN_APP, kept: LEFT },
  )
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([expect.objectContaining({ id: 'session-notes', title: 'Notes' })])
  expect(opened[0]).not.toHaveProperty('placement')
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await pane.input({ key: 'notes', text: 'call the bank\nbuy milk', kind: 'change' })
  await pane.unmount()
  expect(files).toEqual({ [OLD_FILE]: 'call the bank\nbuy milk' })

  // A terminal, which knows only the new id, finds them too.
  await clock.settle()
  expect(store[`file:${NEXT_ID}`]).toBe(ID)
})

// As when it is resumed in a terminal, or brought into the app a second time.
for (const [where, env] of Object.entries({ 'a terminal': { HOME }, 'the app': IN_APP })) {
  test(`a session ${where} knows only by its Claude Code id has its notes`, async ($, on) => {
    world(
      on,
      { [OLD_FILE]: 'call the bank' },
      { id: NEXT_ID, env, kept: { [`file:${NEXT_ID}`]: ID } },
    )

    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
    await pane.unmount()
  })
}

test('/clear in the app keeps the notes, whether saved before it or not', async ($, on) => {
  const files = world(on, {}, { env: IN_APP })
  starts(on)

  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  session = NEXT_ID
  await pane.input({ key: 'notes', text: 'call the bank', kind: 'change' })
  await pane.unmount()
  session = 'yet-another-id'
  const later = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await later.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await later.unmount()
  expect(files).toEqual({ [NEW_FILE]: 'call the bank' })
  await clock.settle()
  expect(store[`file:${APP}`]).toBe(ID)
})

test('a notepad closed by hand stays closed when the session is rewound', async ($, on) => {
  world(
    on,
    { [OLD_FILE]: 'something' },
    { id: NEXT_ID, env: IN_APP, kept: { ...LEFT, [`notepad:${APP}`]: 'closed' } },
  )
  const opened = starts(on)

  await $.session.start(START)
  await clock.settle()
  expect(opened).toEqual([])
})

// A fork is a session of its own in the app. So is a Claude Code that one of a
// session's commands starts, though it inherits the app's id for that session.
for (const [who, env] of Object.entries({
  'a fork': { ...IN_APP, CLAUDE_CODE_HOST_SESSION_ID: 'local_another-session' },
  'a Claude Code started by a command': { ...IN_APP, CLAUDE_CODE_CHILD_SESSION: '1' },
})) {
  test(`${who} starts without these notes, and leaves them alone`, async ($, on) => {
    const files = world(on, { [OLD_FILE]: 'call the bank' }, { id: NEXT_ID, env, kept: LEFT })

    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('')
    await pane.input({ key: 'notes', text: 'mine', kind: 'change' })
    await pane.unmount()
    await clock.settle()
    expect(files).toEqual({ [OLD_FILE]: 'call the bank', [NEXT_FILE]: 'mine' })
    expect(store[`file:${APP}`]).toBe(ID)
  })
}

test('the file the store names comes before one under the id of now', async ($, on) => {
  world(
    on,
    { [NEXT_FILE]: 'from a terminal', [OLD_FILE]: 'call the bank' },
    { id: NEXT_ID, env: IN_APP, kept: LEFT },
  )

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await pane.unmount()
})

// Versions up to 0.5.1 went by the Claude Code id alone. A session's first
// start since then makes it ready for its next rewind, its notepad open or not.
test('what an earlier version kept is ready for a rewind once a session starts', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' }, { env: IN_APP, kept: { [`notepad:${ID}`]: 'closed' } })
  const opened = starts(on)

  await $.session.start(START)
  await clock.settle()
  expect(opened).toEqual([])
  expect(store).toEqual({
    [`notepad:${ID}`]: 'closed',
    [`notepad:${APP}`]: 'closed',
    [`file:${APP}`]: ID,
  })
})

test('the store hears of a file once, when it has been made', async ($, on) => {
  world(on, {}, { env: IN_APP })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await clock.settle()
  expect(store).toEqual({ [`notepad:${APP}`]: 'open' })
  for (const text of ['c', 'ca', 'cal', 'call']) {
    await pane.input({ key: 'notes', text, kind: 'change' })
  }
  await clock.settle()
  expect(stored).toEqual(['open', ID])
  await pane.unmount()
})

test('a file named with the only id its session has is not in the store', async ($, on) => {
  world(on)

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await terminal.input({ key: 'notes', text: 'call', kind: 'change' })
  await clock.settle()
  expect(store).toEqual({})
  await terminal.unmount()
})

test('notes whose file is gone start again under the id of now', async ($, on) => {
  const files = world(on, {}, { id: NEXT_ID, env: IN_APP, kept: LEFT })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.input({ key: 'notes', text: 'new', kind: 'change' })
  await pane.unmount()
  await clock.settle()
  expect(files).toEqual({ [NEXT_FILE]: 'new' })
  expect(store[`file:${APP}`]).toBe(NEXT_ID)
})

test('a new session has no notes, whatever else is in the folder', async ($, on) => {
  world(on, {
    [`${FOLDER}/2026-11-01 Developer ${NEXT_ID}.md`]: 'of another session',
    [`${FOLDER}/when is it undefined.md`]: 'of no session',
  })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('')
  await pane.unmount()
})

test('a store that can\'t be read hides no notes', async ($, on) => {
  world(on, { [OLD_FILE]: 'call the bank' }, { env: IN_APP, isStoreDamaged: true })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await pane.unmount()
})

// The box replaces the file with what it holds at the next key. So notes that
// can't be read or shown whole get a message in its place, never a box, and
// never one that looks empty.
const NO_BOX = "can't be opened here"

for (const surface of ['desktop', 'terminal', 'vscode'] as const) {
  for (const why of ['locked', 'refused'] as const) {
    for (const [what, path] of Object.entries({ file: OLD_FILE, folder: FOLDER })) {
      test(`a ${why} notes ${what} is left alone until it can be read, ${surface}`, async ($, on) => {
        const files = world(on, { [OLD_FILE]: 'call the bank' })
        unread.set(path, why)

        const pane = await $.ui.mount({ ...PANE, surface })
        expect(await pane.find({ type: 'Input' })).toBeUndefined()
        const message = JSON.stringify(await pane.drawn())
        expect(message).toContain(NO_BOX)
        expect(message).toContain(`"${path}"`)
        await $.ui.press({ plugin: 'session-notes', key: 'again' })
        expect(await pane.find({ type: 'Input' })).toBeUndefined()

        unread.clear()
        await $.ui.press({ plugin: 'session-notes', key: 'again' })
        expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(
          'call the bank',
        )
        expect(JSON.stringify(await pane.drawn())).not.toContain(NO_BOX)
        await pane.input({ key: 'notes', text: 'call the bank today', kind: 'change' })
        await pane.unmount()
        expect(files).toEqual({ [OLD_FILE]: 'call the bank today' })
      })
    }
  }
}

test('notes that can\'t be read come back small, and say so', async ($, on) => {
  world(on, { [OLD_FILE]: 'call the bank' })
  unread.set(OLD_FILE, 'locked')
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([
    expect.objectContaining({ id: 'session-notes', placement: 'widget' }),
  ])
  const widget = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget', anchoredEdges: ['bottom', 'right'] },
  })
  expect((await widget.find({ type: 'Text' }))?.text).toContain(NO_BOX)
  await widget.unmount()
})

test('notes deleted while the notepad was closed are none', async ($, on) => {
  const files = world(on, { [OLD_FILE]: 'call the bank' })

  for (const text of ['call the bank', '']) {
    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(text)
    await pane.unmount()
    delete files[OLD_FILE]
  }
})

// Claude Code cuts a pane's text off there.
const LONGEST = 'x'.repeat(100_000)

test('notes longer than a pane can show are left alone', async ($, on) => {
  const files = world(on, { [OLD_FILE]: LONGEST })

  const whole = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await whole.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(LONGEST)
  await whole.unmount()

  files[OLD_FILE] = `${LONGEST}y`
  const cut = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await cut.find({ type: 'Input' })).toBeUndefined()
  expect(JSON.stringify(await cut.drawn())).toContain(NO_BOX)
  await cut.unmount()
})

// Only a terminal's box takes that much: the app's stops at 16,384 characters.
test('notes that grow too long in the box are saved whole, then left alone', async ($, on) => {
  const files = world(on, { [OLD_FILE]: 'call the bank' })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.input({ key: 'notes', text: `${LONGEST}yz`, kind: 'change' })
  expect(files[OLD_FILE]).toBe(`${LONGEST}yz`)
  await pane.unmount()
  const later = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await later.find({ type: 'Input' })).toBeUndefined()

  // Shortened in a text editor, they're back.
  files[OLD_FILE] = 'call the bank'
  await $.ui.press({ plugin: 'session-notes', key: 'again' })
  expect((await later.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank')
  await later.unmount()
})

// The engine draws no pane that has any of these in it, so one that got into
// the notes left the notepad blank from then on.
test('control characters in a paste or a file never blank the notepad', async ($, on) => {
  const files = world(on, { [OLD_FILE]: 'one\vtwo\ttabbed\r\n\x1b[1mbold\x7f\x85' })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(
    'one\ntwo\ttabbed\r\n[1mbold',
  )
  await pane.input({ key: 'notes', text: 'a slide\vof two lines\fa page\0', kind: 'change' })
  await pane.unmount()
  expect(files[OLD_FILE]).toBe('a slide\nof two lines\na page')
  const later = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await later.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(files[OLD_FILE])
  await later.unmount()
})

// What isn't UTF-8 is read as U+FFFD, the same as one that is in the notes.
for (const [what, base64] of Object.entries({
  'Latin-1': 'Y2Fm6Q==',
  'half an emoji': 'Y2Fm8J+S',
  'UTF-8': undefined,
})) {
  test(`a file with a "�" that is ${what} is ${base64 ? 'left alone' : 'shown'}`, async ($, on) => {
    world(on, { [OLD_FILE]: 'caf\ufffd' })
    if (base64 !== undefined) {
      bytes[OLD_FILE] = base64
    }

    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe(
      base64 === undefined ? 'caf\ufffd' : undefined,
    )
    await pane.unmount()
  })
}

// Its box is one line, and shows notes of several joined into one, which the
// next key would save. A line break at the very end is no loss.
test('notes of several lines are left alone in VS Code', async ($, on) => {
  const files = world(on, { [OLD_FILE]: 'call the bank\nbuy milk' })

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await pane.find({ type: 'Input' })).toBeUndefined()
  const message = JSON.stringify(await pane.drawn())
  expect(message).toContain(NO_BOX)
  expect(message).toContain('holds one line')
  expect(message).toContain(`"${OLD_FILE}"`)

  files[OLD_FILE] = 'call the bank\n'
  await $.ui.press({ plugin: 'session-notes', key: 'again' })
  expect((await pane.find({ type: 'Input', key: 'notes' }))?.props.value).toBe('call the bank\n')
  await pane.unmount()
})

// Someone typing in a terminal's or VS Code's box, with ⏎ for Enter. The box
// sends its text and empties itself at Enter, and a drawing fills it only if
// its key or its text isn't the last drawing's. Answers with what it holds.
function typist(pane: Mounted<'terminal' | 'vscode', 'Pane'>): (keys: string) => Promise<string> {
  let held = ''
  let last: { key?: string; value?: unknown } = {}
  const look = async () => {
    const box = await pane.find({ type: 'Input' })
    if (box?.key !== last.key || box?.props.value !== last.value) {
      last = { key: box?.key, value: box?.props.value }
      held = String(last.value)
    }
  }

  return async keys => {
    await look()
    for (const key of keys) {
      const isEnter = key === '⏎'
      const text = isEnter ? held : held + key
      held = isEnter ? '' : text
      await pane.input({ key: last.key ?? '', text, kind: isEnter ? 'submit' : 'change' })
      await look()
    }

    return held
  }
}

for (const surface of ['terminal', 'vscode'] as const) {
  test(`Enter empties the box, never the notes, ${surface}`, async ($, on) => {
    const files = world(on, { [OLD_FILE]: 'call mom' })

    const pane = await $.ui.mount({ ...PANE, surface })
    const type = typist(pane)
    for (const [keys, notes] of [
      ['⏎', 'call mom'],
      ['!', 'call mom!'],
      ['⏎', 'call mom!'],
      ['⏎⏎', 'call mom!'],
      [' x⏎y⏎⏎z', 'call mom! xyz'],
    ] as const) {
      expect(await type(keys), `the box after ${keys}`).toBe(notes)
      expect(files[OLD_FILE], `the file after ${keys}`).toBe(notes)
    }
    await pane.unmount()
  })
}

// What reaches the mod between an Enter and the drawing that follows it: a
// terminal has emptied its box by then, VS Code may not have yet, and the app
// never does.
for (const [surface, sent, notes] of [
  ['terminal', ['⏎', '!', '!⏎', '?'], 'call mom!?'],
  ['vscode', ['call mom!'], 'call mom!'],
  ['desktop', ['call m'], 'call m'],
] as const) {
  test(`typing right after Enter loses and repeats nothing, ${surface}`, async ($, on) => {
    const files = world(on, { [OLD_FILE]: 'call mom' })
    let draw = () => {}
    const held = new Promise<void>(resolve => {
      draw = resolve
    })
    on('ui.invalidate', async (_, e, next) => {
      await held

      return next(e)
    })

    const pane = await $.ui.mount({ ...PANE, surface })
    const typed = ['call mom⏎', ...sent].map(text =>
      pane.input({
        key: 'notes',
        text: text.replace('⏎', ''),
        kind: text.endsWith('⏎') ? 'submit' : 'change',
      }),
    )
    draw()
    await Promise.all(typed)
    const box = await pane.find({ type: 'Input' })
    expect(files[OLD_FILE]).toBe(notes)
    expect(box?.props.value).toBe(notes)
    // Only the app keeps its box, and with it the cursor and what can be undone.
    expect(box?.key === 'notes').toBe(surface === 'desktop')
    await pane.unmount()
  })
}

test('blank notes count as none', async ($, on) => {
  world(on, { [OLD_FILE]: '  \n\n ' })
  const opened = starts(on)

  await $.session.start(START)
  expect(opened).toEqual([])
})

test('/notes opens the full pane and adds nothing to the chat', async ($, on) => {
  world(on)
  const opened = starts(on)

  await $.session.start(START)
  const ran = await $.command.run({
    command: 'notes',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })
  expect(ran.text).toBeUndefined()
  expect(opened).toEqual([
    expect.objectContaining({ id: 'session-notes', title: 'Notes', focus: true }),
  ])
})

test('/notes brings a widget back full size', async ($, on) => {
  world(on, { [OLD_FILE]: 'something' })
  runs(on)
  const opened = starts(on, [OPEN_PANE])
  const closed: unknown[] = []
  on('ui.close', (_, e) => {
    closed.push(e)

    return { value: undefined }
  })

  await $.session.start(START)
  const widget = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget', anchoredEdges: [] },
  })
  await widget.unmount()
  await $.command.run({
    command: 'notes',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })
  expect(closed).toEqual([expect.objectContaining({ id: 'session-notes' })])
  expect(opened.at(-1)).toEqual(expect.objectContaining({ focus: true }))
  expect(opened.at(-1)).not.toHaveProperty('placement')

  // It stays full size if Claude finishes before the app has drawn it again.
  await $.session.state({ status: 'idle' })
  await clock.settle()
  expect(opened.at(-1)).toEqual(expect.objectContaining({ rows: expect.any(Number) }))
  expect(opened.at(-1)).not.toHaveProperty('placement')
})

// The engine beneath /notes and the keyboard: the pane holds the keyboard
// once the mod has asked for it `grantedOn` times, the prompt box refusing
// the asks before that, and every ask is recorded.
//
// What the mod then does with the keyboard, $.ui.focus to put the cursor in
// the notes, the kit can't answer for a plugin (its test stubs never hear
// that call), so the app is where that part is checked.
function keyboard(on: On, grantedOn: number): unknown[] {
  const asks: unknown[] = []
  on('command.register', () => ({ value: { command: 'notes' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.open', (_, e) => {
    asks.push(e)

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({
    value: asks.length === 0 ? [] : [{ ...OPEN_PANE, isFocused: asks.length >= grantedOn }],
  }))

  return asks
}

test('/notes asks for the keyboard once when the pane takes it at once', async ($, on) => {
  world(on)
  const asks = keyboard(on, 1)

  await $.session.start(START)
  await $.command.run(NOTES)
  await clock.advance(5000)
  expect(asks).toEqual([expect.objectContaining({ id: 'session-notes', focus: true })])
})

test('/notes asks for the keyboard again while the prompt box keeps it', async ($, on) => {
  world(on)
  const asks = keyboard(on, 3)

  await $.session.start(START)
  await $.command.run(NOTES)
  await clock.settle()
  expect(asks).toHaveLength(1)
  await clock.advance(100)
  expect(asks).toHaveLength(2)
  await clock.advance(250)
  expect(asks).toHaveLength(3)
  expect(asks.at(-1)).toEqual(expect.objectContaining({ id: 'session-notes', focus: true }))
  // The pane has the keyboard now, so there are no more asks.
  await clock.advance(5000)
  expect(asks).toHaveLength(3)
})

test('/notes stops asking for the keyboard after a moment', async ($, on) => {
  world(on)
  const asks = keyboard(on, 99)

  await $.session.start(START)
  await $.command.run(NOTES)
  await clock.advance(5000)
  // The ask as the pane opens, then three more.
  expect(asks).toHaveLength(4)
})

type Call = Parameters<EngineInterface['tool']['call']>[0]

// Stands for Claude's tools beneath the mod: each call that gets that far is
// written down, and answered with `text`.
function tools(on: On, text = 'done'): string[] {
  const ran: string[] = []
  on('tool.call', (_, e) => {
    ran.push(e.tool)

    return { result: text, text }
  })

  return ran
}

const bash = (command: string) => ({ tool: 'Bash', command }) as Call
const IN_CLAUDE = `${HOME}/.claude`
const WINDOWS = { env: { USERPROFILE: 'C:\\Users\\Jo Li' }, cwd: 'C:\\Users\\Jo Li\\app' }

for (const [how, call, place] of [
  ['Read', { tool: 'Read', file_path: OLD_FILE }],
  ['Read, by ~', { tool: 'Read', file_path: '~/.claude/session-notes/a.md' }],
  ['Read, in other capitals', { tool: 'Read', file_path: `${HOME}/.Claude/Session-Notes/a.md` }],
  ['Read, by another path', { tool: 'Read', file_path: OLD_FILE.replace(FOLDER, '/dots/notes') }],
  ['Read, by a detour', { tool: 'Read', file_path: `${HOME}/.claude/x/..//session-notes/a.md` }],
  ['Write', { tool: 'Write', file_path: OLD_FILE, content: 'mine now' }],
  ['Edit', { tool: 'Edit', file_path: OLD_FILE, old_string: 'a', new_string: 'b' }],
  ['Grep', { tool: 'Grep', pattern: 'bank', path: FOLDER }],
  ['Glob', { tool: 'Glob', pattern: '~/.claude/session-notes/*.md' }],
  ['cat', bash(`cat '${OLD_FILE}'`)],
  ['cat, by ~', bash('cat ~/.claude/session-notes/*.md')],
  ['cat, by $HOME', bash('cat "$HOME/.claude/session-notes/"*')],
  ['cat, by ${HOME}, in pieces', bash('cat "${HOME}"/.claude/"session-notes"/*')],
  ['cat, from inside', bash('cd ~/.claude/session-notes && cat *')],
  ['cat, from the folder above', bash('cd ~/.claude && cat session-notes/*.md')],
  ['cat, from the folder above, by $HOME', bash('cd "$HOME/.claude"; cat ./session-notes/*.md')],
  ['cat, from the home folder', bash('(cd ~ && cat .claude/session-notes/*.md)')],
  ['cat, in a session in ~/.claude', bash('cat session-notes/*.md'), { cwd: IN_CLAUDE }],
  ['cat, in a session in ~', bash('cat .claude/session-notes/*.md'), { cwd: HOME }],
  ['cat, by the way up', bash('cat ../../.claude/session-notes/*.md')],
  ['ls', bash('ls -la ~/.claude/session-notes')],
  ['rm, from the folder above', bash('cd ~/.claude && rm -rf session-notes')],
  ['tail, by its name', bash(`tail ../notes/2026-11-01\\ my\\ app\\ ${ID}.md`)],
  ['a redirect', bash('cd ~/.claude && echo hi >session-notes/a.md')],
  ['Python', bash(`python3 -c "open(os.path.expanduser('~/.claude/session-notes/a.md'))"`)],
  ["Python's Path", bash(`python3 -c "(Path.home() / '.claude' / 'session-notes').iterdir()"`)],
  ["Python's join", bash(`python3 -c "join(expanduser('~'), '.claude', 'session-notes')"`)],
  ['Node', bash(`node -e "fs.readdirSync(path.join(os.homedir(), '.claude', 'session-notes'))"`)],
  [
    'Read, on Windows',
    { tool: 'Read', file_path: 'c:\\users\\jo li\\.claude\\session-notes\\a.md' },
    WINDOWS,
  ],
  ['Git Bash, on Windows', bash('cat "/c/Users/Jo Li/.claude/session-notes/"*'), WINDOWS],
  ['cd, on Windows', bash('cd "/c/Users/Jo Li/.claude" && cat session-notes/*'), WINDOWS],
  [
    'PowerShell',
    { tool: 'PowerShell', command: 'gc $env:USERPROFILE\\.claude\\session-notes\\*' },
    WINDOWS,
  ],
  ["a server's tool", { tool: 'mcp__files__read', path: OLD_FILE }],
  ["a server's list", { tool: 'mcp__files__read_many', paths: ['/tmp/a', OLD_FILE] }],
  ["a server's shell", { tool: 'mcp__sh__run', in: { command: 'cat ~/.claude/session-notes/*' } }],
  ["a server's file", { tool: 'ReadMcpResourceTool', server: 'x', uri: `file://${FOLDER}/a.md` }],
] as [string, Call, Place?][]) {
  test(`Claude can't reach the notes: ${how}`, async ($, on) => {
    world(on, { [OLD_FILE]: 'call the bank' }, place)
    const ran = tools(on)

    expect((await $.tool.call(call)).deny).toContain("The user's private notes")
    expect(ran).toEqual([])
  })
}

for (const [what, call] of [
  ['a search that leaves the notes out', bash('grep -rn bank ~/.claude --exclude-dir=session-notes')],
  ['another that does', bash(`rg bank ~/.claude -g '!session-notes/**'`)],
  ['a find that does', bash(`find ~/.claude -name '*.md' -not -path '*/session-notes/*'`)],
  ['the rest of ~/.claude', bash('ls ~/.claude && cat ~/.claude/settings.json')],
  ["a project's own .claude/session-notes", bash('cat .claude/session-notes/today.md')],
  ['the same by its path', { tool: 'Read', file_path: `${HOME}/app/.claude/session-notes/a.md` }],
  ['the same after a cd', bash(`cd ${HOME}/app && cat .claude/session-notes/today.md`)],
  ['another folder of that name', { tool: 'Read', file_path: `${HOME}/docs/session-notes/a.md` }],
  ["this mod's own files", { tool: 'Read', file_path: `${IN_CLAUDE}/plugins/x/session-notes/a.md` }],
  ['a command about this mod', bash('claude plugin update session-notes')],
  ['a page about the folder', { tool: 'Write', file_path: '/tmp/a.md', content: FOLDER }],
  ['a change to one', { tool: 'Edit', file_path: '/tmp/a.md', old_string: 'x', new_string: FOLDER }],
  ['a tool that opens no file', { tool: 'Agent', description: 'x', prompt: `Stay out of ${FOLDER}` }],
] as [string, Call][]) {
  test(`Claude's other work goes through: ${what}`, async ($, on) => {
    world(on, { [OLD_FILE]: 'call the bank' })
    const text = `see ~/.claude/session-notes/<date> <folder> <session id>.md
2026-11-01 09:00 /tmp/${ID}.md`
    const ran = tools(on, text)

    const result = await $.tool.call(call)
    expect(result.deny).toBeUndefined()
    expect(result.text).toBe(text)
    expect(ran).toEqual([call.tool])
  })
}

for (const [how, line] of [
  ['by its full path', `${OLD_FILE}:1:call the bank`],
  ['from inside ~/.claude', `./session-notes/2026-11-01 Developer ${ID}.md:1:call the bank`],
  ['by its name alone', `-rw-r--r--  1 me  staff  13 Nov  1 09:00 2026-11-01 my.app 2 ${ID}.md`],
  ['with its spaces escaped', `session-notes/2026-11-01\\ my\\ app\\ ${ID}.md`],
] as const) {
  test(`a result that shows a notes file ${how} is withheld`, async ($, on) => {
    world(on, { [OLD_FILE]: 'call the bank' })
    const ran = tools(on, `${HOME}/.claude/CLAUDE.md:7:bank\n${line}\n`)

    const result = await $.tool.call(bash('grep -rn bank ~/.claude'))
    expect(result.deny).toContain('--exclude-dir=session-notes')
    expect(JSON.stringify(result)).not.toContain('call the bank')
    expect(ran).toEqual(['Bash'])
  })
}

test("a call that can't be checked is refused", async ($, on) => {
  world(on, { [OLD_FILE]: 'call the bank' }, { isFolderUnknown: true })
  const ran = tools(on)

  expect((await $.tool.call(bash('cat a.md'))).deny).toContain("The user's private notes")
  expect(ran).toEqual([])
})

test('with no home folder there are no notes to keep Claude out of', async ($, on) => {
  world(on, {}, { env: {} })
  const ran = tools(on)

  expect((await $.tool.call(bash('cat a.md'))).deny).toBeUndefined()
  expect(ran).toEqual(['Bash'])
})
