/**
 * Agent Client Protocol (ACP) session updates as `ProviderEvent`s: the one
 * place that knows which update means what. Pure: no process, no I/O, so a
 * recorded turn can be replayed through it in a test.
 *
 * ACP is the protocol Gemini CLI (`gemini --acp`) and Grok Build
 * (`grok agent stdio`) speak: the agent streams `session/update`
 * notifications (message chunks, thought chunks, tool calls and their
 * updates, a plan) and answers `session/prompt` with a stop reason when the
 * turn ends. The transcript speaks in Claude's shape, so each update is folded
 * into it here, as `codex-events.ts` does for Codex: a command is a `Bash`
 * card, an edit with a diff is an `Edit`/`Write` card (so the Changes view and
 * the turn's touched paths work), a plan is a `TodoWrite`.
 */
import { isEffortLevel, type ModelOption, type RawBlock, type SdkMessage } from '../../shared/protocol.js'
import type { CommandEntry, ProviderEvent, ToolCall } from './types.js'

/** An ACP tool call as an update carries it; later updates fill in fields. */
export type AcpToolCall = {
  toolCallId: string
  title?: string
  kind?: string
  status?: string
  rawInput?: unknown
  rawOutput?: unknown
  locations?: Array<{ path?: string }>
  content?: unknown[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/**
 * An ACP model list as the picker's rows. Both places agents put it are read:
 * `session/new`'s `models` (Gemini) and `initialize`'s `_meta.modelState`
 * (Grok Build), `{ availableModels: [{ modelId, name, description }] }`. A
 * Grok model's `_meta.reasoningEfforts` become its efforts, where Junior has a slot.
 */
export function acpModels(state: unknown): ModelOption[] {
  const list = obj(state).availableModels
  if (!Array.isArray(list)) return []
  return list
    .map(obj)
    .filter((m) => typeof m.modelId === 'string' && m.modelId)
    .map((m) => {
      const meta = obj(m._meta)
      const efforts = (Array.isArray(meta.reasoningEfforts) ? meta.reasoningEfforts : [])
        .map((e) => obj(e).value ?? obj(e).id)
        .filter(isEffortLevel)
      return { id: m.modelId as string, name: str(m.name) || (m.modelId as string), description: str(m.description), efforts }
    })
}

/** The command a call ran, from whatever shape its input has (`command` as a string or argv). */
function commandOf(call: AcpToolCall): string {
  const input = obj(call.rawInput)
  const c = input.command ?? input.cmd
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(String).join(' ')
  return call.title ?? ''
}

const firstPath = (call: AcpToolCall): string => {
  const input = obj(call.rawInput)
  return call.locations?.find((l) => typeof l?.path === 'string')?.path || str(input.file_path) || str(input.path) || str(input.absolute_path)
}

/** The diffs a call carries: `{ type: 'diff', path, oldText, newText }` content blocks. */
function diffsOf(call: AcpToolCall): Array<{ path: string; oldText: string | null; newText: string }> {
  return (call.content ?? [])
    .map(obj)
    .filter((c) => c.type === 'diff' && typeof c.path === 'string')
    .map((c) => ({ path: c.path as string, oldText: typeof c.oldText === 'string' ? c.oldText : null, newText: str(c.newText) }))
}

/**
 * The tool calls an ACP call stands for, in Claude's naming, so the
 * transcript draws its card and the action policy reads it: `execute` is a
 * `Bash` (the destructive-command check sees the real command), an edit one
 * `Edit`/`Write` per diff, `delete` and `move` the shell commands they are.
 */
export function toolCallsOfAcp(call: AcpToolCall): ToolCall[] {
  const id = call.toolCallId
  const input = obj(call.rawInput)
  switch (call.kind) {
    case 'execute':
      return [{ id, name: 'Bash', input: { command: commandOf(call), ...(call.title ? { description: call.title } : {}) } }]
    case 'edit': {
      const diffs = diffsOf(call)
      if (!diffs.length) return [{ id, name: 'Edit', input: { file_path: firstPath(call) } }]
      return diffs.map((d, i) => ({
        id: diffs.length > 1 ? `${id}:${i}` : id,
        ...(d.oldText === null
          ? { name: 'Write', input: { file_path: d.path, content: d.newText } }
          : { name: 'Edit', input: { file_path: d.path, old_string: d.oldText, new_string: d.newText } }),
      }))
    }
    case 'delete':
      return [{ id, name: 'Bash', input: { command: `rm -- ${firstPath(call) || call.title || ''}`.trim(), description: call.title ?? 'Delete' } }]
    case 'move': {
      const from = str(input.source) || str(input.from) || firstPath(call)
      const to = str(input.destination) || str(input.to)
      return [{ id, name: 'Bash', input: { command: `mv -- ${from} ${to}`.trim(), description: call.title ?? 'Move' } }]
    }
    case 'read':
      return [{ id, name: 'Read', input: { file_path: firstPath(call) } }]
    case 'search':
      return [{ id, name: 'Grep', input: { pattern: str(input.pattern) || str(input.query) || call.title || '' } }]
    case 'fetch':
      return str(input.url) ? [{ id, name: 'WebFetch', input: { url: str(input.url) } }] : [{ id, name: 'WebSearch', input: { query: str(input.query) || call.title || '' } }]
    default: {
      // think, switch_mode, other, an MCP tool: named by the tool's own id
      // where the call id carries it (Gemini: `update_topic__call_…`), else
      // its kind; the title the agent gave this one call is its description.
      const tool = /^([A-Za-z][\w-]*?)__/.exec(id)?.[1]
      const name = tool ?? (call.kind && call.kind !== 'other' ? call.kind : 'Tool')
      return [{ id, name, input: { ...input, ...(call.title ? { description: call.title } : {}) } }]
    }
  }
}

/** A finished call's output as text: its text content, else its raw output. */
function outputOf(call: AcpToolCall): string {
  const texts = (call.content ?? [])
    .map(obj)
    .map((c) => (c.type === 'content' ? str(obj(c.content).text) : ''))
    .filter(Boolean)
  if (texts.length) return texts.join('\n')
  if (call.rawOutput === undefined || call.rawOutput === null) return ''
  if (typeof call.rawOutput === 'string') return call.rawOutput
  const raw = obj(call.rawOutput)
  for (const k of ['output', 'stdout', 'result', 'text']) if (typeof raw[k] === 'string') return raw[k] as string
  return JSON.stringify(call.rawOutput)
}

const assistant = (sessionId: string, content: RawBlock[]): SdkMessage => ({
  type: 'assistant',
  session_id: sessionId,
  parent_tool_use_id: null,
  message: { role: 'assistant', content },
})

const user = (sessionId: string, content: RawBlock[]): SdkMessage => ({
  type: 'user',
  session_id: sessionId,
  parent_tool_use_id: null,
  message: { role: 'user', content },
})

/** ACP's stop reasons, and whether each is a turn that finished. */
const STOPS: Record<string, { ok: boolean; text?: string }> = {
  end_turn: { ok: true },
  max_tokens: { ok: true },
  max_turn_requests: { ok: false, text: 'Stopped: too many model requests in one turn.' },
  refusal: { ok: false, text: 'The agent refused to continue.' },
  cancelled: { ok: false, text: 'Interrupted.' },
}

/**
 * The fold of one ACP session's updates. Stateful only in what a turn
 * accumulates (the message and thought text not yet committed, the tool calls
 * seen), so one mapper lives as long as its session.
 */
export function createAcpMapper(sessionId: string) {
  let text = ''
  let thought = ''
  let lastText = ''
  const calls = new Map<string, AcpToolCall>()
  /** calls whose tool_use was emitted / whose result was */
  const shown = new Set<string>()
  const done = new Set<string>()

  /** The text and thinking gathered so far, as one committed assistant message. */
  const flush = (): ProviderEvent[] => {
    const blocks: RawBlock[] = []
    if (thought.trim()) blocks.push({ type: 'thinking', thinking: thought })
    if (text.trim()) {
      blocks.push({ type: 'text', text })
      lastText = text
    }
    text = ''
    thought = ''
    return blocks.length ? [{ kind: 'message', role: 'assistant', toolCalls: [], record: assistant(sessionId, blocks) }] : []
  }

  const callEvent = (call: AcpToolCall): ProviderEvent[] => {
    if (shown.has(call.toolCallId)) return []
    shown.add(call.toolCallId)
    const tc = toolCallsOfAcp(call)
    const blocks: RawBlock[] = tc.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))
    return [{ kind: 'message', role: 'assistant', toolCalls: tc, record: assistant(sessionId, blocks) }]
  }

  const resultEvent = (call: AcpToolCall): ProviderEvent[] => {
    if (done.has(call.toolCallId)) return []
    done.add(call.toolCallId)
    const failed = call.status === 'failed'
    const out = outputOf(call) || (failed ? 'Failed.' : 'Done.')
    const results: RawBlock[] = toolCallsOfAcp(call).map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: out, is_error: failed }))
    return [{ kind: 'message', role: 'user', toolCalls: [], record: user(sessionId, results) }]
  }

  const merge = (u: AcpToolCall): AcpToolCall => {
    const prev = calls.get(u.toolCallId)
    const next: AcpToolCall = { ...prev, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null)) } as AcpToolCall
    calls.set(u.toolCallId, next)
    return next
  }

  return {
    started(model?: string): ProviderEvent {
      return {
        kind: 'started',
        sessionId,
        ...(model ? { model } : {}),
        record: { type: 'system', subtype: 'init', session_id: sessionId, ...(model ? { model } : {}), tools: [], mcp_servers: [] },
      }
    },

    /** The last-seen state of a tool call: a permission request names it by id. */
    call(id: string): AcpToolCall | undefined {
      return calls.get(id)
    },

    /** Merge a permission request's tool call into what is known of it. */
    note(call: AcpToolCall): AcpToolCall {
      return merge(call)
    },

    /** One `session/update` as zero or more events. Unknown kinds map to nothing. */
    update(raw: unknown): ProviderEvent[] {
      const u = obj(raw)
      switch (u.sessionUpdate) {
        case 'agent_message_chunk': {
          const t = str(obj(u.content).text)
          if (!t) return []
          text += t
          return [{ kind: 'stream', record: { type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } } }]
        }
        case 'agent_thought_chunk': {
          thought += str(obj(u.content).text)
          return []
        }
        case 'tool_call': {
          const call = merge(u as unknown as AcpToolCall)
          const out = [...flush(), ...callEvent(call)]
          if (call.status === 'completed' || call.status === 'failed') out.push(...resultEvent(call))
          return out
        }
        case 'tool_call_update': {
          if (typeof u.toolCallId !== 'string') return []
          const call = merge(u as unknown as AcpToolCall)
          const out = [...flush(), ...callEvent(call)]
          if (call.status === 'completed' || call.status === 'failed') out.push(...resultEvent(call))
          return out
        }
        case 'plan': {
          const entries = Array.isArray(u.entries) ? u.entries.map(obj) : []
          if (!entries.length) return []
          const id = `plan-${Date.now()}`
          const todos = entries.map((e) => ({ content: str(e.content), status: str(e.status) || 'pending', activeForm: str(e.content) }))
          const tc: ToolCall = { id, name: 'TodoWrite', input: { todos } }
          return [
            ...flush(),
            { kind: 'message', role: 'assistant', toolCalls: [tc], record: assistant(sessionId, [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos } }]) },
            { kind: 'message', role: 'user', toolCalls: [], record: user(sessionId, [{ type: 'tool_result', tool_use_id: id, content: 'Plan updated.' }]) },
          ]
        }
        case 'available_commands_update': {
          const list = Array.isArray(u.availableCommands) ? u.availableCommands.map(obj) : []
          const commands: CommandEntry[] = list
            .filter((c) => typeof c.name === 'string')
            .map((c) => ({ name: c.name as string, description: str(c.description), argumentHint: str(obj(c.input).hint) }))
          return [{ kind: 'commands', commands, record: { type: 'system', subtype: 'commands_changed', session_id: sessionId, commands: commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint })) } as SdkMessage }]
        }
        default:
          return []
      }
    },

    /**
     * `session/prompt`'s answer: the turn ended. `err` = the request failed
     * (the agent errored or died), its message the turn's result.
     */
    finished(res: unknown, durationMs: number, err?: string): ProviderEvent[] {
      const out = flush()
      const r = obj(res)
      const stop = STOPS[str(r.stopReason)] ?? { ok: !err }
      const ok = !err && stop.ok
      const resultText = err ?? (ok ? lastText : (stop.text ?? lastText))
      const usage = obj(r.usage ?? obj(r._meta).usage)
      const num = (k: string) => (typeof usage[k] === 'number' ? (usage[k] as number) : 0)
      const cached = num('cachedReadTokens') || num('cachedInputTokens')
      const input = num('inputTokens')
      const output = num('outputTokens')
      const total = num('totalTokens') || input + output
      lastText = ''
      calls.clear()
      shown.clear()
      done.clear()
      out.push({
        kind: 'result',
        ok,
        overBudget: false,
        text: resultText,
        tokens: total,
        record: {
          type: 'result',
          subtype: ok ? 'success' : 'error_during_execution',
          is_error: !ok,
          session_id: sessionId,
          result: resultText,
          duration_ms: durationMs,
          num_turns: 1,
          usage: { input_tokens: Math.max(0, input - cached), output_tokens: output, cache_read_input_tokens: cached },
        } as SdkMessage,
      })
      return out
    },
  }
}

export type AcpMapper = ReturnType<typeof createAcpMapper>
