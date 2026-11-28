import assert from 'node:assert/strict'
import test from 'node:test'
import { beijing } from './helpers.mjs'
import { foldTurnCostUsage, turnCostUsageDefinition } from '../index.js'

const HOUR = 60 * 60 * 1000
const init = (inherited = 0) => turnCostUsageDefinition.init({}, inherited)

function requestHeader(time, model, reason = 'initial') {
  return { type: 'request/header', seq: 0, time, data: { header: { config: { provider: 'deepseek-account', model } }, reason } }
}

function message(time, usage, model = 'deepseek-flash') {
  return {
    type: 'assistant/message', seq: 0, time,
    data: {
      turn: 1, step: 1,
      message: { source: { kind: 'model', provider: 'deepseek-account', model } },
      stream: [],
      ...(usage === undefined ? {} : { usage }),
    },
  }
}

function attempt(time, usage, streamUsage) {
  const stream = []
  if (streamUsage !== undefined) stream.push({ time, chunk: { type: 'usage', usage: streamUsage } })
  return { type: 'assistant/attempt', seq: 0, time, data: { turn: 2, step: 3, stream } }
}

function fold(state, ...events) {
  return events.reduce((next, event) => foldTurnCostUsage(next, event), state)
}

test('the projection declares the current state version and view contract', () => {
  assert.equal(turnCostUsageDefinition.key, 'turnCostUsage')
  assert.equal(turnCostUsageDefinition.stateVersion, 2)
  assert.equal(turnCostUsageDefinition.wire.summary, false)
  const state = init()
  assert.deepEqual(state.view, { buckets: {}, seeded: false })
  assert.equal(state.seeded, false)
  assert.equal(state.inherited, 0)
  assert.equal(turnCostUsageDefinition.wire.view(state), state.view)
})

test('a request header anchors the hour and supplies the model for failed attempts', () => {
  const at = beijing(2026, 11, 27, 10, 15)
  let state = init()
  state = fold(state, requestHeader(at, 'deepseek-v4-pro'))
  assert.equal(state.since, at)
  assert.equal(state.currentModel, 'deepseek-v4-pro')
  state = fold(state, message(at + 5000, { inputTokens: 1e6, outputTokens: 0 }, 'deepseek-v4-pro'))
  const hour = String(Math.floor(at / HOUR))
  assert.deepEqual(state.view.buckets, { 'deepseek-v4-pro': { [hour]: { input: 1e6, cacheRead: 0, output: 0 } } })
  // A failed attempt carries no message route: price it with the request route.
  state = fold(state, attempt(at + 9000, undefined, { inputTokens: 10, outputTokens: 5 }))
  assert.deepEqual(state.view.buckets['deepseek-v4-pro'][hour], { input: 1e6 + 10, cacheRead: 0, output: 5 })
})

test('step starts and retry starts re-anchor the hour when no header is logged', () => {
  const started = beijing(2026, 11, 27, 20, 0)
  const retriedAt = beijing(2026, 11, 27, 21, 0)
  let state = init()
  state = fold(
    state,
    { type: 'request/header', seq: 0, time: beijing(2026, 11, 27, 19, 0), data: { header: { config: { model: 'deepseek-flash' } }, reason: 'initial' } },
    { type: 'step/start', seq: 0, time: started, data: { turn: 2, step: 3 } },
    attempt(started + 1000, undefined, { inputTokens: 1, outputTokens: 0 }),
  )
  assert.deepEqual(state.view.buckets['deepseek-flash'][String(Math.floor(started / HOUR))], { input: 1, cacheRead: 0, output: 0 })
  state = fold(
    state,
    { type: 'llm/retry-started', seq: 0, time: retriedAt, data: { turn: 2, step: 3, retry: 1, retryId: 'r1' } },
    attempt(retriedAt + 1000, undefined, { inputTokens: 2, outputTokens: 0 }),
  )
  assert.deepEqual(state.view.buckets['deepseek-flash'][String(Math.floor(retriedAt / HOUR))], { input: 2, cacheRead: 0, output: 0 })
})

test('each settlement adds to the total (silent retries stay billed)', () => {
  const at = beijing(2026, 11, 27, 10, 0)
  let state = init()
  state = fold(
    state,
    requestHeader(at, 'deepseek-flash'),
    { type: 'step/start', seq: 0, time: at, data: { turn: 1, step: 1 } },
    attempt(at + 1000, undefined, { inputTokens: 5, outputTokens: 1 }),
    message(at + 2000, { inputTokens: 7, outputTokens: 2 }, 'deepseek-flash'),
  )
  const hour = String(Math.floor(at / HOUR))
  assert.deepEqual(state.view.buckets['deepseek-flash'][hour], { input: 12, cacheRead: 0, output: 3 })
})

test('missing cache reads count as zero and invalid samples are ignored', () => {
  const at = beijing(2026, 11, 27, 10, 0)
  let state = fold(init(), requestHeader(at, 'deepseek-flash'), message(at, { inputTokens: 1, outputTokens: 1 }))
  assert.equal(state.view.buckets['deepseek-flash'][String(Math.floor(at / HOUR))].cacheRead, 0)
  const before = state
  state = fold(state, message(at + 1, { inputTokens: -1, outputTokens: 1 }))
  assert.equal(state, before)
  state = fold(state, { type: 'tool/call', seq: 0, time: at, data: {} })
  assert.equal(state, before)
})

test('lifecycle-only changes keep the published view reference', () => {
  const state = init()
  const anchored = fold(state, requestHeader(beijing(2026, 11, 27, 10, 0), 'deepseek-flash'))
  assert.notEqual(anchored, state)
  assert.equal(anchored.view, state.view)
  const cleared = fold(anchored, { type: 'turn/end', seq: 0, time: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(cleared.view, state.view)
  assert.equal(cleared.since, undefined)
  // Replaying the same anchor keeps the state reference.
  assert.equal(fold(anchored, requestHeader(beijing(2026, 11, 27, 10, 0), 'deepseek-flash')), anchored)
})

test('fork-inherited sessions are labelled and fold only their own suffix', () => {
  const plain = init(0)
  assert.equal(plain.view.seeded, false)
  assert.equal(plain.view.ownFrom, undefined)

  const seeded = init(3)
  assert.equal(seeded.view.seeded, true)
  assert.equal(seeded.inherited, 3)
  assert.equal(seeded.view.ownFrom, undefined)

  // Events inside the inherited prefix are billed to the parent Session.
  let state = fold(seeded,
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    { type: 'request/header', seq: 1, time: 2000, data: { header: { config: { model: 'deepseek-flash' } }, reason: 'initial' } },
    message(3000, { inputTokens: 999, outputTokens: 0 }))
  assert.deepEqual(state.view.buckets, {})
  assert.equal(state.ownFrom, undefined)

  // The first own event stamps the fork cut; only later usage is billed.
  const cut = beijing(2026, 11, 27, 10, 0)
  state = fold(state, { type: 'request/header', seq: 3, time: cut, data: { header: { config: { model: 'deepseek-flash' } }, reason: 'resume' } })
  assert.equal(state.ownFrom, cut)
  assert.equal(state.view.ownFrom, cut)
  assert.equal(state.since, cut)
  state = fold(state, { type: 'assistant/message', seq: 4, time: cut + 500, data: { turn: 1, step: 1, message: { source: { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' } }, stream: [], usage: { inputTokens: 5, outputTokens: 1 } } })
  assert.deepEqual(state.view.buckets['deepseek-flash'][String(Math.floor(cut / HOUR))], { input: 5, cacheRead: 0, output: 1 })
})

test('schemas reject malformed state and view values', () => {
  assert.throws(() => turnCostUsageDefinition.stateSchema.parse({ view: { buckets: {}, seeded: false }, seeded: false, inherited: 0, since: 'x' }), /invalid state/)
  assert.throws(() => turnCostUsageDefinition.stateSchema.parse({ view: { buckets: [], seeded: false }, seeded: false, inherited: 0 }), /invalid state/)
  assert.throws(() => turnCostUsageDefinition.stateSchema.parse({ view: { buckets: {}, seeded: false } }), /invalid state/)
  assert.throws(() => turnCostUsageDefinition.wire.viewSchema.parse({ buckets: {}, seeded: 1 }), /invalid usage view/)
  assert.throws(() => turnCostUsageDefinition.wire.viewSchema.parse({ buckets: {}, seeded: false, ownFrom: 'x' }), /invalid usage view/)
  assert.throws(() => turnCostUsageDefinition.wire.viewSchema.parse({ buckets: { model: { h: { input: 1 } } }, seeded: false }), /invalid usage view/)
})