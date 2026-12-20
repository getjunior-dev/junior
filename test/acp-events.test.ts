/**
 * ACP events (server/providers/acp-events.ts): a turn as Gemini CLI and Grok
 * Build stream it over the Agent Client Protocol, folded into the normalised
 * union: text deltas, a Bash card with its output, an Edit card from a diff,
 * the result. Plus the model lists both agents report, and the MCP configs
 * handed to them.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpModels, createAcpMapper, toolCallsOfAcp } from '../server/providers/acp-events.js'
import { acpMcpServers } from '../server/providers/acp.js'
import type { ProviderEvent } from '../server/providers/types.js'

const SID = '86064e2b-7295-4be8-81ae-23775fe0e1f2'

const UPDATES: unknown[] = [
  { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Look at the file first.' } },
  { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Checking ' } },
  { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'the tests.' } },
  { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Run tests', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } },
  { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok 12' } }] },
  {
    sessionUpdate: 'tool_call',
    toolCallId: 'c2',
    title: 'Edit a.ts',
    kind: 'edit',
    status: 'in_progress',
    locations: [{ path: '/repo/a.ts' }],
    content: [{ type: 'diff', path: '/repo/a.ts', oldText: 'const a = 1\n', newText: 'const a = 2\n' }],
  },
  { sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'failed' },
  { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } },
]

function fold(): ProviderEvent[] {
  const m = createAcpMapper(SID)
  const out = UPDATES.flatMap((u) => m.update(u))
  out.push(...m.finished({ stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cachedReadTokens: 40 } }, 1500))
  return out
}

test('a turn folds into stream deltas, committed messages and a result', () => {
  const evs = fold()
  assert.deepEqual(
    evs.map((e) => e.kind),
    ['stream', 'stream', 'message', 'message', 'message', 'message', 'message', 'stream', 'message', 'result'],
  )
  const first = evs[2]
  assert.equal(first.kind, 'message')
  assert.deepEqual(first.record.message?.content, [
    { type: 'thinking', thinking: 'Look at the file first.' },
    { type: 'text', text: 'Checking the tests.' },
  ])
  const bash = evs[3]
  assert.ok(bash.kind === 'message' && bash.toolCalls[0].name === 'Bash')
  assert.deepEqual(bash.kind === 'message' && bash.toolCalls[0].input, { command: 'npm test', description: 'Run tests' })
  assert.deepEqual(evs[4].record.message?.content, [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok 12', is_error: false }])
  const edit = evs[5]
  assert.ok(edit.kind === 'message')
  assert.deepEqual(edit.toolCalls, [{ id: 'c2', name: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'const a = 1\n', new_string: 'const a = 2\n' } }])
  assert.equal((evs[6].record.message?.content?.[0] as { is_error?: boolean }).is_error, true)
  const result = evs.at(-1)!
  assert.ok(result.kind === 'result')
  assert.equal(result.ok, true)
  assert.equal(result.text, 'Done.')
  assert.equal(result.tokens, 120)
  assert.deepEqual(result.record.usage, { input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 40 })
})

test('a cancelled turn is not ok, and says it was interrupted', () => {
  const m = createAcpMapper(SID)
  const [r] = m.finished({ stopReason: 'cancelled' }, 10)
  assert.ok(r.kind === 'result')
  assert.equal(r.ok, false)
  assert.equal(r.text, 'Interrupted.')
})

test('a failed prompt request ends the turn with its error', () => {
  const m = createAcpMapper(SID)
  const [r] = m.finished(null, 10, 'quota exceeded')
  assert.ok(r.kind === 'result' && !r.ok && r.text === 'quota exceeded')
})

test('tool kinds map to the tools the action policy reads', () => {
  assert.deepEqual(toolCallsOfAcp({ toolCallId: 'd', kind: 'delete', locations: [{ path: '/x/old' }] })[0].input, { command: 'rm -- /x/old', description: 'Delete' })
  assert.equal(toolCallsOfAcp({ toolCallId: 'r', kind: 'read', locations: [{ path: '/x/a' }] })[0].name, 'Read')
  assert.equal(toolCallsOfAcp({ toolCallId: 'w', kind: 'edit', content: [{ type: 'diff', path: '/x/new', oldText: null, newText: 'hi' }] })[0].name, 'Write')
  assert.deepEqual(toolCallsOfAcp({ toolCallId: 'e', kind: 'execute', rawInput: { command: ['git', 'push'] } })[0].input, { command: 'git push' })
})

test('a plan becomes a TodoWrite card', () => {
  const m = createAcpMapper(SID)
  const evs = m.update({ sessionUpdate: 'plan', entries: [{ content: 'Read', status: 'completed', priority: 'high' }, { content: 'Fix', status: 'pending', priority: 'high' }] })
  assert.ok(evs[0].kind === 'message' && evs[0].toolCalls[0].name === 'TodoWrite')
})

test('model lists from Gemini (session/new) and Grok Build (initialize _meta)', () => {
  assert.deepEqual(acpModels({ availableModels: [{ modelId: 'gemini-2.5-pro', name: 'gemini-2.5-pro' }], currentModelId: 'gemini-2.5-pro' }), [
    { id: 'gemini-2.5-pro', name: 'gemini-2.5-pro', description: '', efforts: [] },
  ])
  const grok = acpModels({
    availableModels: [{ modelId: 'grok-4.6', name: 'Grok 4.6', description: 'frontier', _meta: { reasoningEfforts: [{ id: 'xhigh', value: 'xhigh' }, { id: 'high', value: 'high' }, { id: 'turbo', value: 'turbo' }] } }],
  })
  assert.deepEqual(grok, [{ id: 'grok-4.6', name: 'Grok 4.6', description: 'frontier', efforts: ['xhigh', 'high'] }])
  assert.deepEqual(acpModels(undefined), [])
})

test('stdio and http MCP servers are handed over; in-process ones are not', () => {
  const out = acpMcpServers({
    gh: { type: 'stdio', command: 'gh-mcp', args: ['--x'], env: { A: '1' } },
    web: { type: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer t' } },
    junior: { type: 'sdk', name: 'junior', instance: {} } as never,
  })
  assert.deepEqual(out, [
    { name: 'gh', command: 'gh-mcp', args: ['--x'], env: [{ name: 'A', value: '1' }] },
    { type: 'http', name: 'web', url: 'https://x/mcp', headers: [{ name: 'Authorization', value: 'Bearer t' }] },
  ])
})
