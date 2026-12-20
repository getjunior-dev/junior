import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findChannelChat, findDm, isChannelChat, isCoordinator, isJuniorDm } from '../core/junior/dms.js'
import { coordinatorAppend } from '../core/junior/coordinator.js'

const dm = { id: 'dm', kind: 'dm' }
const billing = { id: 'b', kind: 'dm', channel: 'billing' }
const oncall = { id: 'o', kind: 'dm', channel: 'on-call' }
const oldAgentDm = { id: 'a', kind: 'dm', agent: 'junior:reviewer' }
const task = { id: 't', kind: 'chat', channel: 'billing' }

test("a channel's chat is a DM with a channel, and not Junior's DM", () => {
  assert.equal(isJuniorDm(dm), true)
  assert.equal(isJuniorDm(billing), false)
  assert.equal(isChannelChat(billing), true)
  assert.equal(isChannelChat(task), false)
  assert.equal(isChannelChat(oldAgentDm), false)
  assert.equal(isCoordinator(dm) && isCoordinator(billing), true)
  assert.equal(isCoordinator(task) || isCoordinator(oldAgentDm), false)
})

test('the DM and each channel chat are found apart', () => {
  const rows = [billing, task, oncall, dm]
  assert.equal(findDm(rows)?.id, 'dm')
  assert.equal(findChannelChat(rows, 'billing')?.id, 'b')
  assert.equal(findChannelChat(rows, 'on-call')?.id, 'o')
  assert.equal(findChannelChat(rows, 'docs'), undefined)
  assert.equal(findDm([billing, task]), undefined)
})

test("a channel's chat coordinates in its channel", () => {
  const text = coordinatorAppend({ juniorName: 'Junior', pins: [], channel: { slug: 'billing', title: 'Billing' } })
  assert.match(text, /the user's chat with you in the #billing channel \("Billing"\)/)
  assert.match(text, /Threads you start here are in #billing on their own, and report back here\./)
  assert.match(text, /Hand each task to a thread with start_session/)
  assert.doesNotMatch(coordinatorAppend({ juniorName: 'Junior', pins: [] }), /channel/)
})
