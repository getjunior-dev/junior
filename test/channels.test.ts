import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  appendNote,
  channelAppend,
  channelContextFor,
  channelSlug,
  channelsForDm,
  firstLine,
  isChannelSlug,
  noteLine,
  reportsToDm,
  uniqueSlug,
  type ChannelContext,
} from '../core/junior/channels.js'

const NOW = new Date(2026, 11, 17, 10).getTime()

const billing: ChannelContext = {
  slug: 'billing',
  title: 'Billing',
  instructions: '# Billing\n\nThe billing service in Go. Always run make test before pushing.',
  notes: '- 2026-12-16 · Stripe webhooks live in internal/hooks.',
  files: [{ name: 'runbook.pdf', path: '/ws/channels/billing/files/runbook.pdf' }],
  project: { name: 'billing', path: '/code/billing' },
}
const docs: ChannelContext = {
  slug: 'docs-site',
  title: 'Docs site',
  instructions: 'Docs live in Astro. Never touch the changelog by hand.',
  notes: '- 2026-12-15 · SECRET-DOCS-NOTE',
  files: [{ name: 'style.md', path: '/ws/channels/docs-site/files/style.md' }],
}
const notesPath = (slug: string) => `/ws/channels/${slug}/notes.md`

test('slugs: from a title, always valid, and unique against the taken ones', () => {
  assert.equal(channelSlug('Billing & Payments!'), 'billing-payments')
  assert.equal(channelSlug('!!!'), 'channel')
  assert.ok(isChannelSlug(channelSlug('x'.repeat(100))))
  assert.equal(uniqueSlug('billing', new Set(['billing', 'billing-2'])), 'billing-3')
  assert.equal(uniqueSlug('docs', new Set()), 'docs')
  assert.ok(!isChannelSlug('../etc'))
  assert.ok(!isChannelSlug('Billing'))
})

test('channel.md: parse and serialize round-trip; unknown keys are listed, the channel still loads', async () => {
  const { parseChannelFile, serializeChannelFile } = await import('../server/channels.js')
  const spec = { title: 'Billing: payments', project: 'p-1', created: '2026-12-17', instructions: '# Billing\n\nRun make test.' }
  const text = serializeChannelFile(spec)
  assert.match(text, /^---\ntitle: "Billing: payments"\nproject: p-1\ncreated: 2026-12-17\n---\n/)
  const back = parseChannelFile('billing', text)
  assert.deepEqual(back.errors, [])
  assert.deepEqual(back.spec, spec)

  const odd = parseChannelFile('on-call', '---\ncolour: red\n---\nPage me.')
  assert.equal(odd.spec.title, 'On call')
  assert.equal(odd.spec.instructions, 'Page me.')
  assert.ok(odd.errors.some((e) => e.includes('unknown key "colour"')))
  assert.ok(odd.errors.some((e) => e.includes('title is missing')))

  const bare = parseChannelFile('x', 'Just instructions.')
  assert.equal(bare.spec.instructions, 'Just instructions.')
  assert.ok(bare.errors[0].includes('no frontmatter'))
})

test('a channel task gets its own instructions, notes and file list, and nothing from another channel', () => {
  const prompt = channelContextFor({ channel: 'billing' }, [docs, billing], notesPath)
  assert.match(prompt, /#billing/)
  assert.match(prompt, /Always run make test before pushing/)
  assert.match(prompt, /Stripe webhooks live in internal\/hooks/)
  assert.match(prompt, /runbook\.pdf: \/ws\/channels\/billing\/files\/runbook\.pdf/)
  assert.match(prompt, /Its project: billing \(\/code\/billing\)/)
  assert.match(prompt, /\/ws\/channels\/billing\/notes\.md/)
  // Isolation: no word of the other channel.
  assert.doesNotMatch(prompt, /Astro|SECRET-DOCS-NOTE|style\.md|docs-site/)
})

test('a task with no channel, or a channel that is gone, gets no channel block', () => {
  assert.equal(channelContextFor({}, [billing, docs], notesPath), '')
  assert.equal(channelContextFor({ channel: null }, [billing], notesPath), '')
  assert.equal(channelContextFor({ channel: 'gone' }, [billing, docs], notesPath), '')
})

test('files are listed by path, never pasted; a long list is cut', () => {
  const many = { ...billing, files: Array.from({ length: 45 }, (_, i) => ({ name: `f${i}.md`, path: `/p/f${i}.md` })) }
  const p = channelAppend(many, '/n')
  assert.match(p, /- f39\.md: \/p\/f39\.md/)
  assert.doesNotMatch(p, /f40\.md/)
  assert.match(p, /and 5 more/)
  assert.match(channelAppend({ ...billing, files: [], notes: '' }, '/n'), /### Channel files\n\(none\)/)
})

test('long notes keep their newest end', () => {
  const notes = Array.from({ length: 200 }, (_, i) => `- 2026-12-01 · note number ${i}`).join('\n')
  const p = channelAppend({ ...billing, notes }, '/n')
  assert.match(p, /note number 199/)
  assert.doesNotMatch(p, /note number 0\n/)
  assert.match(p, /older notes left out/)
})

test("Junior's DM gets one routing line per channel: slug, title, first line", () => {
  const dm = channelsForDm([billing, docs])
  assert.match(dm, /- #billing: Billing · Billing/)
  assert.match(dm, /- #docs-site: Docs site · Docs live in Astro\. Never touch the changelog by hand\./)
  assert.match(dm, /pass `channel`/)
  assert.match(dm, /leave channel out/)
  // The routing list is compact: no files, no notes.
  assert.doesNotMatch(dm, /runbook|SECRET-DOCS-NOTE/)
  assert.match(channelsForDm([]), /\(no channels yet\)/)
  assert.equal(firstLine('\n\n## Purpose\n- second'), 'Purpose')
  assert.equal(firstLine('x'.repeat(200), 10), `${'x'.repeat(9)}…`)
})

test('report-up: no channel reports as before; a channel task posts only when it needs you or is blocked', () => {
  // no channel: every report goes up
  assert.equal(reportsToDm({}, 'turn'), true)
  assert.equal(reportsToDm({ channel: null }, 'waiting'), true)
  // in a channel: a finished, quiet turn stays in the channel
  assert.equal(reportsToDm({ channel: 'billing' }, 'turn'), false)
  // waiting on the user (a prompt or a question) is Needs you
  assert.equal(reportsToDm({ channel: 'billing' }, 'waiting'), true)
  assert.equal(reportsToDm({ channel: 'billing' }, 'turn', true), true)
  // marked blocked (mark_blocked) goes up
  assert.equal(reportsToDm({ channel: 'billing', blockedOn: 'CI on #512' }, 'turn'), true)
})

test('notes: dated lines, folded and capped; a new file gets a header', () => {
  const line = noteLine('  Stripe  webhooks\nlive in hooks ', NOW)
  assert.equal(line, '- 2026-12-17 · Stripe webhooks live in hooks')
  assert.throws(() => noteLine('   ', NOW))
  assert.ok(noteLine('x'.repeat(1000), NOW).length < 430)
  const first = appendNote('', 'Billing', line)
  assert.match(first, /^# Notes for Billing\n/)
  assert.ok(first.endsWith(`${line}\n`))
  assert.equal(appendNote('# Notes\n\n- a', 'Billing', '- b'), '# Notes\n\n- a\n- b\n')
})

test('store: sessions.channel round-trips, moves and clears', async () => {
  const { openSqliteStore } = await import('../core/store/sqlite.js')
  const store = openSqliteStore(':memory:')
  try {
    await store.sessions.create({ id: 'c1', title: 'Fix the invoice total', cwd: '/tmp', projectId: null, channel: 'billing' })
    await store.sessions.create({ id: 'c2', title: 'No channel', cwd: '/tmp', projectId: null })
    assert.equal((await store.sessions.get('c1'))?.channel, 'billing')
    assert.equal((await store.sessions.get('c2'))?.channel, undefined)
    await store.sessions.setChannel('c2', 'docs-site')
    assert.equal((await store.sessions.get('c2'))?.channel, 'docs-site')
    await store.sessions.setChannel('c1', null)
    assert.equal((await store.sessions.get('c1'))?.channel, undefined)
  } finally {
    await store.close()
  }
})

test('wire: create_session carries a valid channel slug only', async () => {
  const { parseClientMessage } = await import('../server/ws/parse.js')
  const ok = parseClientMessage({ type: 'create_session', title: 't', cwd: '', channel: 'billing' })
  assert.equal(ok?.type === 'create_session' && ok.channel, 'billing')
  const bad = parseClientMessage({ type: 'create_session', title: 't', cwd: '', channel: '../x' })
  assert.equal(bad?.type === 'create_session' && bad.channel, undefined)
})

test('sidebar counts: open tasks per channel, and an orange dot when one needs you', async () => {
  const { channelCounts } = await import('../core/junior/channels.js')
  const { taskGroups } = await import('../core/junior/threads.js')
  const T = NOW
  const sessions = [
    { id: 'a', title: 'A', status: 'idle', updatedAt: T, channel: 'billing', waiting: true },
    { id: 'b', title: 'B', status: 'running', updatedAt: T, channel: 'billing' },
    { id: 'c', title: 'C', status: 'idle', updatedAt: T, channel: 'docs-site' },
    { id: 'd', title: 'D', status: 'idle', updatedAt: T, channel: 'docs-site', doneAt: T },
    { id: 'e', title: 'E', status: 'idle', updatedAt: T },
  ]
  const g = taskGroups(sessions, new Set(), T)
  assert.equal(g.you[0].channel, 'billing')
  const counts = channelCounts(g)
  assert.deepEqual(counts.get('billing'), { open: 2, needsYou: true })
  assert.deepEqual(counts.get('docs-site'), { open: 1, needsYou: false })
  assert.equal(counts.size, 2)
})

test('channel.md: the agent and model a channel runs on round-trip; Claude stays out of the file', async () => {
  const { parseChannelFile, serializeChannelFile, channelAgent } = await import('../server/channels.js')
  const spec = { title: 'Gemini lab', created: '2026-12-21', provider: 'gemini' as const, model: 'gemini-2.5-pro', instructions: 'Try things.' }
  const text = serializeChannelFile(spec)
  assert.match(text, /\nprovider: gemini\nmodel: gemini-2\.5-pro\n/)
  const back = parseChannelFile('gemini-lab', text)
  assert.deepEqual(back.errors, [])
  assert.deepEqual(back.spec, spec)
  assert.deepEqual(channelAgent(back.spec), { provider: 'gemini', model: 'gemini-2.5-pro' })

  // claude is the default: written by hand it reads back as no provider at all
  const claude = parseChannelFile('x', '---\ntitle: X\nprovider: claude\nmodel: opus\n---\n')
  assert.deepEqual(claude.errors, [])
  assert.equal(claude.spec.provider, undefined)
  assert.deepEqual(channelAgent(claude.spec), { provider: 'claude', model: 'opus' })
  assert.doesNotMatch(serializeChannelFile({ title: 'X', created: '', provider: 'claude', instructions: '' }), /provider/)

  // an agent Junior doesn't know is listed, and the channel loads on Claude
  const bad = parseChannelFile('y', '---\ntitle: Y\nprovider: llama\n---\n')
  assert.ok(bad.errors.some((e) => e.includes('provider "llama"')))
  assert.deepEqual(channelAgent(bad.spec), { provider: 'claude', model: null })
  assert.deepEqual(channelAgent(null), { provider: 'claude', model: null })
})
