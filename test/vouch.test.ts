import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolvePath, vouchCommand, type VouchScope } from '../core/actions/vouch.js'
import { judgeAnswer, waitingDetail } from '../core/junior/answer-prompt.js'

const WT = '/Users/me/.junior/workspaces/default/worktrees'
const scope = (cwd = '/Users/me/code/app'): VouchScope => ({ cwd, scratch: ['/tmp', '/private/tmp'], owned: [WT], home: '/Users/me' })
const ok = (cmd: string, cwd?: string) => vouchCommand(cmd, scope(cwd)).ok

test('resolvePath: joins, normalises, ~ and relative', () => {
  assert.equal(resolvePath('a/../b/./c', '/x'), '/x/b/c')
  assert.equal(resolvePath('~/y', null, '/Users/me'), '/Users/me/y')
  assert.equal(resolvePath('rel', null), null)
})

test('vouch: scratch folders under the temp dir', () => {
  assert.ok(ok('rm -rf /tmp/px459'))
  assert.ok(ok('E=/tmp/rc-exp; rm -rf $E; mkdir -p $E'))
  assert.ok(ok('cd /tmp && rm -rf jr-fresh-tour'))
  assert.equal(ok('rm -rf /tmp'), false, 'the temp dir itself is not scratch')
  assert.equal(ok('rm -rf /tmp/../Users/me'), false)
  assert.equal(ok('rm -rf $UNSET'), false)
  assert.equal(ok('rm -rf /tmp/*'), false, 'a glob is not read from the text')
  assert.equal(ok('rm -rf desktop/native'), false, 'your checkout is yours')
})

test('vouch: build cache anywhere, by name', () => {
  assert.ok(ok('rm -rf scripts/__pycache__'))
  assert.equal(ok('rm -rf /__pycache__'), false)
})

test('vouch: discards only in a worktree Junior made', () => {
  assert.ok(ok('git checkout -- .', `${WT}/nova/feat-x`))
  assert.ok(ok(`cd ${WT}/nova/feat-x && git reset --hard origin/main`))
  assert.ok(ok(`W=${WT}/nova/feat-x; cd $W && git checkout -- src/a.ts`))
  assert.ok(ok('cd /tmp/jr-commitcheck && git checkout -- . && npm test | grep -E "^# (pass|fail)"'), 'a ( in quotes is not a subshell')
  assert.equal(ok('git checkout -- .'), false, 'your own checkout may hold your work')
  assert.equal(ok('git reset --hard', WT), false, 'the worktrees folder itself is not a worktree')
  assert.equal(ok(`(cd ${WT}/nova/x) && git reset --hard`), false, 'a subshell cd leaves the folder unknown')
  assert.equal(ok(`cd ${WT}/nova/x && cd /Users/me/code/app && git reset --hard`), false)
})

test('vouch: what stays yours', () => {
  const wt = `${WT}/nova/x`
  assert.equal(ok('git branch -D backup/pre-redate', wt), false)
  assert.equal(ok('git push --delete origin feat', wt), false)
  assert.equal(ok('gh pr close 12', wt), false)
  assert.equal(ok("psql -c 'DROP DATABASE scratch'", wt), false)
  assert.equal(ok('$G push --force', wt), false)
  assert.equal(ok('rm -rf /tmp/a && git branch -D x', wt), false, 'one part of yours keeps the whole line yours')
  assert.equal(ok('ls /tmp'), false, 'nothing to vouch for: the policy never asked')
})

test('vouch: says why', () => {
  const v = vouchCommand(`rm -rf /tmp/a; cd ${WT}/n/x && git checkout -- .`, scope())
  assert.ok(v.ok && /scratch folder/.test(v.why) && /worktree Junior made/.test(v.why))
})

const BASH = { toolName: 'Bash', input: { command: 'git branch -D x' } }
const PLAN = { toolName: 'ExitPlanMode', input: { plan: '# Plan' } }
const ASK = {
  toolName: 'AskUserQuestion',
  input: { questions: [{ question: 'Which DB?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] },
}

test('answer: on your word Junior can allow, deny, approve and answer', () => {
  assert.deepEqual(judgeAnswer(BASH, 'allow', undefined, false), { ok: true, behavior: 'allow' })
  assert.deepEqual(judgeAnswer(PLAN, 'deny', undefined, false), { ok: true, behavior: 'deny' })
  assert.deepEqual(judgeAnswer(ASK, 'answer', { 'Which DB?': 'Postgres' }, false), { ok: true, behavior: 'allow', answers: { 'Which DB?': 'Postgres' } })
  assert.deepEqual(judgeAnswer(ASK, 'deny', undefined, false), { ok: true, behavior: 'deny' })
})

test('answer: on its own, only a question', () => {
  assert.equal(judgeAnswer(BASH, 'allow', undefined, true).ok, false)
  assert.equal(judgeAnswer(PLAN, 'allow', undefined, true).ok, false)
  assert.equal(judgeAnswer(ASK, 'deny', undefined, true).ok, false)
  assert.equal(judgeAnswer(ASK, 'answer', { 'Which DB?': 'SQLite' }, true).ok, true)
})

test('answer: every question, by its exact text; the right verb for the kind', () => {
  assert.equal(judgeAnswer(ASK, 'answer', {}, false).ok, false)
  assert.equal(judgeAnswer(ASK, 'answer', { 'Which db': 'Postgres' }, false).ok, false)
  assert.equal(judgeAnswer(ASK, 'allow', undefined, false).ok, false)
  assert.equal(judgeAnswer(BASH, 'answer', { x: 'y' }, false).ok, false)
})

test('waiting detail: what Junior reads before it answers', () => {
  assert.deepEqual(waitingDetail(ASK), { kind: 'question', questions: [{ question: 'Which DB?', options: ['Postgres', 'SQLite'] }] })
  assert.deepEqual(waitingDetail(PLAN), { kind: 'plan', plan: '# Plan' })
  assert.deepEqual(waitingDetail({ ...BASH, description: 'This command deletes a branch' }), { kind: 'permission', tool: 'Bash', why: 'This command deletes a branch', command: 'git branch -D x' })
})
