/**
 * Junior in the notch (desktop/src/notch-fold.ts): Junior's DM events folded
 * into the strip's messages. Which turns it shows, a reply split into messages
 * as it streams, a thread's report held for Junior's own word, and the note the
 * model gets with a notch message (core/junior/notch.ts). Fake clock throughout.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NotchFold, REPORT_HOLD_MS, needsText, splitParagraphs, statusOf, type DmEvent, type NotchOut } from '../desktop/src/notch-fold.js'
import { holdKeyOf, prettyHotkey } from '../desktop/src/notch-voice.js'
import { isMessageVia, notchNote, splitMessages, splitParagraphs as coreSplit } from '../core/junior/notch.js'

function fold() {
  const out: NotchOut[] = []
  return { f: new NotchFold((e) => out.push(e)), out, says: () => out.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text) }
}

const user = (text: string, more: Partial<Extract<DmEvent, { kind: 'local_user' }>> = {}): DmEvent => ({ kind: 'local_user', text, ...more })
const delta = (text: string): DmEvent => ({ kind: 'sdk', message: { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } } })
const said = (text: string): DmEvent => ({ kind: 'sdk', message: { type: 'assistant', message: { content: [{ type: 'text', text }] } } })
const tool = (name: string, input: Record<string, unknown> = {}): DmEvent => ({ kind: 'sdk', message: { type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } } })
const result = (more: Record<string, unknown> = {}): DmEvent => ({ kind: 'sdk', message: { type: 'result', subtype: 'success', ...more } })

test('a line the notch sent opens a turn the strip shows, with the line as its ask', () => {
  const { f, out } = fold()
  f.sent('review the PR from Bran', 0)
  f.event(user('review the PR from Bran'), 10)
  assert.deepEqual(out, [{ type: 'turn', turn: 1, origin: 'notch', ask: 'review the PR from Bran' }])
})

test('a turn typed in the app stays in the app: nothing reaches the strip', () => {
  const { f, out } = fold()
  f.event(user('typed in the chat page'), 0)
  f.event(delta('Sure.\n\n'), 1)
  f.event(said('Sure.'), 2)
  f.event(tool('mcp__junior__start_session', { sessions: [{ name: 'x', prompt: 'p' }] }), 3)
  f.event(result(), 4)
  assert.deepEqual(out, [])
})

test('the same words typed in the app long after the notch sent them are the app’s', () => {
  const { f, out } = fold()
  f.sent('status?', 0)
  f.event(user('status?'), 60_000)
  assert.deepEqual(out, [])
})

test('a reply streams as one message per paragraph; the open one rides as typing', () => {
  const { f, out } = fold()
  f.sent('hi', 0)
  f.event(user('hi'), 1)
  out.length = 0
  f.event(delta('Reading it back: review'), 2)
  assert.deepEqual(out, [{ type: 'typing', turn: 1, text: 'Reading it back: review' }])
  out.length = 0
  f.event(delta(' Bran’s PR.\n\nI gave it'), 3)
  assert.deepEqual(out, [
    { type: 'typing', turn: 1, text: '' },
    { type: 'say', turn: 1, text: 'Reading it back: review Bran’s PR.', tone: 'reply' },
    { type: 'typing', turn: 1, text: 'I gave it' },
  ])
  out.length = 0
  // The committed block is the whole reply: only what the stream hasn't shown goes out.
  f.event(said('Reading it back: review Bran’s PR.\n\nI gave it to Reviewer.'), 4)
  assert.deepEqual(out, [
    { type: 'typing', turn: 1, text: '' },
    { type: 'say', turn: 1, text: 'I gave it to Reviewer.', tone: 'reply' },
  ])
  out.length = 0
  f.event(result(), 5)
  assert.deepEqual(out, [{ type: 'done', turn: 1, said: 2 }])
})

test('a reply that never streamed still comes out whole, split into its messages', () => {
  const { f, says } = fold()
  f.sent('hi', 0)
  f.event(user('hi'), 1)
  f.event(said('One.\n\nTwo.\n\nThree.'), 2)
  f.event(result(), 3)
  assert.deepEqual(says(), ['One.', 'Two.', 'Three.'])
})

test('text after a tool call is a new block: its messages are not swallowed by the first block’s count', () => {
  const { f, says, out } = fold()
  f.sent('hi', 0)
  f.event(user('hi'), 1)
  f.event(delta('On it.'), 2)
  f.event(said('On it.'), 3)
  f.event(tool('mcp__junior__start_session', { sessions: [{ name: 'review', title: 'Review PR #412', agent: 'Reviewer', prompt: 'p' }] }), 4)
  f.event(delta('Reviewer has it.'), 5)
  f.event(said('Reviewer has it.'), 6)
  f.event(result(), 7)
  assert.deepEqual(says(), ['On it.', 'Reviewer has it.'])
  assert.deepEqual(out.find((e) => e.type === 'status'), { type: 'status', turn: 1, text: 'Handing it to Reviewer: Review PR #412' })
})

test('a subagent’s stream is not Junior talking', () => {
  const { f, says } = fold()
  f.sent('hi', 0)
  f.event(user('hi'), 1)
  f.event({ kind: 'sdk', message: { type: 'assistant', parent_tool_use_id: 'toolu_1', message: { content: [{ type: 'text', text: 'inner chatter' }] } } }, 2)
  f.event(said('Done.'), 3)
  f.event(result(), 4)
  assert.deepEqual(says(), ['Done.'])
})

test('a turn that ends in an error with nothing said says the error', () => {
  const { f, out } = fold()
  f.sent('hi', 0)
  f.event(user('hi'), 1)
  out.length = 0
  f.event(result({ is_error: true, result: 'Credit balance is too low' }), 2)
  assert.deepEqual(out, [
    { type: 'say', turn: 1, text: 'Credit balance is too low', tone: 'error' },
    { type: 'done', turn: 1, said: 1 },
  ])
})

test('a thread’s report wakes Junior: its word is shown, the report’s own line is not', () => {
  const { f, out } = fold()
  f.event({ kind: 'notice', text: 'Reviewer replied in "Review PR #412": Left two blocking comments.' }, 0)
  assert.deepEqual(out, [], 'held for Junior’s own word')
  f.event(user('(framed report)', { report: true }), 100)
  assert.deepEqual(out, [], 'a report turn is announced only when it speaks')
  f.event(said('Bran’s PR #412 has two blocking comments from Reviewer.'), 200)
  f.event(result(), 300)
  assert.deepEqual(out, [
    { type: 'turn', turn: 1, origin: 'report', ask: '' },
    { type: 'say', turn: 1, text: 'Bran’s PR #412 has two blocking comments from Reviewer.', tone: 'reply' },
    { type: 'done', turn: 1, said: 1 },
  ])
  // Nothing is left to expire.
  out.length = 0
  f.expire(REPORT_HOLD_MS * 2)
  assert.deepEqual(out, [])
})

test('Junior stays quiet about a report: the report’s own line is the news', () => {
  const { f, out } = fold()
  f.event({ kind: 'notice', text: 'Reviewer replied in "Review PR #412": Approved, nothing blocking.' }, 0)
  f.event(user('(framed report)', { report: true }), 100)
  f.event(delta('(qui'), 150)
  f.event(said('(quiet)'), 200)
  f.event(result(), 300)
  assert.deepEqual(out, [
    { type: 'turn', turn: 2, origin: 'report', ask: '' },
    { type: 'say', turn: 2, text: 'Reviewer replied in "Review PR #412": Approved, nothing blocking.', tone: 'report' },
    { type: 'done', turn: 2, said: 1 },
  ])
})

test('a report whose wake never comes is shown once the hold runs out, and only then', () => {
  const { f, out } = fold()
  f.event({ kind: 'notice', text: 'Junior replied in "Fix the flaky test": Fixed; CI is green.' }, 1000)
  f.expire(1000 + REPORT_HOLD_MS - 1)
  assert.deepEqual(out, [])
  f.expire(1000 + REPORT_HOLD_MS)
  assert.deepEqual([...out].map((e: NotchOut) => e.type), ['turn', 'say', 'done'])
  out.length = 0
  f.expire(1000 + REPORT_HOLD_MS * 3)
  assert.deepEqual(out, [], 'shown once')
})

test('"is waiting on you" notices are left to the prompt itself; other notices only follow the notch’s own line', () => {
  const { f, out } = fold()
  f.event({ kind: 'notice', text: 'Reviewer is waiting on you in "Review PR #412".' }, 0)
  f.event({ kind: 'notice', text: 'Named this session "x".' }, 0)
  assert.deepEqual(out, [])
  f.sent('/rename x', 10_000)
  f.event({ kind: 'notice', text: 'Not sent. This session ran under the old goals engine.' }, 10_100)
  assert.deepEqual(out, [{ type: 'say', turn: 0, text: 'Not sent. This session ran under the old goals engine.', tone: 'error' }])
})

test('a line that never reached the daemon is forgotten: the next message with those words is the app’s', () => {
  const { f, out } = fold()
  f.sent('hello', 0)
  f.unsent('hello')
  f.event(user('hello'), 5)
  assert.deepEqual(out, [])
})

test('splitParagraphs: paragraphs apart, a fenced block whole, and the desktop copy matches core', () => {
  const text = 'One line.\n\nTwo\nlines here.\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n\nLast.'
  const want = ['One line.', 'Two\nlines here.', '```ts\nconst a = 1\n\nconst b = 2\n```', 'Last.']
  assert.deepEqual(splitParagraphs(text), want)
  assert.deepEqual(coreSplit(text), want)
  assert.deepEqual(splitParagraphs('  \n\n '), [])
  assert.deepEqual(coreSplit(''), [])
})

test('splitMessages: one bubble per paragraph, but a list, its continuation and a lead-in stay with what they belong to', () => {
  assert.deepEqual(splitMessages('On it.\n\nReviewer has the PR.'), ['On it.', 'Reviewer has the PR.'])
  // a loose list is one list
  assert.deepEqual(splitMessages('Three things:\n\n1. One\n\n2. Two\n\n   more on two\n\n3. Three\n\nThat is all.'), [
    'Three things:\n\n1. One\n\n2. Two\n\n   more on two\n\n3. Three',
    'That is all.',
  ])
  // a heading leads into its section
  assert.deepEqual(splitMessages('## Plan\n\nShip it Friday.\n\nThen rest.'), ['## Plan\n\nShip it Friday.', 'Then rest.'])
  // two separate lists with prose between stay apart
  assert.deepEqual(splitMessages('- a\n- b\n\nAnd then.\n\n- c'), ['- a\n- b', 'And then.', '- c'])
  assert.deepEqual(splitMessages(''), [])
})

test('statusOf says what Junior is doing in the user’s words', () => {
  assert.equal(statusOf('mcp__junior__start_session', { sessions: [{ name: 'a', prompt: 'p' }, { name: 'b', prompt: 'p' }] }), 'Starting 2 threads…')
  assert.equal(statusOf('mcp__junior__start_session', { sessions: [{ name: 'auth fix', prompt: 'p' }] }), 'Handing it to a thread: auth fix')
  assert.equal(statusOf('mcp__junior__message_session', { name: 'auth fix', text: 't' }), 'Messaging auth fix…')
  assert.equal(statusOf('mcp__junior__list_work_items'), 'Looking through your inbox…')
  assert.equal(statusOf('mcp__claude_ai_Slack__slack_search_public'), 'Checking Slack…')
  assert.equal(statusOf('mcp__github__list_pull_requests'), 'Checking GitHub…')
  assert.equal(statusOf('mcp__claude_ai_Linear__list_issues'), 'Checking Linear…')
  assert.equal(statusOf('mcp__acme_tools__lookup'), 'Using acme tools…')
  assert.equal(statusOf('Read'), 'Reading files…')
  assert.equal(statusOf('SomethingNew'), 'Working…')
})

test('needsText: a question is its own words, a tool prompt names the tool', () => {
  assert.equal(needsText('AskUserQuestion', { questions: [{ question: 'Merge it now?' }] }), 'Merge it now?')
  assert.equal(needsText('AskUserQuestion', { questions: [{ question: 'A?' }, { question: 'B?' }] }), 'A? (and 1 more)')
  assert.equal(needsText('Bash', {}, 'Delete the branch fix/auth'), 'Delete the branch fix/auth')
  assert.equal(needsText('mcp__github__close_issue', {}), 'Junior wants to use close issue and waits for your OK.')
})

test('the shortcut: its hold key and how it reads', () => {
  assert.equal(holdKeyOf('Alt+J'), 38)
  assert.equal(holdKeyOf('CommandOrControl+Shift+Space'), 49)
  assert.equal(holdKeyOf('Alt+F24'), undefined)
  assert.equal(prettyHotkey('Alt+J'), '⌥J')
  assert.equal(prettyHotkey('CommandOrControl+Shift+Space'), '⌘⇧Space')
})

test('the note a notch message carries: short separate messages, and a dictation warning only for voice', () => {
  assert.ok(isMessageVia('voice') && isMessageVia('notch'))
  assert.ok(!isMessageVia('phone') && !isMessageVia(undefined))
  const spoken = notchNote('voice')
  const typed = notchNote('notch')
  assert.match(spoken, /^\(Sent from the notch: the user said this/)
  assert.match(typed, /^\(Sent from the notch: the user typed this/)
  for (const n of [spoken, typed]) {
    assert.match(n, /short separate messages with a blank line between them, three at most/)
    assert.ok(n.endsWith(')'))
  }
  assert.match(spoken, /dictated/)
  assert.doesNotMatch(typed, /dictated/)
})
