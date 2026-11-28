/**
 * Host half of the turn-cost bundle: whole-log token buckets for the Session
 * total, independent of how much history a client has paged in.
 *
 * The projection folds every billed attempt of the complete durable log into
 * per-model, per-Beijing-hour buckets. The request hour is the `request/header`
 * time (the durable header appended immediately before dispatch), falling back
 * to the step start or the retry start when a log cut hides the header; that
 * matches when DeepSeek bills the call. The client owns prices and the
 * peak/off-peak calendar, so repricing never needs a Host change or a
 * state-version bump for price edits.
 *
 * Semantics deliberately differ from the official `tokenUsage` projection in
 * two places:
 *
 * 1. Every settlement adds its own usage. A failed attempt that reported usage
 *    (for example a refusal or a post-usage stream error) was billed by the
 *    provider, and recovery paths that retry without logging
 *    `llm/retry-started` (context compaction, image offload) must not replace
 *    it. One durable settlement is recorded per attempt, so summing cannot
 *    double count unless a future producer settles the same attempt twice.
 * 2. A fork-seeded Session folds only its own suffix: events inside the
 *    inherited prefix were billed to the parent Session, so counting them here
 *    would inflate a forked conversation's total and double count the parent.
 *    The view carries `seeded` and, once the first own event commits,
 *    `ownFrom` so the client can also suppress inherited Turn pills.
 */

const HOUR_MS = 60 * 60 * 1000

/** Model bucket used when a settlement carries no attributable route. */
const UNKNOWN_MODEL = 'unknown'

/** @returns the last billing `usage` carried by one attempt's recorded stream. */
function streamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  let found
  for (const entry of stream) {
    if (entry === null || typeof entry !== 'object') continue
    const chunk = entry.chunk
    if (chunk !== null && chunk !== undefined && chunk.type === 'usage' && chunk.usage !== undefined) {
      found = chunk.usage
      continue
    }
    // Raw records are never packed, but tolerate a flattened sample too.
    if (entry.type === 'usage' && entry.usage !== undefined) found = entry.usage
  }
  return found
}

/** @returns a safe non-negative finite count, or undefined. */
function safeCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** @returns the normalized bucket of one attempt, or undefined when unusable. */
function attemptBucket(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const input = safeCount(usage.inputTokens)
  const output = safeCount(usage.outputTokens)
  const cacheRead = safeCount(usage.cacheReadTokens) ?? 0
  if (input === undefined || output === undefined) return undefined
  return { input, cacheRead, output }
}

/** @returns the route carried by one assistant settlement, when present. */
function settlementModel(event) {
  const message = event.type === 'assistant/message' ? event.data.message : undefined
  const source = message === null || message === undefined ? undefined : message.source
  const model = source === null || source === undefined ? undefined : source.model
  return typeof model === 'string' && model.length > 0 ? model : undefined
}

/** @returns the model named by one durable request header, when present. */
function headerModel(event) {
  const header = event.data === null || event.data === undefined ? undefined : event.data.header
  const config = header === null || header === undefined ? undefined : header.config
  const model = config === null || config === undefined ? undefined : config.model
  return typeof model === 'string' && model.length > 0 ? model : undefined
}

/** @returns whether one hour bucket is all zeroes. */
function emptyBucket(bucket) {
  return bucket === undefined || (bucket.input === 0 && bucket.cacheRead === 0 && bucket.output === 0)
}

/**
 * Add one attempt bucket to the model/hour map, dropping keys that become
 * empty so a replayed hour does not accumulate dead entries.
 */
function addBucket(state, model, hour, bucket) {
  const models = state.view.buckets
  const hours = models[model] ?? {}
  const previous = hours[hour] ?? { input: 0, cacheRead: 0, output: 0 }
  const next = {
    input: previous.input + bucket.input,
    cacheRead: previous.cacheRead + bucket.cacheRead,
    output: previous.output + bucket.output,
  }
  const nextHours = { ...hours }
  if (emptyBucket(next)) delete nextHours[hour]
  else nextHours[hour] = next
  const nextModels = { ...models }
  if (Object.keys(nextHours).length === 0) delete nextModels[model]
  else nextModels[model] = nextHours
  return { ...state, view: { ...state.view, buckets: nextModels } }
}

/**
 * Fold one session event into the whole-log usage buckets.
 *
 * A fork-seeded Session folds only its own suffix: events before
 * `inheritedEventCount` were billed in the parent Session and are skipped, so
 * a forked conversation or child's projection never double counts them. The
 * first own event stamps `ownFrom` so the client can tell inherited Turn rows
 * (already billed elsewhere) from Turns this Session actually paid for.
 * @param state - current model/hour buckets plus the open attempt facts.
 * @param event - committed session event.
 * @returns the same state for irrelevant events, else the updated state.
 */
export function foldTurnCostUsage(state, event) {
  if (state.seeded && event.seq < state.inherited) return state
  const base = state.seeded && state.ownFrom === undefined
    ? { ...state, ownFrom: event.time, view: { ...state.view, ownFrom: event.time } }
    : state
  switch (event.type) {
    case 'request/header': {
      const model = headerModel(event)
      if (base.since === event.time && (model === undefined || model === base.currentModel)) return base
      return {
        ...base,
        since: event.time,
        ...(model === undefined ? {} : { currentModel: model }),
      }
    }
    case 'step/start':
    case 'llm/retry-started':
      return base.since === event.time ? base : { ...base, since: event.time }
    case 'step/end':
    case 'turn/end':
      return base.since === undefined ? base : { ...base, since: undefined }
    case 'assistant/message':
    case 'assistant/attempt': {
      const usage = event.type === 'assistant/message'
        ? event.data.usage ?? streamUsage(event.data.stream)
        : streamUsage(event.data.stream)
      const bucket = attemptBucket(usage)
      if (bucket === undefined) return base
      const model = settlementModel(event) ?? base.currentModel ?? base.lastModel ?? UNKNOWN_MODEL
      const at = base.since ?? event.time
      const hour = String(Math.floor(at / HOUR_MS))
      const next = addBucket(base, model, hour, bucket)
      const lastModel = settlementModel(event) === undefined ? base.lastModel : model
      if (next === base && lastModel === base.lastModel) return base
      return { ...next, lastModel }
    }
    default:
      return base
  }
}

/** @returns whether a value is a bucket map acceptable to the view schema. */
function validBuckets(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  for (const hours of Object.values(value)) {
    if (hours === null || typeof hours !== 'object' || Array.isArray(hours)) return false
    for (const bucket of Object.values(hours)) {
      if (bucket === null || typeof bucket !== 'object') return false
      if (!Number.isFinite(bucket.input) || !Number.isFinite(bucket.cacheRead) || !Number.isFinite(bucket.output)) return false
    }
  }
  return true
}

/** @returns whether a value is this unit's whole-log view. */
function validView(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if (typeof value.seeded !== 'boolean') return false
  if (value.ownFrom !== undefined && !Number.isFinite(value.ownFrom)) return false
  return validBuckets(value.buckets)
}

/** Minimal schema surface: the projection registry only calls `parse`. */
const viewSchema = {
  parse(value) {
    if (!validView(value)) throw new Error('turn-cost: invalid usage view')
    return value
  },
}

const stateSchema = {
  parse(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('turn-cost: invalid state')
    if (!validView(value.view)) throw new Error('turn-cost: invalid state view')
    if (typeof value.seeded !== 'boolean' || !Number.isFinite(value.inherited)) throw new Error('turn-cost: invalid state seed facts')
    if (value.since !== undefined && !Number.isFinite(value.since)) throw new Error('turn-cost: invalid state clock')
    if (value.ownFrom !== undefined && !Number.isFinite(value.ownFrom)) throw new Error('turn-cost: invalid state clock')
    if (value.currentModel !== undefined && typeof value.currentModel !== 'string') throw new Error('turn-cost: invalid state model')
    if (value.lastModel !== undefined && typeof value.lastModel !== 'string') throw new Error('turn-cost: invalid state model')
    return value
  },
}

/** Whole-log model/hour usage buckets contributed to every Session. */
export const turnCostUsageDefinition = {
  key: 'turnCostUsage',
  stateVersion: 2,
  stateSchema,
  /**
   * @param _header - immutable session metadata (unused; the fold reads the log).
   * @param inheritedEventCount - fork-inherited prefix length; nonzero makes
   *   this a seeded Session whose inherited prefix is skipped.
   */
  init: (_header, inheritedEventCount) => {
    const inherited = typeof inheritedEventCount === 'number' && inheritedEventCount > 0 ? inheritedEventCount : 0
    return {
      view: { buckets: {}, seeded: inherited > 0 },
      seeded: inherited > 0,
      inherited,
      ownFrom: undefined,
      since: undefined,
      currentModel: undefined,
      lastModel: undefined,
    }
  },
  apply: foldTurnCostUsage,
  wire: {
    viewSchema,
    view: state => state.view,
    summary: false,
  },
}

/** @returns the projection handle, registered on the calling plugin's fiber. */
export async function apply(ctx) {
  await ctx.sessionProjections.register(turnCostUsageDefinition)
}

export const inject = ['sessionProjections']
