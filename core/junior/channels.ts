/**
 * Channels (.docs/v0.20.md decision 6): a standing context Junior works in.
 * A channel is a folder in the workspace, and the files are the truth:
 *
 *   <workspace>/channels/<slug>/channel.md   frontmatter (title, project, created) + the instructions
 *   <workspace>/channels/<slug>/files/       files attached to the channel
 *   <workspace>/channels/<slug>/notes.md     notes Junior keeps for this channel
 *
 * The rules that make a channel a channel live here, pure and browser-safe:
 *
 * - Isolation: a task in a channel gets that channel's instructions, notes and
 *   a list of its files (paths, never bodies), and nothing from any other
 *   channel. Junior's memory stays shared; that is not decided here.
 * - Routing: Junior's DM sees a compact list (slug, title, first line) and
 *   hands a task to the channel whose purpose matches, else to none.
 * - Reporting up: a task in a channel reports to the DM only when it needs
 *   the user or is blocked. Everything else stays in the channel.
 */
import { dayKey } from './today.js'

/** A channel's slug: lowercase words joined by dashes, at most 48 characters. */
export const CHANNEL_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/

export const isChannelSlug = (v: unknown): v is string => typeof v === 'string' && CHANNEL_SLUG_RE.test(v)

/** A title → a slug. Never empty: a title with no letters or digits becomes "channel". */
export function channelSlug(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '')
  return s || 'channel'
}

/** `base`, or `base-2`, `base-3`… whichever is free. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const tail = `-${n}`
    const s = `${base.slice(0, 48 - tail.length).replace(/-+$/, '')}${tail}`
    if (!taken.has(s)) return s
  }
}

/** The longest instructions a channel may hold, in characters. They ride every task's prompt. */
export const CHANNEL_INSTRUCTIONS_MAX = 8_000
/** How much of notes.md a task's prompt carries: the newest end. */
export const CHANNEL_NOTES_PROMPT_MAX = 3_000
/** Files a prompt lists before "and N more". */
export const CHANNEL_FILES_LISTED = 40
/** The longest one note line may be. */
export const CHANNEL_NOTE_MAX = 400

/** What a task's prompt needs to know about its channel. */
export type ChannelContext = {
  slug: string
  title: string
  instructions: string
  /** notes.md as it is, '' when there is none */
  notes: string
  files: readonly { name: string; path: string }[]
  /** the project its tasks run in, when it has one */
  project?: { name: string; path: string }
}

/** The first non-empty line of the instructions, headings and bullets stripped, cut at `max`. */
export function firstLine(instructions: string, max = 120): string {
  for (const raw of instructions.split('\n')) {
    const t = raw.replace(/^\s*(#+|[-*]|\d+\.)\s*/, '').trim()
    if (!t) continue
    return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
  }
  return ''
}

/** The newest end of the notes, cut on a line boundary. */
function notesTail(notes: string, max = CHANNEL_NOTES_PROMPT_MAX): string {
  const t = notes.trim()
  if (t.length <= max) return t
  const cut = t.slice(t.length - max)
  const nl = cut.indexOf('\n')
  return `(older notes left out; read notes.md for them)\n${nl >= 0 ? cut.slice(nl + 1) : cut}`
}

/**
 * The system-prompt block for a task in a channel: its instructions, its
 * notes and the list of its files. Nothing from another channel ever goes in.
 */
export function channelAppend(ch: ChannelContext, notesPath: string): string {
  const lines = [
    `\n\n## This task is in the #${ch.slug} channel ("${ch.title}")`,
    `A channel is a standing context the user set up. Follow its instructions for this task.`,
    `Other channels exist, but nothing from them applies here.`,
  ]
  if (ch.project) lines.push(`Its project: ${ch.project.name} (${ch.project.path}).`)
  lines.push(``, `### Channel instructions`, ch.instructions.trim() || '(none written yet)')
  lines.push(``, `### Channel files`)
  if (ch.files.length) {
    lines.push(`Read one with your Read tool when the task needs it; they are not loaded here.`)
    for (const f of ch.files.slice(0, CHANNEL_FILES_LISTED)) lines.push(`- ${f.name}: ${f.path}`)
    if (ch.files.length > CHANNEL_FILES_LISTED) lines.push(`- and ${ch.files.length - CHANNEL_FILES_LISTED} more in the same folder`)
  } else lines.push(`(none)`)
  lines.push(``, `### Channel notes`)
  lines.push(`What you noted for this channel before (${notesPath}). Add one with channel_note when you learn something`)
  lines.push(`that will matter to the next task here: a convention, a gotcha, where something lives. One line each.`)
  lines.push(ch.notes.trim() ? notesTail(ch.notes) : '(none yet)')
  return lines.join('\n')
}

/**
 * The context block for one session: its own channel's, or '' when it has
 * none or its channel is gone. The isolation rule in one place: the row's
 * channel is looked up by slug, and only that one is ever rendered.
 */
export function channelContextFor(row: { channel?: string | null }, channels: readonly ChannelContext[], notesPathOf: (slug: string) => string): string {
  if (!row.channel) return ''
  const ch = channels.find((c) => c.slug === row.channel)
  return ch ? channelAppend(ch, notesPathOf(ch.slug)) : ''
}

/** The routing block in Junior's DM: one line per channel, and how to route a hand-off. */
export function channelsForDm(list: readonly { slug: string; title: string; instructions: string }[]): string {
  const lines = [
    `\n\n## Channels`,
    `The user's channels: standing contexts with their own instructions, files and notes. A task in a channel loads`,
    `only that channel's context. When you hand a task off with start_session, pass \`channel\` with the slug of the`,
    `channel whose purpose matches it. When none clearly matches, leave channel out; don't force a fit.`,
    `A task in a channel reports here only when it needs the user or is blocked; the rest stays in the channel.`,
    `To set one up, the user tells you what it is for: ask in one message for its purpose, instructions, files and`,
    `repo, with a suggested answer for each, then create_channel. update_channel changes one, channel_note adds a note.`,
    `This list is as of when this chat started; list_channels has the current ones.`,
  ]
  if (!list.length) lines.push(`(no channels yet)`)
  for (const c of list) {
    const first = firstLine(c.instructions)
    lines.push(`- #${c.slug}: ${c.title}${first ? ` · ${first}` : ''}`)
  }
  return lines.join('\n')
}

/** What happened in a task that might report up to the DM. */
export type ReportKind =
  /** it finished a turn */
  | 'turn'
  /** it waits on the user: a permission prompt or a question */
  | 'waiting'

/**
 * Whether a task's report goes up to Junior's DM (and wakes it). A task with
 * no channel reports as it always has. A task in a channel reports only what
 * needs the user, or that it is blocked: "The main Junior chat posts only
 * when something needs you; everything else stays in the channel."
 */
export function reportsToDm(task: { channel?: string | null; blockedOn?: string | null }, kind: ReportKind, needsYou = false): boolean {
  if (!task.channel) return true
  if (kind === 'waiting') return true
  return needsYou || !!task.blockedOn
}

/** One note line, dated like memory lines: `- 2026-12-17 · text`. Whitespace folds; cut at CHANNEL_NOTE_MAX. */
export function noteLine(raw: string, now: number): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  if (!t) throw new Error('a note needs text')
  if (t.length > CHANNEL_NOTE_MAX) t = `${t.slice(0, CHANNEL_NOTE_MAX - 1).trimEnd()}…`
  return `- ${dayKey(now)} · ${t}`
}

/** notes.md with one more line. A new file starts with its header. */
export function appendNote(existing: string, title: string, line: string): string {
  const head = existing.trim() ? existing.replace(/\n*$/, '\n') : `# Notes for ${title}\n\nNotes Junior keeps for this channel, one per line. Edit or delete lines freely.\n\n`
  return `${head}${line}\n`
}

/** What a channel's sidebar row shows: its open tasks, and whether any needs the user. */
export type ChannelCount = { open: number; needsYou: boolean }

/**
 * Per channel, from the task groups: how many tasks are open (needs you,
 * working, blocked, ready) and whether one needs the user. Channels with no
 * open task are absent.
 */
export function channelCounts(groups: { you: readonly { channel?: string }[]; working: readonly { channel?: string }[]; blocked: readonly { channel?: string }[]; ready: readonly { channel?: string }[] }): Map<string, ChannelCount> {
  const out = new Map<string, ChannelCount>()
  const add = (rows: readonly { channel?: string }[], you: boolean) => {
    for (const r of rows) {
      if (!r.channel) continue
      const c = out.get(r.channel) ?? { open: 0, needsYou: false }
      c.open++
      if (you) c.needsYou = true
      out.set(r.channel, c)
    }
  }
  add(groups.you, true)
  add(groups.working, false)
  add(groups.blocked, false)
  add(groups.ready, false)
  return out
}
