/**
 * Threads and Junior's row (core/junior/threads.ts): which sessions the
 * sidebar lists, in what order, and what Junior's row says.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { juniorStatus, juniorThreads, openThreads, pinnedThreads, READY_FOR_MS, threadReportLine, threadState, waitingThreads, type ThreadSession } from '../core/junior/threads.js'

const NOW = 1_800_000_000_000
const dm: ThreadSession = { id: 'dm', title: 'Junior', kind: 'dm', status: 'idle', updatedAt: NOW }
const s = (id: string, more: Partial<ThreadSession> = {}): ThreadSession => ({ id, title: id, status: 'idle', updatedAt: NOW - 60_000, ...more })

test('state: waiting beats working beats error', () => {
  assert.equal(threadState(s('a', { waiting: true, status: 'running' })), 'you')
  assert.equal(threadState(s('a', { status: 'running' })), 'working')
  assert.equal(threadState(s('a', { workflows: 1 })), 'working')
  assert.equal(threadState(s('a', { status: 'error' })), 'stopped')
  assert.equal(threadState(s('a')), 'ready')
})

test('open threads: what Junior started stays 12 hours; your own chats only while live', () => {
  const rows = [
    dm,
    s('mine-idle'),
    s('mine-busy', { status: 'running' }),
    s('jr-ready', { startedBy: 'dm' }),
    s('jr-old', { startedBy: 'dm', updatedAt: NOW - READY_FOR_MS - 1 }),
    s('jr-stopped-old', { startedBy: 'dm', status: 'error', updatedAt: NOW - READY_FOR_MS - 1 }),
    s('jr-asks', { startedBy: 'dm', waiting: true, waitingOn: 'AskUserQuestion', updatedAt: NOW - 3_600_000 }),
    s('brief', { kind: 'brief', status: 'running' }),
  ]
  const t = openThreads(rows, NOW)
  assert.deepEqual(
    t.map((x) => [x.id, x.state]),
    [
      ['jr-asks', 'you'],
      ['jr-stopped-old', 'stopped'],
      ['mine-busy', 'working'],
      ['jr-ready', 'ready'],
    ],
  )
  assert.equal(t[0].question, true)
  assert.equal(t[0].fromJunior, true)
  assert.equal(t.find((x) => x.id === 'mine-busy')?.fromJunior, false)
})

test("Junior's status: you, then working, then what it is for", () => {
  assert.deepEqual(juniorStatus([s('r1', { waiting: true, waitingOn: 'AskUserQuestion' }), s('r2', { status: 'running' })], 'Your junior engineer'), { state: 'you', line: '1 question for you', threads: 2 })
  assert.deepEqual(juniorStatus([s('b1', { status: 'running' }), s('b2', { status: 'running' })], 'x'), { state: 'working', line: 'Working on 2 threads', threads: 2 })
  assert.deepEqual(juniorStatus([s('w1', { waiting: true, waitingOn: 'Bash' })], 'x'), { state: 'you', line: '1 thing for you', threads: 1 })
  assert.deepEqual(juniorStatus([s('brief', { kind: 'brief', status: 'running' })], 'Your junior engineer'), { state: 'idle', line: 'Your junior engineer', threads: 0 })
  // its own chat is not a thread
  assert.deepEqual(juniorStatus([{ ...dm, status: 'running' }], 'x'), { state: 'working', line: 'Replying to you', threads: 0 })
})

test('thread report line: first sentence, plain, cut long', () => {
  assert.equal(threadReportLine('Junior', 'Review members.ts', 'Nothing in `members.ts` is **broken** today. Two risks follow.'), 'Junior replied in "Review members.ts": Nothing in members.ts is broken today.')
  assert.equal(threadReportLine('Junior', 'Get #482 green', ''), 'Junior replied in "Get #482 green".')
  const long = threadReportLine('R', 't', 'x'.repeat(400))
  assert.ok(long.endsWith('…') && long.length < 220)
})

test('waiting threads: Junior and job runs, held or with sends waiting; never the DM', () => {
  const rows = [
    { ...dm, waiting: true },
    s('jr-asks', { startedBy: 'dm', waiting: true, waitingOn: 'AskUserQuestion', updatedAt: NOW - 3_600_000 }),
    s('job-sends', { startedBy: 'dm', jobId: 'babysit', updatedAt: NOW - 1_000 }),
    s('junior-sends', { updatedAt: NOW - 2_000 }),
    s('quiet', { startedBy: 'dm' }),
  ]
  const t = waitingThreads(rows, new Set(['job-sends', 'junior-sends', 'jr-asks', 'dm', 'gone']), NOW)
  assert.deepEqual(
    t.map((x) => [x.id, x.state, x.job, x.fromJunior]),
    [
      ['job-sends', 'you', true, true],
      ['junior-sends', 'you', false, false],
      ['jr-asks', 'you', false, true],
    ],
  )
  assert.equal(t[2]!.question, true)
})

test('pinned threads: finished ones stay, a needs row reads as yours; the DM never', () => {
  const rows = [
    { ...dm, pinned: true },
    s('done', { pinned: true, startedBy: 'dm', updatedAt: NOW - READY_FOR_MS - 1 }),
    s('asks', { pinned: true, waiting: true, waitingOn: 'AskUserQuestion' }),
    s('send', { pinned: true, updatedAt: NOW - 1_000 }),
    s('loose'),
  ]
  const pinned = pinnedThreads(rows, new Set(['send']))
  assert.deepEqual(pinned.map((t) => [t.id, t.state]), [['send', 'you'], ['asks', 'you'], ['done', 'ready']])
  assert.equal(pinned[1].question, true)
})

test("Junior's threads: every chat, live apart from earlier, whoever started them", () => {
  const rows = [
    dm,
    s('old', { updatedAt: NOW - READY_FOR_MS - 1 }),
    s('ready'),
    s('busy', { status: 'running' }),
    s('asks', { waiting: true, updatedAt: NOW - READY_FOR_MS - 1 }),
    s('sends', { updatedAt: NOW - READY_FOR_MS - 1 }),
    s('quiet-job', { jobId: 'j', archived: true }),
    s('brief', { kind: 'brief' }),
  ]
  const mine = juniorThreads(rows, new Set(['sends']), NOW)
  assert.deepEqual(mine.live.map((t) => t.id), ['asks', 'sends', 'busy', 'ready'])
  assert.deepEqual(mine.live.map((t) => t.state), ['you', 'you', 'working', 'ready'])
  assert.deepEqual(mine.earlier.map((t) => t.id), ['old'])
})
