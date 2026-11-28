import assert from 'node:assert/strict'
import test from 'node:test'
import { beijing, chatNode, loadClient, nodeStore, renderedText } from './helpers.mjs'

const mod = await loadClient()
const { TurnCost, SessionCost } = mod.__internals

const START = beijing(2026, 11, 27, 10, 0) // Friday, peak
const END = beijing(2026, 11, 27, 10, 30)
const CHILD_START = START + 60 * 1000
const HOUR_KEY = String(Math.floor(CHILD_START / 3600000))

function parentSnapshot(usageOverride = {}) {
  const nodes = new Map()
  nodes.set('tail', chatNode('turn-tail', {
    turn: 1,
    time: END,
    seq: 10,
    closing: { finalNode: { messageId: 'm1', seq: 9 }, blocks: [], status: 'settled' },
    tokenUsage: {
      uncachedInputTokens: 1e6,
      outputTokens: 1e6,
      cacheReadTokens: 0,
      totalTokens: 2e6,
      routes: [{ provider: 'deepseek-account', model: 'deepseek-flash' }],
      ...usageOverride,
    },
  }))
  nodes.set('call', chatNode('tool-call', {
    root: { name: 'run_code', subCalls: [{ name: 'web_search' }] },
  }, { kind: 'turn', turn: { turn: 1 } }))
  return {
    nodes: nodeStore(nodes),
    legacy: { turnTimings: new Map([[1, { startTime: START, endTime: END }]]) },
  }
}

function childFace() {
  return {
    subscribe: () => () => {},
    getSnapshot: () => ({}),
    trackerSubscribe: () => () => {},
    trackerSnapshot: () => 1,
    refreshSelf: () => {},
    ensureProjection: () => {},
    ensureSession: () => {},
    turnsOf: (id) => (id === 'child-1'
      ? [{ turn: 2, startTime: CHILD_START, endTime: CHILD_START + 1000, usage: { uncachedInputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0 } }]
      : undefined),
    usageOf: (id) => (id === 'child-1'
      ? { buckets: { 'deepseek-flash': { [HOUR_KEY]: { input: 1e6, cacheRead: 0, output: 0 } } }, seeded: false }
      : undefined),
    identityOf: () => ({ mode: 'continuable', label: 'child', seq: 0 }),
    modelOf: () => 'deepseek-flash',
    catalogOf: () => undefined,
    partialOf: () => false,
    catalogEpoch: () => 0,
    ownUsage: () => undefined,
  }
}

test('TurnCost renders the Turn total including its child', () => {
  const projections = {
    subagentCatalog: [{ id: 'child-1', name: 'Child', mode: 'continuable', createdAt: START + 5000 }],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
  }
  const t = (key, params) => String(key) + (params === undefined ? '' : ' ' + JSON.stringify(params))
  const tree = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    t,
    subagents: childFace(),
  })
  assert.equal(tree.type, 'span')
  const button = tree.children[0]
  assert.equal(renderedText(button).join(''), '¥12') // own ¥10 peak + child ¥2 peak
  assert.equal(button.props['data-dsh-turn-cost-subagents'], '1')
  assert.equal(button.props['data-dsh-turn-cost-period'], 'peak')
  assert.equal(button.props['aria-expanded'], false)
})

test('TurnCost uses the session model when the Turn has no route attribution', () => {
  const projections = {
    subagentCatalog: [],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-v4-pro' }, next: null },
  }
  const tree = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot({ routes: undefined })),
    useProjection: (key) => projections[key],
    t: (key) => String(key),
    subagents: childFace(),
  })
  const button = tree.children[0]
  assert.equal(renderedText(button).join(''), '¥36') // fallback pro: 1e6*9 + 1e6*27
  assert.equal(button.props['data-dsh-turn-cost-approximate'], '')
})

test('TurnCost renders nothing for an unfinished Turn', () => {
  const tree = TurnCost({
    messageId: 'other',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: () => undefined,
    t: (key) => String(key),
    subagents: childFace(),
  })
  assert.equal(tree, null)
})

test('SessionCost renders the whole-log Host total plus child sessions', () => {
  const projections = {
    subagentCatalog: [{ id: 'child-1', name: 'Child', mode: 'continuable', createdAt: START }],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
    turnCostUsage: { buckets: { 'deepseek-flash': { [HOUR_KEY]: { input: 1e6, cacheRead: 0, output: 0 } } }, seeded: false },
  }
  const tree = SessionCost({
    sessionId: 'session-1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    useSession: (selector) => selector({ hasMore: false }),
    t: () => 'session-cost',
    subagents: { ...childFace(), subscribe: () => () => {}, getSnapshot: () => ({ byId: {} }) },
  })
  assert.equal(tree.type, 'span')
  assert.equal(renderedText(tree).join(''), '¥4')
  assert.equal(tree.props['data-dsh-session-cost-partial'], undefined)
})

test('SessionCost falls back to loaded Turns and marks a lower bound', () => {
  const projections = { subagentCatalog: [], modelSelection: undefined, turnCostUsage: undefined }
  const tree = SessionCost({
    sessionId: 'session-1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    useSession: (selector) => selector({ hasMore: true }),
    t: () => 'session-cost',
    subagents: { ...childFace(), subscribe: () => () => {}, getSnapshot: () => ({ byId: {} }) },
  })
  assert.equal(renderedText(tree).join(''), '≥¥10')
  assert.equal(tree.props['data-dsh-session-cost-partial'], '')
})
test('a child created in an earlier Turn is charged to the Turn that resumed it', () => {
  const projections = {
    subagentCatalog: [{ id: 'child-1', name: 'Child', mode: 'continuable', createdAt: START - 3600000 }],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
  }
  const tree = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    t: (key) => String(key),
    subagents: childFace(),
  })
  assert.equal(renderedText(tree.children[0]).join(''), '¥12')
  assert.equal(tree.children[0].props['data-dsh-turn-cost-subagents'], '1')
})

test('a forked child session is excluded and marked approximate', () => {
  const projections = {
    subagentCatalog: [{ id: 'child-1', name: 'Child', mode: 'continuable', createdAt: START + 5000 }],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
  }
  const face = childFace()
  face.usageOf = (id) => (id === 'child-1' ? { buckets: {}, seeded: true } : undefined)
  const tree = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    t: (key) => String(key),
    subagents: face,
  })
  assert.equal(renderedText(tree.children[0]).join(''), '¥10')
  assert.equal(tree.children[0].props['data-dsh-turn-cost-approximate'], '')
  assert.equal(tree.children[0].props['data-dsh-turn-cost-subagents'], undefined)
})
test('inherited Turns of a fork-seeded Session render no cost pill', () => {
  const seededProjection = (ownFrom) => ({
    subagentCatalog: [],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
    turnCostUsage: { buckets: {}, seeded: true, ownFrom },
  })
  const inherited = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => seededProjection(END)[key],
    t: (key) => String(key),
    subagents: childFace(),
  })
  assert.equal(inherited, null)

  const own = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => seededProjection(START - 1000)[key],
    t: (key) => String(key),
    subagents: childFace(),
  })
  assert.equal(renderedText(own.children[0]).join(''), '¥10')
})

test('SessionCost prices a seeded Session from its own suffix and flags it', () => {
  const projections = {
    subagentCatalog: [],
    modelSelection: { lastUsed: { provider: 'deepseek-account', model: 'deepseek-flash' }, next: null },
    turnCostUsage: { buckets: { 'deepseek-flash': { [HOUR_KEY]: { input: 1e6, cacheRead: 0, output: 0 } } }, seeded: true, ownFrom: START },
  }
  const tree = SessionCost({
    sessionId: 'session-1',
    useChat: (selector) => selector(parentSnapshot()),
    useProjection: (key) => projections[key],
    useSession: (selector) => selector({ hasMore: false }),
    t: () => 'session-cost',
    subagents: { ...childFace(), subscribe: () => () => {}, getSnapshot: () => ({ byId: {} }) },
  })
  assert.equal(renderedText(tree).join(''), '¥2')
  assert.equal(tree.props['data-dsh-session-cost-seeded'], '')
})
