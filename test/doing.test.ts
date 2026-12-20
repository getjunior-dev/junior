import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doingOf, toolPhrase } from '../core/junior/doing.js'
import type { SessionEvent } from '../shared/protocol.js'

const call = (name: string, input: Record<string, unknown>, parent: string | null = null): SessionEvent =>
  ({ kind: 'sdk', message: { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id: 't', name, input }] } } }) as unknown as SessionEvent
const result = { kind: 'sdk', message: { type: 'result' } } as unknown as SessionEvent

test('tool calls read as short phrases', () => {
  assert.equal(toolPhrase('Bash', { command: 'npm test' }), 'Running npm test')
  assert.equal(toolPhrase('Bash', { command: 'cd web && FOO=1 npm run build' }), 'Running npm run build')
  assert.equal(toolPhrase('Bash', { command: 'gh pr checks 512 --watch' }), 'Waiting on CI')
  assert.equal(toolPhrase('Edit', { file_path: '/repo/web/src/components/ChannelPage.tsx' }), 'Editing ChannelPage.tsx')
  assert.equal(toolPhrase('Read', { file_path: '/repo/a.ts' }), 'Reading a.ts')
  assert.equal(toolPhrase('Grep', { pattern: 'x' }), 'Searching the code')
  assert.equal(toolPhrase('mcp__claude_ai_Slack__slack_read_thread', {}), 'Using Slack')
  assert.equal(toolPhrase('TodoWrite', {}), null)
  assert.equal(toolPhrase('mcp__junior__list_work_items', {}), null)
  assert.ok(toolPhrase('Bash', { command: `echo ${'x'.repeat(200)}` })!.length <= 60)
})

test('the latest tool call is the line; the same step keeps its clock; the turn end clears it', () => {
  const a = doingOf(undefined, call('Bash', { command: 'npm test' }), 1000)
  assert.deepEqual(a, { text: 'Running npm test', since: 1000 })
  assert.equal(doingOf(a!, call('Bash', { command: 'npm test' }), 5000), undefined)
  const b = doingOf(a!, call('Edit', { file_path: 'x/y.ts' }), 6000)
  assert.deepEqual(b, { text: 'Editing y.ts', since: 6000 })
  assert.equal(doingOf(b!, result, 7000), null)
})

test('set_status replaces the tool phrase until the turn ends', () => {
  const said = doingOf(undefined, call('mcp__junior__set_status', { text: 'Waiting on CI' }), 1000)
  assert.deepEqual(said, { text: 'Waiting on CI', since: 1000, said: true })
  assert.equal(doingOf(said!, call('Bash', { command: 'sleep 60' }), 2000), undefined)
  assert.equal(doingOf(said!, result, 3000), null)
  assert.equal(doingOf(undefined, call('Bash', { command: 'ls' }), 4000)!.said, undefined)
})

test("a subagent's calls and text-only messages leave the line alone", () => {
  assert.equal(doingOf(undefined, call('Bash', { command: 'npm test' }, 'parent'), 1000), undefined)
  const text = { kind: 'sdk', message: { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } } } as unknown as SessionEvent
  assert.equal(doingOf(undefined, text, 1000), undefined)
})
