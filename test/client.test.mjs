import assert from 'node:assert/strict'
import test from 'node:test'
import { beijing, chatNode, loadClient, nodeStore } from './helpers.mjs'

const mod = await loadClient()
const {
  CN_HOLIDAYS, computeCost, formatCny, isPeakInstant, periodBoundaryInstants, priceUsageBuckets,
  readChildTurns, resolveBillingPeriod, resolvePricing, selectionModelId, subagentEntries,
  turnTimingsIndex, usageBucketsOf, usageSeededOf, chatSnapshotIndex, tailOfTurn, turnToolCallCount,
  loadedTurnCosts, childAttribution,
} = mod.__internals

test('peak windows are inclusive at the start and exclusive at the end', () => {
  const friday = (hour, minute) => beijing(2026, 11, 27, hour, minute)
  assert.equal(isPeakInstant(friday(8, 59)), false)
  assert.equal(isPeakInstant(friday(9, 0)), true)
  assert.equal(isPeakInstant(friday(11, 59)), true)
  assert.equal(isPeakInstant(friday(12, 0)), false)
  assert.equal(isPeakInstant(friday(13, 59)), false)
  assert.equal(isPeakInstant(friday(14, 0)), true)
  assert.equal(isPeakInstant(friday(17, 59)), true)
  assert.equal(isPeakInstant(friday(18, 0)), false)
})

test('weekends and the 2026 statutory holidays are off-peak all day', () => {
  assert.equal(isPeakInstant(beijing(2026, 11, 28, 10, 0)), false) // Saturday
  assert.equal(isPeakInstant(beijing(2026, 11, 29, 10, 0)), false) // Sunday
  assert.equal(isPeakInstant(beijing(2026, 10, 1, 10, 0)), false) // National Day (Thursday)
  assert.equal(isPeakInstant(beijing(2026, 2, 17, 10, 0)), false) // Spring Festival (Tuesday)
  assert.equal(isPeakInstant(beijing(2026, 5, 4, 10, 0)), false) // Labour Day (Monday)
  assert.deepEqual([...CN_HOLIDAYS[2026]], [
    '2026-01-01', '2026-01-02', '2026-01-03',
    '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
    '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
    '2026-04-04', '2026-04-05', '2026-04-06',
    '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
    '2026-06-19', '2026-06-20', '2026-06-21',
    '2026-09-25', '2026-09-26', '2026-09-27',
    '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
    '2026-10-06', '2026-10-07',
  ])
})

test('2027 statutory holidays and makeup weekends are off-peak all day', () => {
  const holidays = [
    '2027-01-01', '2027-01-02', '2027-01-03',
    '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
    '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
    '2027-04-03', '2027-04-04', '2027-04-05',
    '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
    '2027-06-09',
    '2027-09-15',
    '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05',
    '2027-10-06', '2027-10-07',
  ]
  assert.deepEqual([...CN_HOLIDAYS[2027]], holidays)
  for (const holiday of holidays) {
    const [year, month, day] = holiday.split('-').map(Number)
    assert.equal(isPeakInstant(beijing(year, month, day, 10, 0)), false, holiday)
    assert.equal(isPeakInstant(beijing(year, month, day, 15, 0)), false, holiday)
  }
  // DeepSeek's weekend rule applies even on official makeup workdays.
  for (const [month, day] of [[1, 31], [2, 14], [5, 8], [9, 26], [10, 9]]) {
    assert.equal(isPeakInstant(beijing(2027, month, day, 10, 0)), false)
  }
  assert.equal(isPeakInstant(beijing(2027, 1, 4, 10, 0)), true)
  const period = resolveBillingPeriod(beijing(2027, 1, 1, 9, 0), beijing(2027, 1, 1, 10, 0))
  assert.deepEqual(period, { peak: false, spans: false, startKnown: true, year: 2027, holidayYearCovered: true })
})

test('2027 holiday session buckets use off-peak prices', () => {
  const hour = Math.floor(beijing(2027, 1, 1, 10, 0) / 3600000)
  const weekdayHour = Math.floor(beijing(2027, 1, 4, 10, 0) / 3600000)
  const usage = { input: 10000, cacheRead: 0, output: 1000 }
  const price = at => priceUsageBuckets({ 'deepseek-flash': { [at]: usage } }, undefined).cny
  assert.equal(price(hour), 0.014)
  assert.equal(price(weekdayHour), 0.028)
})

test('an uncovered holiday year still bills weekday peak hours as peak', () => {
  assert.equal(isPeakInstant(beijing(2028, 1, 11, 10, 0)), true)
  const period = resolveBillingPeriod(beijing(2028, 1, 11, 10, 0), beijing(2028, 1, 11, 11, 0))
  assert.equal(period.peak, true)
  assert.equal(period.holidayYearCovered, false)
})

test('period resolution detects crossings and missing starts', () => {
  const inside = resolveBillingPeriod(beijing(2026, 11, 27, 10, 0), beijing(2026, 11, 27, 11, 0))
  assert.deepEqual(inside, { peak: true, spans: false, startKnown: true, year: 2026, holidayYearCovered: true })

  const crossed = resolveBillingPeriod(beijing(2026, 11, 27, 11, 50), beijing(2026, 11, 27, 12, 10))
  assert.equal(crossed.peak, false)
  assert.equal(crossed.spans, true)

  const acrossMidnight = resolveBillingPeriod(beijing(2026, 11, 27, 23, 50), beijing(2026, 11, 28, 0, 20))
  assert.equal(acrossMidnight.peak, false)
  assert.equal(acrossMidnight.spans, false)

  const missing = resolveBillingPeriod(undefined, beijing(2026, 11, 28, 12, 0))
  assert.equal(missing.startKnown, false)
  assert.equal(missing.peak, false)
})

test('boundary instants cover midnight and the peak windows only', () => {
  const start = beijing(2026, 11, 27, 8, 0)
  const end = beijing(2026, 11, 27, 19, 0)
  const instants = periodBoundaryInstants(start, end).map(at => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(at))
  assert.deepEqual(instants, ['09:00', '12:00', '14:00', '18:00'])
})

test('CNY formatting keeps a compact but readable precision', () => {
  assert.equal(formatCny(0), '¥0')
  assert.equal(formatCny(0.0000001), '¥0')
  assert.equal(formatCny(0.05), '¥0.05')
  assert.equal(formatCny(12.3456), '¥12.346')
  assert.equal(formatCny(250), '¥250')
  assert.equal(formatCny(1500), '¥1,500')
})

test('cost buckets are priced per million tokens and flag a missing cache report', () => {
  const rates = { input: 2, cacheRead: 0.04, output: 8 }
  const complete = computeCost({ uncachedInputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6 }, rates)
  assert.equal(complete.cny, 10.04)
  assert.equal(complete.incomplete, false)
  const missing = computeCost({ uncachedInputTokens: 1e6, outputTokens: 0 }, rates)
  assert.equal(missing.cacheRead, 0)
  assert.equal(missing.incomplete, true)
})

test('route resolution handles mixed, unknown, off-platform, and fallback routes', () => {
  const flash = { provider: 'deepseek-account', model: 'deepseek-flash' }
  const pro = { provider: 'deepseek-account', model: 'deepseek-v4-pro' }
  const one = resolvePricing({ routes: [flash] }, true, undefined)
  assert.equal(one.model, 'deepseek-flash')
  assert.equal(one.uniform, true)
  assert.equal(one.routeFallback, false)
  assert.equal(resolvePricing({ routes: [flash, pro] }, false, undefined).uniform, false)
  assert.equal(resolvePricing({ routes: [flash], other: true }, true, undefined).model, 'deepseek-flash')
  assert.equal(resolvePricing({ routes: [{ provider: 'openrouter', model: 'deepseek-flash' }] }, true, undefined).offPlatform, true)
  assert.equal(resolvePricing({}, true, 'deepseek-v4-pro').routeFallback, true)
  assert.equal(resolvePricing({}, true, 'not-priced'), null)
  assert.equal(resolvePricing({ routes: [{ provider: 'deepseek-account', model: 'unknown-model' }] }, true, undefined), null)
})

test('host bucket pricing attributes unknown-model buckets to the fallback model', () => {
  const hour = Math.floor(beijing(2026, 11, 27, 10, 0) / 3600000)
  const buckets = {
    'deepseek-flash': { [hour]: { input: 1e6, cacheRead: 0, output: 1e6 } },
    unknown: { [hour]: { input: 0, cacheRead: 0, output: 2e6 } },
  }
  const priced = priceUsageBuckets(buckets, 'deepseek-flash')
  assert.equal(priced.cny, 10 + 16)
  assert.equal(priced.fallback, true)
  assert.equal(priced.unknown, false)
  const withoutFallback = priceUsageBuckets({ unknown: { [hour]: { input: 1, cacheRead: 0, output: 0 } } }, undefined)
  assert.equal(withoutFallback.unknown, true)
  assert.equal(withoutFallback.cny, 0)
})

test('off-peak halves the price', () => {
  const peakHour = Math.floor(beijing(2026, 11, 27, 10, 0) / 3600000)
  const offHour = Math.floor(beijing(2026, 11, 27, 20, 0) / 3600000)
  const peak = priceUsageBuckets({ 'deepseek-flash': { [peakHour]: { input: 1e6, cacheRead: 0, output: 0 } } }, undefined)
  const off = priceUsageBuckets({ 'deepseek-flash': { [offHour]: { input: 1e6, cacheRead: 0, output: 0 } } }, undefined)
  assert.equal(peak.cny, 2)
  assert.equal(off.cny, 1)
})

test('model selection and host view shape helpers tolerate missing data', () => {
  assert.equal(selectionModelId({ lastUsed: { model: 'deepseek-v4-pro' }, next: null }), 'deepseek-v4-pro')
  assert.equal(selectionModelId({ lastUsed: null, next: { model: 'deepseek-flash' } }), 'deepseek-flash')
  assert.equal(selectionModelId({ lastUsed: { model: 'other' }, next: null }), undefined)
  assert.equal(selectionModelId(null), undefined)
  assert.deepEqual(usageBucketsOf({ buckets: {}, seeded: false }), {})
  assert.deepEqual(usageBucketsOf({ 'deepseek-flash': {} }), { 'deepseek-flash': {} })
  assert.equal(usageSeededOf({ buckets: {}, seeded: true }), true)
  assert.equal(usageSeededOf({ 'deepseek-flash': {} }), undefined)
  assert.equal(usageSeededOf(undefined), undefined)
})

test('child Turns are read from turn-tail nodes with their timings', () => {
  const nodes = new Map()
  nodes.set('1', chatNode('turn-tail', { turn: 1, time: 123, tokenUsage: { totalTokens: 5 } }))
  nodes.set('2', chatNode('turn-tail', { turn: 2, time: 456, tokenUsage: { totalTokens: 6 } }))
  nodes.set('3', chatNode('turn-tail', { turn: 3, time: 789 }))
  nodes.set('4', chatNode('assistant', { turn: 1 }))
  const snapshot = { nodes: nodeStore(nodes), legacy: { turnTimings: new Map([[1, { startTime: 100, endTime: 123 }]]) } }
  const turns = readChildTurns(snapshot)
  assert.equal(turns.length, 2)
  assert.deepEqual(turns[0], { turn: 1, startTime: 100, endTime: 123, usage: { totalTokens: 5 } })
  assert.equal(turns[1].startTime, undefined)
})

test('one snapshot index serves Turn tails and nested tool-call counts', () => {
  const nodes = new Map()
  nodes.set('tail', chatNode('turn-tail', {
    turn: 2, time: 200, tokenUsage: { totalTokens: 1 }, closing: { finalNode: { messageId: 'm2' } },
  }))
  nodes.set('call', chatNode('tool-call', {
    root: { name: 'run_code', subCalls: [{ name: 'web_search' }, { name: 'web_search' }, { name: 'web_fetch' }] },
  }, { kind: 'turn', turn: { turn: 2 } }))
  nodes.set('other', chatNode('tool-call', { root: { name: 'web_search' } }, { kind: 'turn', turn: { turn: 1 } }))
  const snapshot = { nodes: nodeStore(nodes) }
  assert.equal(tailOfTurn(snapshot, 'm2').turn, 2)
  assert.equal(tailOfTurn(snapshot, 'missing'), undefined)
  assert.equal(turnToolCallCount(snapshot, 'm2', 'web_search'), 2)
  assert.equal(chatSnapshotIndex(snapshot), chatSnapshotIndex(snapshot))
})

test('catalogs flatten depth-first and skip external children', () => {
  const catalog = [
    { id: 'a', name: 'A', mode: 'continuable', createdAt: 10 },
    { id: 'x', name: 'X', mode: 'external', createdAt: 11 },
    { id: 'b', label: 'B', mode: 'one-shot', createdAt: 12 },
  ]
  const nested = new Map([
    ['a', [{ id: 'c', name: 'C', mode: 'continuable', createdAt: 13 }]],
    ['c', [{ id: 'd', name: 'D', mode: 'continuable', createdAt: 14 }]],
  ])
  const entries = subagentEntries(catalog, (id) => nested.get(id), 0)
  assert.deepEqual(entries.map(entry => entry.id), ['a', 'c', 'd', 'b'])
  assert.equal(entries[1].parentId, 'a')
  assert.equal(entries[1].level, 1)
  assert.equal(entries[3].name, 'B')
  assert.deepEqual(subagentEntries(catalog, (id) => nested.get(id), 0), entries)
})

test('turn timings indexes are sorted and lookup-able', () => {
  const timings = new Map([
    [2, { startTime: 200, endTime: 300 }],
    [1, { startTime: 100 }],
    [3, { startTime: undefined }],
  ])
  const index = turnTimingsIndex(timings)
  assert.deepEqual(index.turns.map(window => window.turn), [1, 2])
  assert.equal(index.byTurn.get(2).endTime, 300)
  assert.equal(turnTimingsIndex(timings), index)
})

test('the loaded-Turn fallback totals only priced turns', () => {
  const nodes = new Map()
  nodes.set('1', chatNode('turn-tail', {
    turn: 1, time: beijing(2026, 11, 27, 12, 10), tokenUsage: { uncachedInputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0 },
  }))
  const timings = new Map([[1, { startTime: beijing(2026, 11, 27, 11, 50) }]])
  const snapshot = { nodes: nodeStore(nodes), legacy: { turnTimings: timings } }
  const priced = loadedTurnCosts(snapshot, 'deepseek-flash')
  assert.equal(priced.cny, 1) // end period is off-peak
  assert.equal(priced.approximate, true) // crossed the 12:00 boundary
  assert.equal(loadedTurnCosts({ nodes: nodeStore(new Map()) }, undefined), undefined)
})
test('shared child attribution costs, groups, and flags children per parent Turn', () => {
  const windows = [
    { turn: 1, startTime: 1000, endTime: 2000 },
    { turn: 2, startTime: 3000, endTime: 4000 },
  ]
  const timingIndex = { turns: windows, byTurn: new Map(windows.map(window => [window.turn, window])) }
  const catalog = [
    { id: 'a', name: 'A', mode: 'continuable', createdAt: 1500 },
    { id: 'b', name: 'B', mode: 'continuable', createdAt: 3500 },
    { id: 'c', name: 'C', mode: 'continuable', createdAt: 3600 },
    { id: 'd', name: 'D', mode: 'continuable', createdAt: 3700 },
  ]
  const usage = { uncachedInputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0 }
  const faces = {
    turnsOf: (id) => ({
      a: [{ turn: 1, startTime: 1200, endTime: 1300, usage }],
      b: [{ turn: 2, startTime: 3100, endTime: 3300, usage }],
      c: undefined,
    })[id],
    usageOf: (id) => (id === 'd' ? { buckets: {}, seeded: true } : { buckets: {}, seeded: false }),
    catalogOf: () => undefined,
    partialOf: (id) => id === 'b',
    modelOf: (id) => (id === 'a' ? 'deepseek-flash' : undefined),
  }
  const attribution = childAttribution(catalog, undefined, 0, timingIndex, 'deepseek-flash', 3, faces)
  const first = attribution.byTurn.get(1)
  assert.equal(first.total, 1) // flash off-peak input: ¥1 per million
  assert.deepEqual(first.groups.map(group => [group.id, group.cost]), [['a', 1]])
  const second = attribution.byTurn.get(2)
  assert.equal(second.total, 1) // route falls back to the session model
  assert.equal(second.approximate, true)
  assert.equal(second.partial, 1)
  assert.equal(second.pending, 1) // C is still unread
  assert.equal(second.seeded, 1) // D is fork-seeded and excluded from the amount
  assert.deepEqual(second.groups.map(group => [group.id, group.pending]), [['b', false], ['c', true]])
  // The cache serves the same attribution for an unchanged tracker epoch.
  assert.equal(childAttribution(catalog, undefined, 0, timingIndex, 'deepseek-flash', 3, faces), attribution)
  assert.notEqual(childAttribution(catalog, undefined, 0, timingIndex, 'deepseek-flash', 4, faces), attribution)
})
