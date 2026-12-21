import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Where live voice typing sits in the box's text: [start, settled) is settled, [settled, end) a guess. */
export type LiveRange = { start: number; settled: number; end: number }

/** The textarea styles the mirror copies, so its words land exactly under the box's. */
const COPIED = [
  'font',
  'letterSpacing',
  'wordSpacing',
  'lineHeight',
  'textIndent',
  'textTransform',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'boxSizing',
  'tabSize',
] as const

/**
 * Live voice typing's words, drawn under the box (.docs/voice-typing.md →
 * Live text). A textarea can't colour part of its text, so while you talk
 * the box's own text goes transparent (`#box.dictating`) and this layer,
 * sized and scrolled like the box, draws it: the guess still being heard in
 * grey, everything else as usual. The CommandPill trick, for a whole text.
 */
export function VoiceMirror({ boxRef, text, live }: { boxRef: RefObject<HTMLTextAreaElement | null>; text: string; live: LiveRange }) {
  const el = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const box = boxRef.current
    const m = el.current
    if (!box || !m) return
    const sync = () => {
      const cs = getComputedStyle(box)
      for (const k of COPIED) m.style[k] = cs[k]
      m.style.top = `${box.offsetTop}px`
      m.style.left = `${box.offsetLeft}px`
      m.style.width = `${box.offsetWidth}px`
      m.style.height = `${box.offsetHeight}px`
      // The newest words are at the bottom: keep them in sight.
      if (box.scrollHeight > box.clientHeight) box.scrollTop = box.scrollHeight
      m.scrollTop = box.scrollTop
    }
    sync()
    // The box autosizes after this render: follow it once it has.
    const raf = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(raf)
  }, [boxRef, text, live])

  return (
    <div ref={el} className="voiceMirror" aria-hidden="true">
      {text.slice(0, live.settled)}
      <span className="guess">{text.slice(live.settled, live.end)}</span>
      {text.slice(live.end)}
      {'\u200b'}
    </div>
  )
}
