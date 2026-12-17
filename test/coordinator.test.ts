import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COORDINATOR_DISALLOWED, coordinatorAppend, threadAppend } from '../core/junior/coordinator.js'
import { addPin } from '../core/junior/pins.js'

test('the coordinator block hands work to threads, by the rules', () => {
  const text = coordinatorAppend({ juniorName: 'Junior', pins: [] })
  assert.match(text, /## You coordinate the user's work/)
  assert.match(text, /Hand each task to a thread with start_session\. One thread per task\. The thread is you, Junior, with every tool\./)
  assert.match(text, /the user's exact words, in quotes/)
  assert.match(text, /"Context from Junior:"/)
  assert.match(text, /Reading it back: <the task>\. <what waits for the user>\."/)
  assert.match(text, /Added to the <title> thread\./)
  assert.match(text, /call pin_note/)
  assert.match(text, /"Pointers:"/)
  assert.match(text, /"Done when:"/)
  assert.match(text, /read_work_log/)
  assert.match(text, /Forward every image and file the user attached in `attachments`/)
  assert.doesNotMatch(text, /do it yourself/)
  assert.doesNotMatch(text, /## Pinned notes/)
})

test('the coordinator names no other agents or teammates', () => {
  const text = coordinatorAppend({ juniorName: 'Junior', pins: [] })
  assert.doesNotMatch(text, /`agent`|teammate|their agents|the user's team/i)
})

test("Junior's chat can't edit or run commands; reads stay", () => {
  for (const t of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'Task', 'Agent']) assert.ok(COORDINATOR_DISALLOWED.includes(t), t)
  for (const t of ['Read', 'Grep', 'Glob']) assert.ok(!COORDINATOR_DISALLOWED.includes(t), t)
})

test('a thread leads each reply with a sentence that stands alone', () => {
  const text = threadAppend('Robin')
  assert.match(text, /## You are a thread/)
  assert.match(text, /Robin started this chat/)
  assert.match(text, /start the reply with one plain sentence that says the outcome/)
})

test("the persona's name is the one used", () => {
  assert.match(coordinatorAppend({ juniorName: 'Robin', pins: [] }), /"Context from Robin:"/)
})

test('active pins ride along', () => {
  const { pins } = addPin([], { text: 'Onboarding belongs to another team', scope: 'always' }, Date.now())
  const text = coordinatorAppend({ juniorName: 'Junior', pins })
  assert.match(text, /## Pinned notes\n.*\n- Onboarding belongs to another team \(standing; p-/)
})
