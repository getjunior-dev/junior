/**
 * The mini chat (.docs/mini-chat.md): a small Junior chat window over any app,
 * on any screen. ⌥J (Alt+J on Windows) opens it; you type one line, it goes to
 * Junior's DM, the same chat the app shows, and the reply comes back as a few
 * short messages. Esc hides it. The expand button opens the full app on the DM.
 *
 * It replaced Junior in the notch (Dec 2026): not every Mac has a notch, people
 * work on external screens, and a Windows app is coming. Nothing in here is
 * Mac-only; the few Mac touches (a panel, every Space) are guarded.
 *
 * The parts: mini-link.ts (the socket to the daemon), mini-fold.ts (events
 * into messages), mini.html (the window's page).
 */
import { app, BrowserWindow, globalShortcut, ipcMain, screen, shell, systemPreferences, type MenuItemConstructorOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PORT } from './daemon.js'
import { MiniLink, type LinkEvent } from './mini-link.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const WIDTH = 560
/** The page's height bounds: header and input alone, and with the feed at its tallest. */
const MIN_H = 104
const MAX_H = 440
const DEFAULT_HOTKEY = 'Alt+J'
const mac = process.platform === 'darwin'

export type MiniDeps = {
  /** The workspace in front ('' = none yet: the daemon's default). */
  workspace: () => string
  /** Bring the app forward on a page: a hash route in a workspace. */
  openPage: (workspace: string, route: string) => void
}

let deps: MiniDeps | null = null
let win: BrowserWindow | null = null
let link: MiniLink | null = null
let hotkey = DEFAULT_HOTKEY
let hotkeyOk = false
/** The page is listening. Not `isLoading()`: that is still true inside did-finish-load. */
let pageReady = false
/** Everything the page has been told, replayed when it (re)loads. */
const sent: LinkEvent[] = []
/** macOS is asking for the microphone: its prompt takes focus, and that blur must not put the window away. */
let askingMic = false
const last: { face?: LinkEvent; counts?: LinkEvent; online?: LinkEvent } = {}

/** `<userData>/mini.json`: `{ "hotkey": "Alt+J" }`. No UI for it yet. */
function loadHotkey(): string {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'mini.json'), 'utf8')) as { hotkey?: unknown }
    return typeof p.hotkey === 'string' && p.hotkey.trim() ? p.hotkey.trim() : DEFAULT_HOTKEY
  } catch {
    return DEFAULT_HOTKEY
  }
}

/** An accelerator as the page shows it: ⌥J on a Mac, Alt+J elsewhere. */
export function prettyHotkey(accel: string, onMac = mac): string {
  const parts = accel.split('+').map((p) => p.trim())
  if (!onMac) return parts.map((p) => (p === 'CommandOrControl' || p === 'CmdOrCtrl' ? 'Ctrl' : p)).join('+')
  const sym: Record<string, string> = { Alt: '⌥', Option: '⌥', Shift: '⇧', Command: '⌘', Cmd: '⌘', CommandOrControl: '⌘', CmdOrCtrl: '⌘', Control: '⌃', Ctrl: '⌃' }
  return parts.map((p) => sym[p] ?? p).join('')
}

function send(e: unknown) {
  if (win && !win.isDestroyed() && pageReady) win.webContents.send('mini:event', e)
}

// ---- the window

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: WIDTH,
    height: MIN_H,
    // A panel takes the keyboard without bringing Junior.app forward: the app you were in stays put.
    ...(mac ? { type: 'panel' as const } : {}),
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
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
  w.setAlwaysOnTop(true, 'floating')
  // On whichever Space you are in, over full-screen apps too. skipTransformProcessType: without it
  // Electron turns the whole app into a menu-bar-only one and Junior loses its Dock icon.
  if (mac) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  // A click anywhere outside it (another app, the desktop, any screen) puts it away, like Esc. The feed stays.
  w.on('blur', () => {
    if (!askingMic) hideMini()
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('did-start-loading', () => {
    pageReady = false
  })
  w.webContents.on('did-finish-load', () => {
    pageReady = true
    send({ type: 'config', hotkey: hotkeyOk ? prettyHotkey(hotkey) : '', mac })
    for (const e of [last.online, last.face, last.counts, ...sent]) if (e) send(e)
  })
  void w.loadFile(path.join(here, 'mini.html'))
  return w
}

/** Centred on the display the pointer is on, a quarter of the way down, where Spotlight sits. */
function place(w: BrowserWindow) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const { height } = w.getBounds()
  w.setBounds({ x: Math.round(area.x + (area.width - WIDTH) / 2), y: Math.round(area.y + area.height / 4), width: WIDTH, height })
}

/** ⌥J: open it, bring it back to the keyboard, or put it away. */
export function toggleMini() {
  if (!deps) return
  const w = win && !win.isDestroyed() ? win : (win = createWindow())
  if (w.isVisible() && w.isFocused()) return hideMini()
  link?.retarget()
  if (!w.isVisible()) place(w)
  const open = () => {
    w.show()
    w.focus()
    send({ type: 'open' })
  }
  if (!pageReady) w.webContents.once('did-finish-load', open)
  else open()
}

function hideMini() {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  // The keyboard goes back to the app underneath: a panel never took Junior.app forward.
  win.hide()
}

/** The page grew or shrank: the window follows, its top edge where it is. */
function resize(h: number) {
  if (!win || win.isDestroyed()) return
  const height = Math.round(Math.min(MAX_H, Math.max(MIN_H, h)))
  const b = win.getBounds()
  if (b.height !== height) win.setBounds({ ...b, height })
}

// ---- what the daemon says

function onLink(e: LinkEvent) {
  if (e.type === 'face') last.face = e
  else if (e.type === 'counts') last.counts = e
  else if (e.type === 'online') last.online = e
  else {
    // The feed's events, kept so a reloaded page draws the same feed. The page holds 20 rows; this holds a few turns.
    sent.push(e)
    if (sent.length > 400) sent.splice(0, sent.length - 400)
  }
  send(e)
}

// ---- lifecycle

export function startMini(d: MiniDeps) {
  deps = d
  hotkey = loadHotkey()
  try {
    hotkeyOk = globalShortcut.register(hotkey, toggleMini)
  } catch {
    hotkeyOk = false
  }
  if (!hotkeyOk) console.warn(`mini chat: ${hotkey} is taken by another app; use the menu-bar icon → Talk to Junior`)
  link = new MiniLink({ port: PORT, workspace: d.workspace, emit: onLink })
  link.start()

  ipcMain.handle('mini:send', async (_e, raw: unknown) => {
    const text = typeof raw === 'string' ? raw : ''
    return link?.send(text, 'mini') ?? { ok: false as const, error: 'Junior isn’t answering.' }
  })
  // Voice typing (.docs/voice-typing.md): the page records, the daemon's whisper.cpp hears it.
  ipcMain.handle('mini:voice', () => voiceCall('GET', '/api/voice'))
  ipcMain.handle('mini:warm', () => voiceCall('POST', '/api/voice/warm'))
  ipcMain.handle('mini:transcribe', (_e, pcm: unknown, raw: unknown) => {
    if (!(pcm instanceof ArrayBuffer) && !ArrayBuffer.isView(pcm)) return { ok: false, error: 'no audio' }
    const body = pcm instanceof ArrayBuffer ? new Uint8Array(pcm) : new Uint8Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer)
    const o = (raw && typeof raw === 'object' ? raw : {}) as { partial?: unknown; context?: unknown }
    const context = typeof o.context === 'string' ? o.context.slice(-300) : ''
    return voiceCall('POST', `/api/voice/transcribe${o.partial === true ? '?partial=1' : ''}`, body, 120_000, context)
  })
  ipcMain.handle('mini:mic', async () => {
    if (!mac) return true
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true
    askingMic = true
    try {
      return await systemPreferences.askForMediaAccess('microphone')
    } finally {
      askingMic = false
      if (win && !win.isDestroyed() && win.isVisible()) win.focus()
    }
  })
  ipcMain.on('mini:voice-setup', () => {
    hideMini()
    deps?.openPage(last.online?.type === 'online' ? last.online.workspace : '', '/settings/voice')
  })
  ipcMain.on('mini:hide', () => hideMini())
  ipcMain.on('mini:size', (_e, h: unknown) => {
    if (typeof h === 'number' && Number.isFinite(h)) resize(h)
  })
  ipcMain.on('mini:expand', (_e, sessionId: unknown) => {
    hideMini()
    const route = typeof sessionId === 'string' && /^[\w-]{6,80}$/.test(sessionId) ? sessionId : '/dm'
    deps?.openPage(last.online?.type === 'online' ? last.online.workspace : '', route)
  })
  ipcMain.on('mini:link', (_e, url: unknown) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) void shell.openExternal(url)
  })

  win = createWindow()
}

/** One call to the daemon's voice routes, in the workspace the mini chat talks to. */
async function voiceCall(method: 'GET' | 'POST', route: string, body?: Uint8Array<ArrayBuffer>, timeout = 8000, context = ''): Promise<unknown> {
  const ws = last.online?.type === 'online' ? last.online.workspace : ''
  const url = new URL(route, `http://127.0.0.1:${PORT}`)
  if (ws) url.searchParams.set('workspace', ws)
  try {
    const res = await fetch(url, {
      method,
      ...(body
        ? { body, headers: { 'content-type': 'application/octet-stream', ...(context ? { 'x-voice-context': encodeURIComponent(context) } : {}) } }
        : {}),
      signal: AbortSignal.timeout(timeout),
    })
    return await res.json()
  } catch {
    return { ok: false, error: 'Junior isn’t answering.' }
  }
}

export function stopMini() {
  if (hotkeyOk) globalShortcut.unregister(hotkey)
  link?.stop()
}

/** The window in front changed its workspace: the mini chat is that workspace's. */
export function miniRetarget() {
  link?.retarget()
}

/** The menu-bar icon's row for the mini chat. */
export function miniMenu(): MenuItemConstructorOptions[] {
  if (!deps) return []
  // Shown, not registered: the global shortcut already answers it.
  return [{ label: 'Talk to Junior…', ...(hotkeyOk ? { accelerator: hotkey, registerAccelerator: false } : {}), click: toggleMini }]
}
