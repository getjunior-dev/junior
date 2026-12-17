/**
 * Threads and Junior's row (core/junior/threads.ts): which sessions the
 * sidebar lists, in what order, and what Junior's row says.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockedReason, itemTask, juniorStatus, juniorThreads, OPEN_FOR_MS, openThreads, pinnedThreads, taskGroups, threadReportLine, threadState, waitingThreads, type ThreadSession } from '../core/junior/threads.js'

const NOW = 1_800_000_000_000
const dm: ThreadSession = { id: 'dm', title: 'Junior', kind: 'dm', status: 'idle', updatedAt: NOW }
const s = (id: string, more: Partial<ThreadSession> = {}): ThreadSession => ({ id, title: id, status: 'idle', updatedAt: NOW - 60_000, ...more })

test('state: needs you beats working beats done beats blocked beats ready', () => {
  assert.equal(threadState(s('a', { waiting: true, status: 'running' })), 'you')
  assert.equal(threadState(s('a', { status: 'running' })), 'working')
  assert.equal(threadState(s('a', { status: 'starting' })), 'working')
  assert.equal(threadState(s('a', { workflows: 1 })), 'working')
  assert.equal(threadState(s('a', { status: 'error' })), 'blocked')
  assert.equal(threadState(s('a', { blockedOn: 'CI on #512' })), 'blocked')
  assert.equal(threadState(s('a', { doneAt: NOW })), 'done')
  assert.equal(threadState(s('a')), 'ready')
  // actions held for your OK make it yours, even idle, even done
  assert.equal(threadState(s('a'), true), 'you')
  assert.equal(threadState(s('a', { doneAt: NOW }), true), 'you')
  // done beats blocked: you accepted it
  assert.equal(threadState(s('a', { doneAt: NOW, status: 'error', blockedOn: 'x' })), 'done')
  // a done task working again reads working until the turn ends
  assert.equal(threadState(s('a', { doneAt: NOW, status: 'running' })), 'working')
})

test('transitions: waiting → needs you, error → blocked, done → reopen on a new message', () => {
  // Junior works, then asks
  let t = s('t', { status: 'running' })
  assert.equal(threadState(t), 'working')
  t = { ...t, waiting: true, waitingOn: 'AskUserQuestion' }
  assert.equal(threadState(t), 'you')
  // answered, the turn ends: ready to review
  t = { ...t, waiting: false, status: 'idle' }
  assert.equal(threadState(t), 'ready')
  // the subprocess ends on an error: blocked, with the reason
  const err = { ...t, status: 'error' }
  assert.equal(threadState(err), 'blocked')
  assert.equal(blockedReason(err), 'Stopped on an error')
  assert.equal(blockedReason({ ...err, blockedOn: 'Stopped on an error: spawn ENOENT' }), 'Stopped on an error: spawn ENOENT')
  // the thread said it waits on CI
  const ci = { ...t, blockedOn: 'CI on #512 is running' }
  assert.equal(threadState(ci), 'blocked')
  assert.equal(blockedReason(ci), 'CI on #512 is running')
  assert.equal(blockedReason(t), undefined)
  // you mark it done
  const done = { ...t, doneAt: NOW }
  assert.equal(threadState(done), 'done')
  // a new message clears done_at (server/session/task-ops.ts) and the turn runs
  const reopened = { ...done, doneAt: undefined, status: 'running' }
  assert.equal(threadState(reopened), 'working')
  assert.equal(threadState({ ...reopened, status: 'idle' }), 'ready')
})

test('task groups: the five states in sidebar order; done only today; the DM never', () => {
  const dayStart = NOW - 5 * 3_600_000
  const rows = [
    { ...dm, waiting: true },
    s('asks', { waiting: true, waitingOn: 'AskUserQuestion', updatedAt: NOW - 3_000 }),
    s('sends', { updatedAt: NOW - 9_000 }),
    s('busy', { status: 'running' }),
    s('ci', { blockedOn: 'CI on #512', updatedAt: NOW - 2_000 }),
    s('crashed', { status: 'error', updatedAt: NOW - 4_000 }),
    s('ready-new', { updatedAt: NOW - 1_000 }),
    s('ready-6d', { updatedAt: NOW - 6 * 24 * 3_600_000 }),
    s('ready-8d', { updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('blocked-8d', { status: 'error', updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('done-today', { doneAt: NOW - 60_000, updatedAt: NOW - 3 * 24 * 3_600_000 }),
    s('done-yesterday', { doneAt: dayStart - 1 }),
    s('quiet-job', { jobId: 'j', archived: true }),
    s('brief', { kind: 'brief', status: 'running' }),
  ]
  const g = taskGroups(rows, new Set(['sends', 'dm']), NOW, dayStart)
  assert.deepEqual(g.you.map((t) => t.id), ['asks', 'sends'])
  assert.deepEqual(g.working.map((t) => t.id), ['busy'])
  assert.deepEqual(g.blocked.map((t) => [t.id, t.blockedOn]), [['ci', 'CI on #512'], ['crashed', 'Stopped on an error']])
  assert.deepEqual(g.ready.map((t) => t.id), ['ready-new', 'ready-6d'])
  assert.deepEqual(g.doneToday.map((t) => [t.id, t.state]), [['done-today', 'done']])
  assert.equal(g.you[0]!.question, true)
})

test('task groups: a handed-off Inbox item\'s run (kind task) is a Task, linked to its item; briefs and job runs are not', () => {
  const rows = [
    dm,
    s('fix-ci', { kind: 'task', itemId: 'gh:pr:512', status: 'running' }),
    s('investigate', { kind: 'task', itemId: 'pd:incident:9', updatedAt: NOW - 2_000 }),
    s('task-asks', { kind: 'task', itemId: 'gh:pr:512', waiting: true }),
    s('brief', { kind: 'brief', itemId: 'gh:pr:512', status: 'running' }),
    s('job', { kind: 'job-run', status: 'running' }),
  ]
  const g = taskGroups(rows, new Set(), NOW)
  assert.deepEqual(g.working.map((t) => [t.id, t.itemId]), [['fix-ci', 'gh:pr:512']])
  assert.deepEqual(g.ready.map((t) => [t.id, t.itemId]), [['investigate', 'pd:incident:9']])
  assert.deepEqual(g.you.map((t) => t.id), ['task-asks'])
  assert.deepEqual(waitingThreads(rows, new Set(), NOW).map((t) => t.id), ['task-asks'])
  assert.deepEqual(pinnedThreads([s('p', { kind: 'task', pinned: true })], new Set()).map((t) => t.id), ['p'])
  assert.ok(openThreads(rows, NOW).some((t) => t.id === 'fix-ci'))
})

test("an item's Task: the newest task session started for it, with its state; none before one exists", () => {
  const rows = [
    s('old-chat', { itemId: 'i1', updatedAt: NOW - 50_000 }),
    s('run', { kind: 'task', itemId: 'i1', status: 'running', updatedAt: NOW - 1_000 }),
    s('brief', { kind: 'brief', itemId: 'i1', updatedAt: NOW }),
    s('other', { kind: 'task', itemId: 'i2', updatedAt: NOW }),
  ]
  assert.deepEqual(itemTask(rows, 'i1'), { id: 'run', state: 'working' })
  assert.deepEqual(itemTask([rows[0]!], 'i1', new Set(['old-chat'])), { id: 'old-chat', state: 'you' })
  assert.equal(itemTask([rows[2]!], 'i1'), null)
  assert.equal(itemTask(rows, 'nope'), null)
})

test('open threads: ready and blocked stay a week, done ones leave', () => {
  const rows = [
    dm,
    s('mine-idle'),
    s('mine-busy', { status: 'running' }),
    s('jr-ready', { startedBy: 'dm' }),
    s('jr-old', { startedBy: 'dm', updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('jr-stopped-old', { startedBy: 'dm', status: 'error', updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('jr-asks', { startedBy: 'dm', waiting: true, waitingOn: 'AskUserQuestion', updatedAt: NOW - 3_600_000 }),
    s('jr-done', { startedBy: 'dm', doneAt: NOW }),
    s('brief', { kind: 'brief', status: 'running' }),
  ]
  const t = openThreads(rows, NOW)
  assert.deepEqual(
    t.map((x) => [x.id, x.state]),
    [
      ['jr-asks', 'you'],
      ['mine-busy', 'working'],
      ['mine-idle', 'ready'],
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
    s('done', { pinned: true, startedBy: 'dm', updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('asks', { pinned: true, waiting: true, waitingOn: 'AskUserQuestion' }),
    s('send', { pinned: true, updatedAt: NOW - 1_000 }),
    s('loose'),
  ]
  const pinned = pinnedThreads(rows, new Set(['send']))
  assert.deepEqual(pinned.map((t) => [t.id, t.state]), [['send', 'you'], ['asks', 'you'], ['done', 'ready']])
  assert.equal(pinnedThreads([s('d', { pinned: true, doneAt: NOW })], new Set())[0]!.state, 'done')
  assert.equal(pinned[1].question, true)
})

test("Junior's threads: every chat, live apart from earlier, whoever started them", () => {
  const rows = [
    dm,
    s('old', { updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('ready'),
    s('busy', { status: 'running' }),
    s('asks', { waiting: true, updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('sends', { updatedAt: NOW - OPEN_FOR_MS - 1 }),
    s('quiet-job', { jobId: 'j', archived: true }),
    s('brief', { kind: 'brief' }),
    s('finished', { doneAt: NOW }),
  ]
  const mine = juniorThreads(rows, new Set(['sends']), NOW)
  assert.deepEqual(mine.live.map((t) => t.id), ['asks', 'sends', 'busy', 'ready'])
  assert.deepEqual(mine.live.map((t) => t.state), ['you', 'you', 'working', 'ready'])
  assert.deepEqual(mine.earlier.map((t) => t.id), ['old', 'finished'])
})

test('store: done_at and blocked_on round-trip, and clear', async () => {
  const { openSqliteStore } = await import('../core/store/sqlite.js')
  const store = openSqliteStore(':memory:')
  try {
    await store.sessions.create({ id: 't1', title: 'Fix the export', cwd: '/tmp', projectId: null })
    assert.equal((await store.sessions.get('t1'))?.doneAt, undefined)
    await store.sessions.setDone('t1', NOW)
    await store.sessions.setBlockedOn('t1', 'CI on #512')
    const row = await store.sessions.get('t1')
    assert.equal(row?.doneAt, NOW)
    assert.equal(row?.blockedOn, 'CI on #512')
    await store.sessions.setDone('t1', null)
    await store.sessions.setBlockedOn('t1', null)
    const back = await store.sessions.get('t1')
    assert.equal(back?.doneAt, undefined)
    assert.equal(back?.blockedOn, undefined)
  } finally {
    await store.close()
  }
})

test('wire: set_done parses; only an exact true marks done', async () => {
  const { parseClientMessage } = await import('../server/ws/parse.js')
  assert.deepEqual(parseClientMessage({ type: 'set_done', sessionId: 's1', done: true }), { type: 'set_done', sessionId: 's1', done: true })
  assert.deepEqual(parseClientMessage({ type: 'set_done', sessionId: 's1', done: 'yes' }), { type: 'set_done', sessionId: 's1', done: false })
  assert.equal(parseClientMessage({ type: 'set_done', done: true }), null)
})
