/**
 * What a working task is doing now, for its sidebar row's second line
 * (v0.20 vision, section 3): "Running npm test", "Editing ChannelPage.tsx",
 * "Waiting on CI". By default it is the task's latest tool call, turned into a
 * short phrase; a task that says it with set_status replaces that phrase until
 * its turn ends. Pure: the server folds a task's events through `doingOf`.
 */
import type { SessionEvent } from '../../shared/protocol.js'

export type Doing = {
  text: string
  /** when this phrase started (epoch ms): the row shows "· 3 min" from it */
  since: number
  /** said by the task itself (set_status), so a tool call doesn't replace it */
  said?: true
}

const MAX = 60
const cut = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > MAX ? `${one.slice(0, MAX - 1).trimEnd()}…` : one
}
const base = (p: unknown) => (typeof p === 'string' && p ? p.split('/').filter(Boolean).pop() ?? p : null)

/** CI waits read as waiting, whatever command does the waiting. */
const CI_WAIT = /\bgh\s+(pr\s+checks|run\s+watch)\b|\bgh\s+run\s+view\b.*--watch/

/** A shell command as a phrase: the first command, without env, cd or sudo in front. */
function commandPhrase(command: string): string {
  if (CI_WAIT.test(command)) return 'Waiting on CI'
  const first = command
    .split(/&&|\|\||;|\n/)
    .map((s) => s.trim())
    .find((s) => s && !/^cd\s/.test(s)) ?? command
  const bare = first.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, '').replace(/^sudo\s+/, '')
  return cut(`Running ${bare}`)
}

/**
 * One tool call as a phrase, or null when it says nothing worth a line (a to-do
 * list, a question to the user, the task's own status call).
 */
export function toolPhrase(name: string, input: Record<string, unknown>): string | null {
  switch (name) {
    case 'Bash':
      return typeof input.command === 'string' ? commandPhrase(input.command) : 'Running a command'
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editing ${base(input.file_path ?? input.notebook_path) ?? 'a file'}`
    case 'Write':
      return `Writing ${base(input.file_path) ?? 'a file'}`
    case 'Read':
      return `Reading ${base(input.file_path) ?? 'a file'}`
    case 'Grep':
    case 'Glob':
    case 'LS':
      return 'Searching the code'
    case 'WebSearch':
      return 'Searching the web'
    case 'WebFetch':
      return 'Reading a web page'
    case 'Agent':
    case 'Task':
      return typeof input.description === 'string' && input.description ? cut(`Helper: ${input.description}`) : 'Working with a helper'
    case 'TodoWrite':
    case 'AskUserQuestion':
    case 'ExitPlanMode':
    case 'mcp__junior__set_status':
      return null
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp) {
    if (mcp[1] === 'junior') return null
    const server = mcp[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')
    return cut(`Using ${server}`)
  }
  return null
}

/**
 * Fold one event into what the task is doing: the next Doing, null to clear it
 * (the turn ended), or undefined when the event changes nothing. A phrase the
 * task said itself stays until its turn ends; the same phrase again keeps its clock.
 */
export function doingOf(prev: Doing | undefined, event: SessionEvent, now: number): Doing | null | undefined {
  if (event.kind !== 'sdk') return undefined
  const m = event.message as { type?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } }
  if (m.type === 'result') return null
  // A subagent's calls are its own; the helper's line already says it.
  if (m.type !== 'assistant' || m.parent_tool_use_id || !Array.isArray(m.message?.content)) return undefined
  let next: Doing | null | undefined
  for (const b of m.message.content as { type?: string; name?: unknown; input?: unknown }[]) {
    if (b?.type !== 'tool_use' || typeof b.name !== 'string') continue
    const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>
    if (b.name === 'mcp__junior__set_status' && typeof input.text === 'string' && input.text.trim()) {
      const text = cut(input.text)
      next = prev?.said && prev.text === text ? prev : { text, since: now, said: true }
      continue
    }
    if ((next ?? prev)?.said) continue
    const text = toolPhrase(b.name, input)
    if (text) next = prev && prev.text === text ? prev : { text, since: now }
  }
  return next === prev ? undefined : next
}
