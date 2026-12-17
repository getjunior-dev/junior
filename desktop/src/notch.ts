/**
 * Junior in the notch (.docs/notch.md). A strip that lives under the Mac's
 * notch, in whatever app you are in:
 *
 *  - Hold ⌥J and say one line ("review the PR from Bran"), or tap it and type.
 *    The line goes to Junior's DM, the same chat the app shows.
 *  - The reply drops from the notch as short messages, then folds back.
 *  - At rest it shows how much is at work, and turns orange when something
 *    waits on you. Click a message, or press ⌘↵, to open the full chat.
 *
 * One transparent window, always on top, sized for the strip at its largest
 * and click-through everywhere the strip isn't, so the animation is all CSS and
 * the window never resizes. It can't take the keyboard except while you are
 * saying or typing a line: a message arriving never steals a keystroke. It
 * still takes clicks and the wheel while the pointer is on the strip.
 *
 * The parts: notch-voice.ts (speech to text on this Mac, and where the notch
 * is), notch-link.ts (the socket to the daemon), notch-fold.ts (events into
 * messages), notch.html (the strip itself).
 */
import { app, BrowserWindow, globalShortcut, ipcMain, screen, shell, type Display, type MenuItemConstructorOptions, type Rectangle } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PORT } from './daemon.js'
import { NotchLink, type LinkEvent, type Via } from './notch-link.js'
import { holdKeyOf, Listening, prettyHotkey, readScreens, readVoiceStatus, type ScreenInfo, type VoiceEvent } from './notch-voice.js'

const here = path.dirname(fileURLToPath(import.meta.url))
/** The strip at its largest. The window is this big all the time. */
const WIN = { width: 640, height: 460 }
const DEFAULT_HOTKEY = 'Alt+J'

type Prefs = {
  /** the strip shows at rest (off: it appears only while you talk to it or it has news) */
  show: boolean
  /** leave the strip out of screen shares and recordings */
  hideFromCapture: boolean
  hotkey: string
}
const DEFAULT_PREFS: Prefs = { show: true, hideFromCapture: false, hotkey: DEFAULT_HOTKEY }

export type NotchDeps = {
  /** The workspace in front ('' = none yet: the daemon's default). */
  workspace: () => string
  /** A Junior window has the keyboard: news is already in front of the user. */
  appFocused: () => boolean
  /** Bring the app forward on a page: a hash route in a workspace. */
  openPage: (workspace: string, route: string) => void
}

let deps: NotchDeps | null = null
let win: BrowserWindow | null = null
let link: NotchLink | null = null
let prefs: Prefs = { ...DEFAULT_PREFS }
let listening: Listening | null = null
let screens: ScreenInfo[] = []
/** The window has the keyboard: a line is being said or typed. */
let composing = false
let hotkeyOk = false
/** The latest of each, replayed when the page (re)loads. */
const last: { face?: LinkEvent; counts?: LinkEvent; online?: LinkEvent } = {}
/** Turns whose messages are not shown because the app was in front when they began. */
const muted = new Set<number>()

const prefsFile = () => path.join(app.getPath('userData'), 'notch.json')

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) as Partial<Prefs>
    return {
      show: p.show !== false,
      hideFromCapture: p.hideFromCapture === true,
      hotkey: typeof p.hotkey === 'string' && p.hotkey.trim() ? p.hotkey.trim() : DEFAULT_HOTKEY,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

function savePrefs() {
  try {
    fs.mkdirSync(path.dirname(prefsFile()), { recursive: true })
    fs.writeFileSync(prefsFile(), JSON.stringify(prefs, null, 2))
  } catch {
    // a lost preference is not worth an error dialog
  }
}

/** The voice helper: beside the app's resources when packaged, in native/bin in a checkout. */
function voiceBin(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'native', 'junior-voice') : path.join(here, '..', 'native', 'bin', 'junior-voice')
}

const hasVoice = () => fs.existsSync(voiceBin())

// ---- where the strip sits

/** The display with a notch if there is one (the built-in screen), else the primary. */
function home(): { display: Display; info: ScreenInfo | null } {
  const all = screen.getAllDisplays()
  for (const d of all) {
    const info = screens.find((s) => s.id === d.id)
    if (info?.notch) return { display: d, info }
  }
  const display = screen.getPrimaryDisplay()
  return { display, info: screens.find((s) => s.id === display.id) ?? null }
}

function place() {
  if (!win || win.isDestroyed()) return
  const { display, info } = home()
  const b = display.bounds
  // Centred on the notch (it is not always dead centre), flush with the top edge of the screen.
  const centre = info?.notch ? info.notch.x + info.notch.width / 2 : b.width / 2
  win.setBounds({ x: Math.round(b.x + centre - WIN.width / 2), y: b.y, ...WIN })
  send({
    type: 'config',
    notch: info?.notch ? { width: info.notch.width, height: info.notch.height } : null,
    menuBar: info?.menuBar ?? Math.max(24, display.workArea.y - b.y),
    hotkey: hotkeyOk ? prettyHotkey(prefs.hotkey) : '',
    voice: hasVoice(),
    show: prefs.show,
  })
}

async function measure() {
  screens = await readScreens(voiceBin())
  place()
}

// ---- where the pointer is

/** The strip's box inside the window, as the page last drew it. */
let strip: Rectangle | null = null
/** The pointer is on the strip: only then does the window take clicks and the wheel. */
let over = false
let hitTimer: ReturnType<typeof setInterval> | null = null

/**
 * The window is click-through everywhere but on the strip. The main process decides that from
 * where the pointer is. The page's own mouseenter is only a hint to look now: a window that never
 * takes focus isn't promised the pointer's moves, and a missed one left the strip unclickable.
 */
function syncHit() {
  if (!win || win.isDestroyed()) return
  let now = false
  if (strip && win.isVisible()) {
    const p = screen.getCursorScreenPoint()
    const b = win.getBounds()
    const x = p.x - b.x - strip.x
    const y = p.y - b.y - strip.y
    now = x >= 0 && x < strip.width && y >= 0 && y < strip.height
  }
  if (now === over) return
  over = now
  win.setIgnoreMouseEvents(!over, { forward: true })
  send({ type: 'hover', over })
}

// ---- the window

/** The page is listening. Not `isLoading()`: that is still true inside did-finish-load, which dropped the replay. */
let pageReady = false

function send(e: unknown) {
  if (win && !win.isDestroyed() && pageReady) win.webContents.send('notch:event', e)
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    ...WIN,
    type: 'panel',
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // A borderless window: macOS keeps any other kind below the menu bar.
    roundedCorners: false,
    enableLargerThanScreen: true,
    focusable: false,
    // The strip is never the key window, and macOS spends a click on a window that isn't key on
    // bringing it forward. Without this no button on the strip ever hears its click.
    acceptFirstMouse: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  // Above the menu bar, on every Space, over full-screen apps. skipTransformProcessType: without it
  // Electron turns the whole app into a menu-bar-only one to get there, and Junior loses its Dock icon.
  // A panel doesn't need that to sit over a full-screen app.
  w.setAlwaysOnTop(true, 'screen-saver')
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  // Click-through until the pointer is on the strip (syncHit).
  w.setIgnoreMouseEvents(true, { forward: true })
  w.setContentProtection(prefs.hideFromCapture)
  w.on('blur', () => {
    // Clicked away mid-line: put the line away, keep whatever messages are showing.
    if (composing) endCompose('blur')
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('did-start-loading', () => {
    pageReady = false
    strip = null
    syncHit()
  })
  w.webContents.on('did-finish-load', () => {
    pageReady = true
    place()
    for (const e of [last.online, last.face, last.counts]) if (e) send(e)
    w.showInactive()
  })
  void w.loadFile(path.join(here, 'notch.html'))
  return w
}

// ---- a line being said or typed

function beginCompose(mode: 'voice' | 'type') {
  if (!win || win.isDestroyed()) return
  link?.retarget()
  composing = true
  win.setFocusable(true)
  win.show()
  win.focus()
  const voice = mode === 'voice' && hasVoice()
  send({ type: 'open', mode: voice ? 'voice' : 'type' })
  if (voice) startVoice()
}

/** The keyboard goes back to the app you were in; the strip stays where it is. */
function endCompose(why: 'sent' | 'closed' | 'blur') {
  if (!composing) return
  composing = false
  stopVoice(true)
  if (!win || win.isDestroyed()) return
  if (why === 'blur') send({ type: 'close' })
  // blur() takes the window out and puts it back unfocused, so the app underneath has the keyboard again.
  if (why !== 'blur') win.blur()
  win.setFocusable(false)
  if (!win.isVisible()) win.showInactive()
}

function startVoice() {
  stopVoice(true)
  const hints = ['Junior', 'PR', 'pull request', 'Slack', 'GitHub', 'Linear', 'repo', 'CI']
  const name = (last.face as { face?: { name?: string } } | undefined)?.face?.name
  if (name && !hints.includes(name)) hints.unshift(name)
  const mine = new Listening(voiceBin(), { hints, holdKey: holdKeyOf(prefs.hotkey) }, (ev: VoiceEvent) => {
    if (listening !== mine) return
    if (ev.type === 'end') listening = null
    send({ type: 'voice', ev })
  })
  listening = mine
  // First use: macOS shows its own prompt and the helper waits on it. Say that, instead of a strip that looks stuck.
  void readVoiceStatus(voiceBin()).then((s) => {
    if (listening === mine && s && (s.speech === 'not-asked' || s.mic === 'not-asked')) send({ type: 'voice', ev: { type: 'asking' } })
  })
}

function stopVoice(cancel: boolean) {
  const l = listening
  if (!l) return
  if (cancel) {
    listening = null
    l.cancel()
  } else l.stop()
}

function onHotkey() {
  if (composing) send({ type: 'hotkey' })
  else beginCompose('voice')
}

function registerHotkey() {
  hotkeyOk = false
  try {
    hotkeyOk = globalShortcut.register(prefs.hotkey, onHotkey)
  } catch {
    hotkeyOk = false
  }
  if (!hotkeyOk) console.warn(`notch: ${prefs.hotkey} is taken by another app; use the menu-bar icon → Talk to Junior`)
}

// ---- what the daemon says

function onLink(e: LinkEvent) {
  if (e.type === 'face') last.face = e
  if (e.type === 'counts') last.counts = e
  if (e.type === 'online') last.online = e
  // News while the app is in front is already in front of you: the strip keeps the count and says nothing.
  if (e.type === 'turn' && e.origin === 'report' && deps?.appFocused()) muted.add(e.turn)
  if ('turn' in e && muted.has(e.turn)) {
    if (e.type === 'done') muted.delete(e.turn)
    return
  }
  if (e.type === 'needs' && deps?.appFocused()) return
  send(e)
}

// ---- lifecycle

export function startNotch(d: NotchDeps) {
  if (process.platform !== 'darwin') return
  deps = d
  prefs = loadPrefs()
  registerHotkey()
  link = new NotchLink({ port: PORT, workspace: d.workspace, emit: onLink })
  link.start()

  ipcMain.handle('notch:send', async (_e, raw: unknown, via: unknown) => {
    const text = typeof raw === 'string' ? raw : ''
    const how: Via = via === 'voice' ? 'voice' : 'notch'
    const res = await (link?.send(text, how) ?? Promise.resolve({ ok: false as const, error: 'Junior isn’t answering.' }))
    if (res.ok) endCompose('sent')
    return res
  })
  ipcMain.on('notch:open', (_e, mode: unknown) => beginCompose(mode === 'voice' ? 'voice' : 'type'))
  ipcMain.on('notch:close', () => endCompose('closed'))
  ipcMain.on('notch:voice', (_e, what: unknown) => {
    if (what === 'start') startVoice()
    else if (what === 'stop') stopVoice(false)
    else stopVoice(true)
  })
  // Where the strip is drawn, and the page's hint that the pointer crossed its edge.
  ipcMain.on('notch:rect', (_e, r: unknown) => {
    const q = (r ?? {}) as Record<string, unknown>
    const box = [q.x, q.y, q.width, q.height]
    if (!box.every((v) => typeof v === 'number' && Number.isFinite(v))) return
    const [x, y, width, height] = box as number[]
    strip = { x, y, width, height }
    syncHit()
  })
  ipcMain.on('notch:hit', () => syncHit())
  ipcMain.on('notch:expand', (_e, sessionId: unknown) => {
    endCompose('closed')
    const route = typeof sessionId === 'string' && /^[\w-]{6,80}$/.test(sessionId) ? sessionId : '/agents/junior'
    deps?.openPage(last.online && last.online.type === 'online' ? last.online.workspace : '', route)
  })
  ipcMain.on('notch:link', (_e, url: unknown) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
  ipcMain.on('notch:settings', (_e, pane: unknown) => {
    // Dictation lives under Keyboard: macOS runs no speech recognition while it (and Siri) is off.
    if (pane === 'dictation') return void shell.openExternal('x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Dictation')
    const anchor = pane === 'speech' ? 'Privacy_SpeechRecognition' : 'Privacy_Microphone'
    void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`)
  })

  win = createWindow()
  hitTimer = setInterval(syncHit, 60)
  void measure()
  // A display plugged in, unplugged or rearranged: find the notch again.
  screen.on('display-added', () => void measure())
  screen.on('display-removed', () => void measure())
  screen.on('display-metrics-changed', () => void measure())
}

export function stopNotch() {
  if (hitTimer) clearInterval(hitTimer)
  globalShortcut.unregister(prefs.hotkey)
  stopVoice(true)
  link?.stop()
}

/** The window in front changed its workspace: Junior in the notch is that workspace's. */
export function notchRetarget() {
  link?.retarget()
}

/** The menu-bar icon's rows for the notch. */
export function notchMenu(): MenuItemConstructorOptions[] {
  if (process.platform !== 'darwin' || !deps) return []
  return [
    // Shown, not registered: the global shortcut already answers it.
    { label: 'Talk to Junior…', ...(hotkeyOk ? { accelerator: prefs.hotkey, registerAccelerator: false } : {}), click: () => beginCompose('voice') },
    {
      label: 'Show Junior in the notch',
      type: 'checkbox',
      checked: prefs.show,
      click: (item) => {
        prefs.show = item.checked
        savePrefs()
        place()
      },
    },
    {
      label: 'Hide the notch from screen sharing',
      type: 'checkbox',
      checked: prefs.hideFromCapture,
      click: (item) => {
        prefs.hideFromCapture = item.checked
        savePrefs()
        win?.setContentProtection(item.checked)
      },
    },
  ]
}
