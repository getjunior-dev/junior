/**
 * Junior's messages: a reply cut into the short messages a chat shows, and the
 * mark on a line sent from the mini chat (desktop/src/mini.ts), the small
 * window ⌥J opens over any app.
 *
 * A message sent from there carries `via`. The transcript marks it, and the
 * model gets one note with it (never shown), so the reply fits a small window
 * a person glances at: a few one-line messages instead of one long answer.
 * Pure and browser-safe.
 */

/**
 * Where a message was sent from outside the app. 'mini': typed in the mini
 * chat. 'voice' and 'notch' are from the notch it replaced (Dec 2026): they
 * still parse, so old transcripts keep their mark.
 */
export type MessageVia = 'mini' | 'voice' | 'notch'

export const isMessageVia = (v: unknown): v is MessageVia => v === 'mini' || v === 'voice' || v === 'notch'

/** The transcript's mark on such a message. */
export const VIA_LABEL: Record<MessageVia, string> = { mini: 'sent from mini chat', voice: 'said to the notch', notch: 'typed in the notch' }

/** The note the model gets after a message from outside the app. */
export function miniNote(via: MessageVia): string {
  return [
    `(Sent from the mini chat: the user ${via === 'voice' ? 'said' : 'typed'} this without opening the app, and reads your reply in a small window over whatever they are doing.`,
    'Reply as short separate messages with a blank line between them, three at most. Each is one plain line they can take in at a glance:',
    'what you understood and are doing about it, then the outcome or what waits for them.',
    'No lists, tables, headings or code blocks. The detail belongs in the thread, where they can open it.',
    ...(via === 'voice'
      ? ['It was dictated, so a name or a word may be misheard. Match it to the people, repos, PRs and tickets you know, and say which one you took it for.']
      : []),
  ].join(' ') + ')'
}

/**
 * A reply cut at its blank lines; a fenced code block stays whole. The mini
 * chat sends each one out as it completes (desktop/src/mini-fold.ts keeps a copy).
 */
export function splitParagraphs(text: string): string[] {
  const out: string[] = []
  let cur: string[] = []
  let fenced = false
  const flush = () => {
    const s = cur.join('\n').replace(/\s+$/, '')
    if (s.trim()) out.push(s)
    cur = []
  }
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    if (!fenced && !line.trim()) flush()
    else cur.push(line)
  }
  flush()
  return out
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/
/** A heading, or one line ending in a colon: it introduces what follows. */
const leadsOn = (s: string): boolean => !s.includes('\n') && (/^#{1,6}\s/.test(s) || /:$/.test(s))

/**
 * A reply as the messages a chat shows: one bubble per paragraph. What is one
 * thought stays one bubble: a list with blank lines between its items, an
 * item's indented continuation, and a heading or "…:" line with what it leads into.
 */
export function splitMessages(text: string): string[] {
  const out: string[] = []
  // the last bubble ends in a list / in a lead-in
  let inList = false
  let leading = false
  for (const part of splitParagraphs(text)) {
    const item = LIST_ITEM.test(part)
    const continues: boolean = inList && (item || /^\s{2,}\S/.test(part))
    if (out.length && (leading || continues)) out[out.length - 1] += `\n\n${part}`
    else out.push(part)
    inList = item || continues
    leading = leadsOn(part.trim())
  }
  return out.map((s) => s.trim())
}
