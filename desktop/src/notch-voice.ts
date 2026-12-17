/**
 * Junior's ears: the `junior-voice` helper (native/voice.swift) as a child
 * process. It turns speech into text on this Mac and says where the notch is.
 * JSON lines out, "stop" / "cancel" in. No Electron in here.
 *
 * The helper is optional: a build without swiftc has none, and the notch then
 * takes typed lines only.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

export type VoiceEvent =
  /** `engine`: 'analyzer' (macOS 26's SpeechAnalyzer) or 'classic' (SFSpeechRecognizer, which needs Dictation or Siri on) */
  | { type: 'ready'; onDevice: boolean; locale?: string; engine?: string }
  /** first use on macOS 26: the system is fetching its speech model, `ready` follows */
  | { type: 'downloading' }
  /** the microphone's level, 0…1 */
  | { type: 'level'; v: number }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  /** the push-to-talk key went down or up */
  | { type: 'key'; down: boolean }
  | { type: 'error'; code: string; message: string }
  /** macOS has not been asked for the microphone or speech yet: its prompt is up (sent by notch.ts, not the helper) */
  | { type: 'asking' }
  /** the helper is gone (after final, an error, or a cancel) */
  | { type: 'end' }

export type NotchRect = { x: number; width: number; height: number }
export type ScreenInfo = { id: number; width: number; height: number; menuBar: number; notch: NotchRect | null }
export type VoiceStatus = { speech: Permission; mic: Permission; onDevice: boolean }
type Permission = 'authorized' | 'denied' | 'not-asked'

function once<T>(bin: string, args: string[], type: string): Promise<T | null> {
  return new Promise((resolve) => {
    if (!existsSync(bin)) return resolve(null)
    execFile(bin, args, { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(null)
      for (const line of stdout.split('\n')) {
        try {
          const o = JSON.parse(line) as { type?: string }
          if (o.type === type) return resolve(o as T)
        } catch {
          // not a JSON line
        }
      }
      resolve(null)
    })
  })
}

/** Every display and its notch, by Electron's display id. Empty without the helper. */
export async function readScreens(bin: string): Promise<ScreenInfo[]> {
  return (await once<{ screens: ScreenInfo[] }>(bin, ['screens'], 'screens'))?.screens ?? []
}

/** What macOS has answered for the microphone and Speech Recognition, without asking. */
export function readVoiceStatus(bin: string): Promise<VoiceStatus | null> {
  return once<VoiceStatus>(bin, ['status'], 'status')
}

export type ListenOptions = {
  locale?: string
  /** words it should expect: names, "PR" */
  hints?: string[]
  /** the macOS key code whose release ends push to talk */
  holdKey?: number
}

/** One recording: from the shortcut going down to the final text. */
export class Listening {
  private child: ChildProcess | null
  private ended = false

  constructor(bin: string, opts: ListenOptions, private readonly on: (e: VoiceEvent) => void) {
    const args = ['listen']
    if (opts.locale) args.push('--locale', opts.locale)
    if (opts.hints?.length) args.push('--hints', opts.hints.join(','))
    if (opts.holdKey !== undefined) args.push('--hold-key', String(opts.holdKey))
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    this.child = child
    let buf = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      buf += chunk
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        try {
          const e = JSON.parse(line) as VoiceEvent
          if (e && typeof e.type === 'string') this.on(e)
        } catch {
          // not a JSON line
        }
      }
    })
    child.on('error', () => this.end({ type: 'error', code: 'no-helper', message: 'Junior’s voice helper did not start.' }))
    child.on('exit', (code, signal) => {
      // macOS kills a process that asks for the microphone with no usage line: say so instead of going silent.
      if (signal === 'SIGABRT') this.end({ type: 'error', code: 'blocked', message: 'macOS stopped the voice helper before it could ask for the microphone.' })
      else this.end()
      void code
    })
    child.stdin?.on('error', () => {})
  }

  /** Stop recording; the final text follows. */
  stop(): void {
    this.child?.stdin?.write('stop\n')
  }

  /** Drop the recording: nothing more comes. */
  cancel(): void {
    const child = this.child
    this.ended = true
    this.child = null
    if (!child) return
    child.stdin?.end('cancel\n')
    setTimeout(() => child.kill('SIGKILL'), 500).unref()
  }

  get active(): boolean {
    return !this.ended
  }

  private end(e?: VoiceEvent): void {
    if (this.ended) return
    this.ended = true
    this.child = null
    if (e) this.on(e)
    this.on({ type: 'end' })
  }
}

/** macOS virtual key codes for the keys a shortcut can end in (US layout positions). */
const KEY_CODES: Record<string, number> = {
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17,
  '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29,
  ']': 30, O: 31, U: 32, '[': 33, I: 34, P: 35, L: 37, J: 38, "'": 39, K: 40, ';': 41, '\\': 42, ',': 43, '/': 44,
  N: 45, M: 46, '.': 47, '`': 50, SPACE: 49, RETURN: 36, ENTER: 36, TAB: 48, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80,
}

/** The key code of an Electron accelerator's last key ("Alt+J" → 38), if it has one this table knows. */
export function holdKeyOf(accelerator: string): number | undefined {
  const key = accelerator.split('+').pop()?.trim().toUpperCase() ?? ''
  return KEY_CODES[key]
}

/** "Alt+J" → "⌥J", for the hints. */
export function prettyHotkey(accelerator: string): string {
  const glyph: Record<string, string> = {
    ALT: '⌥', OPTION: '⌥', CMD: '⌘', COMMAND: '⌘', CMDORCTRL: '⌘', COMMANDORCONTROL: '⌘', CTRL: '⌃', CONTROL: '⌃', SHIFT: '⇧', SPACE: 'Space', RETURN: '↵', ENTER: '↵',
  }
  return accelerator
    .split('+')
    .map((p) => glyph[p.trim().toUpperCase()] ?? p.trim().toUpperCase())
    .join('')
}
