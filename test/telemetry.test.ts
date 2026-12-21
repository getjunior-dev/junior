/**
 * Anonymous usage telemetry (core/telemetry/events.ts): what may leave the
 * Mac, and when anything does. The allowlist is the privacy promise in
 * TELEMETRY.md, so these cases are that promise.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clean, decide, durationBucket, EVENTS, localDay, providerOf } from '../core/telemetry/events.js'

const APP = { surface: 'app' }

test('an unknown event is dropped', () => {
  assert.equal(clean('prompt_typed', { text: 'secret' }), null)
  assert.equal(clean('__proto__'), null)
})

test('only listed properties with listed values go out', () => {
  assert.deepEqual(clean('message_sent', { where: 'dm', text: 'fix the deploy in acme/api' }), { where: 'dm' })
  assert.deepEqual(clean('message_sent', { where: '/Users/me/acme' }), {})
  assert.deepEqual(clean('handoff', { kind: 'review', item: 'github:acme/api#12' }), { kind: 'review' })
  assert.deepEqual(clean('channel_created', { title: 'Billing' }), {})
})

test('versions must look like versions', () => {
  assert.deepEqual(clean('app_updated', { from: '0.20.0', to: '0.21.0-dev.gabc1234' }), { from: '0.20.0', to: '0.21.0-dev.gabc1234' })
  assert.deepEqual(clean('app_updated', { from: 'acme internal', to: '1.0.0' }), { to: '1.0.0' })
})

test('a custom model name stays home', () => {
  assert.equal(clean('thread_started', { model: 'claude-opus-5-5' })?.model, 'claude-opus-5-5')
  assert.equal(clean('thread_started', { model: 'gpt-5.2-codex' })?.model, 'gpt-5.2-codex')
  assert.equal(clean('thread_started', { model: 'acme-finetune-payments' })?.model, 'other')
})

test('no property is free text', () => {
  for (const [event, spec] of Object.entries(EVENTS)) {
    for (const [key, allowed] of Object.entries(spec)) {
      assert.ok(Array.isArray(allowed) || allowed === 'version' || allowed === 'model', `${event}.${key} must be an enum, a version or a model`)
    }
  }
})

test('durations are buckets', () => {
  assert.equal(durationBucket(10_000), '<1m')
  assert.equal(durationBucket(3 * 60_000), '1-5m')
  assert.equal(durationBucket(10 * 60_000), '5-15m')
  assert.equal(durationBucket(30 * 60_000), '15-60m')
  assert.equal(durationBucket(3 * 60 * 60_000), '>1h')
})

test('providers map onto the enum', () => {
  assert.equal(providerOf(undefined), 'claude')
  assert.equal(providerOf('cursor'), 'grok')
  assert.equal(providerOf('something-new'), 'other')
})

test('who decides: env, then CI, then a checkout, then the key, then the user', () => {
  assert.deepEqual(decide({}, APP, true, true), { sending: true })
  assert.deepEqual(decide({ JUNIOR_TELEMETRY: '0' }, APP, true, true), { sending: false, reason: 'env' })
  assert.deepEqual(decide({ DO_NOT_TRACK: '1' }, APP, true, true), { sending: false, reason: 'env' })
  assert.deepEqual(decide({ DO_NOT_TRACK: '0' }, APP, true, true), { sending: true })
  assert.deepEqual(decide({ CI: 'true' }, APP, true, true), { sending: false, reason: 'ci' })
  assert.deepEqual(decide({}, { surface: 'checkout' }, true, true), { sending: false, reason: 'dev' })
  assert.deepEqual(decide({ JUNIOR_TELEMETRY: '1' }, { surface: 'checkout' }, true, true), { sending: true })
  assert.deepEqual(decide({}, APP, false, true), { sending: false, reason: 'no-key' })
  assert.deepEqual(decide({}, APP, true, false), { sending: false, reason: 'user' })
  // env off beats asking for it
  assert.deepEqual(decide({ JUNIOR_TELEMETRY: '1', DO_NOT_TRACK: '1' }, APP, true, true), { sending: false, reason: 'env' })
})

test('the active day is local', () => {
  assert.equal(localDay(new Date(2026, 11, 1, 23, 59)), '2026-12-01')
})
