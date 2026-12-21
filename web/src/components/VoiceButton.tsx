import { LoaderCircle, Mic, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { openSettings } from '../settings.js'
import { startRecording, useVoice, type Recording } from '../voice.js'

type Phase = 'idle' | 'starting' | 'listening' | 'hearing'

/** The shortcut that starts and stops a recording while the box has focus. */
const isVoiceKey = (e: KeyboardEvent) => e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'Space'

/**
 * The mic next to Send (.docs/voice-typing.md). Click (or ⌥Space in the box)
 * to talk, again to stop; the words land in the box at the caret, not sent,
 * so you can fix a word before Enter. Esc while listening throws it away.
 * Before voice typing is set up, the same button opens Settings → Voice.
 */
export function VoiceButton({ boxRef, onText }: { boxRef: RefObject<HTMLTextAreaElement | null>; onText: (text: string) => void }) {
  const voice = useVoice()
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<Recording | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const ready = !!voice?.ready
  // The latest box text, not the one from when the recording started: you may type while it's heard.
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(null), 6000)
    return () => clearTimeout(t)
  }, [error])

  // Release the mic if the box goes away mid-recording.
  useEffect(() => () => rec.current?.cancel(), [])

  const stop = useCallback(async () => {
    const r = rec.current
    if (!r) return
    rec.current = null
    setPhase('hearing')
    try {
      const text = await r.stop()
      if (text) onTextRef.current(text)
      else setError('Didn’t catch that. Try again a little closer to the mic.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPhase('idle')
      btn.current?.style.removeProperty('--level')
      boxRef.current?.focus()
    }
  }, [boxRef])

  const toggle = useCallback(async () => {
    if (!ready) {
      openSettings('voice')
      return
    }
    if (phase === 'listening') return void stop()
    if (phase !== 'idle') return
    setError(null)
    setPhase('starting')
    try {
      rec.current = await startRecording(
        (level) => btn.current?.style.setProperty('--level', level.toFixed(2)),
        () => void stop(),
      )
      setPhase('listening')
    } catch (err) {
      setError((err as Error).message)
      setPhase('idle')
    }
  }, [ready, phase, stop])

  const cancel = useCallback(() => {
    rec.current?.cancel()
    rec.current = null
    setPhase('idle')
    btn.current?.style.removeProperty('--level')
  }, [])

  // ⌥Space in the box toggles; Esc while listening cancels (before the box's own Esc).
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const onKey = (e: KeyboardEvent) => {
      if (isVoiceKey(e)) {
        e.preventDefault()
        void toggle()
      } else if (e.key === 'Escape' && rec.current) {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }
    el.addEventListener('keydown', onKey, true)
    return () => el.removeEventListener('keydown', onKey, true)
  }, [boxRef, toggle, cancel])

  if (!voice || voice.unsupported) return null

  const title =
    phase === 'listening'
      ? 'Stop and type what you said (⌥Space) · Esc to discard'
      : phase === 'hearing'
        ? 'Turning it into text…'
        : ready
          ? 'Voice typing (⌥Space)'
          : voice.download && !voice.download.error
            ? 'The voice model is downloading. Open Settings → Voice'
            : 'Set up voice typing'

  return (
    <span className="voiceWrap">
      <button
        ref={btn}
        type="button"
        id="voiceBtn"
        className={phase}
        onClick={() => void toggle()}
        disabled={phase === 'starting' || phase === 'hearing'}
        title={title}
        aria-label={phase === 'listening' ? 'Stop voice typing' : 'Voice typing'}
        aria-pressed={phase === 'listening'}
      >
        {phase === 'hearing' || phase === 'starting' ? (
          <LoaderCircle size={14} className="spin" aria-hidden="true" />
        ) : phase === 'listening' ? (
          <Square size={10} aria-hidden="true" />
        ) : (
          <Mic size={15} aria-hidden="true" />
        )}
      </button>
      {phase === 'listening' && (
        <span className="voiceLive" role="status">
          Listening…
        </span>
      )}
      {error && (
        <span className="voiceErr" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}
