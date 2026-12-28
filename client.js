/**
 * Turn cost — the CNY cost of one completed Turn and of the whole Session,
 * placed in the assistant action row and beside the Session title.
 *
 * The per-Turn amount is computed from the provider-reported, disjoint token
 * buckets of the Turn (uncached input, cache read, output) and DeepSeek's
 * official CNY-per-million-token prices, including its peak/off-peak billing
 * periods. The Session total comes from the Host `turnCostUsage` projection,
 * which buckets the whole durable log by model × Beijing hour; the client owns
 * the price list and the peak/off-peak calendar, so repricing never needs a
 * Host change.
 *
 * DeepSeek exposes no per-conversation cost API: `api.deepseek.com` reports
 * token `usage` on each response and a wallet balance at `GET /user/balance`,
 * so the fee is reconstructed here as token usage × the published price.
 * Clicking the amount opens the same kind of trigger-anchored detail panel the
 * token-usage pill uses; hovering is not required.
 *
 * Prices are a snapshot — the browser bundle has no Host configuration
 * channel — so a reprice or a new year of statutory holidays means editing the
 * tables below and reloading the bundle.
 *
 * Price source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 */
window.__ModuleLoader__.load({
  id: 'dsh-chat-cost-cn',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    const FLASH_RATES = {
      peak: { input: 2, cacheRead: 0.04, output: 8 },
      offPeak: { input: 1, cacheRead: 0.02, output: 4 },
    }
    const PRO_RATES = {
      peak: { input: 9, cacheRead: 0.3, output: 27 },
      offPeak: { input: 4.5, cacheRead: 0.15, output: 13.5 },
    }
    const PRICES_CNY_PER_MILLION = {
      'deepseek-flash': FLASH_RATES,
      // Retired model names the pricing page still bills at V4.1 Flash prices.
      'deepseek-v4-flash': FLASH_RATES,
      'deepseek-v4-flash-vision-exp': FLASH_RATES,
      'deepseek-v4-pro': PRO_RATES,
    }

    /** Beijing time is UTC+8 with no daylight saving. */
    const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

    /** Peak billing windows as [startMinute, endMinute) of a Beijing weekday. */
    const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]

    /** Local Beijing hours at which the billed period may change. */
    const PERIOD_BOUNDARY_HOURS = [0, 9, 12, 14, 18]

    /**
     * Published statutory holidays (Beijing dates) whose weekday days fall in a
     * peak window, so the peak rate must not apply. Full official ranges are
     * listed; weekend dates never reach this check. Missing years fall back to
     * weekday×time only and are flagged in the panel.
     * Sources: 国务院办公厅关于2026年、2027年部分节假日安排的通知.
     */
    const CN_HOLIDAYS = {
      2026: new Set([
        '2026-01-01', '2026-01-02', '2026-01-03',
        '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
        '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
        '2026-04-04', '2026-04-05', '2026-04-06',
        '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
        '2026-06-19', '2026-06-20', '2026-06-21',
        '2026-09-25', '2026-09-26', '2026-09-27',
        '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
        '2026-10-06', '2026-10-07',
      ]),
      2027: new Set([
        '2027-01-01', '2027-01-02', '2027-01-03',
        '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
        '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
        '2027-04-03', '2027-04-04', '2027-04-05',
        '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
        '2027-06-09',
        '2027-09-15',
        '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05',
        '2027-10-06', '2027-10-07',
      ]),
    }

    /** Locale namespace owned by this plugin (both dictionaries register together). */
    const NS = 'turn-cost'

    const DICTS = {
      zh: {
        'cost.titleShort': '本轮费用',
        'cost.triggerAria': '本轮费用 {amount}，点击查看明细',
        'cost.periodLabel': '计价时段',
        'cost.periodPeak': '高峰',
        'cost.periodOffPeak': '空闲',
        'cost.periodApprox': '（按结束时段，近似）',
        'cost.basisLabel': '时段依据',
        'cost.basis.peak': '在工作日高峰窗口内（9:00–12:00、14:00–18:00，北京时间）',
        'cost.basis.weekend': '周末全天空闲',
        'cost.basis.holiday': '法定节假日全天空闲',
        'cost.basis.offHours': '不在工作日高峰窗口内（北京时间）',
        'cost.modelLabel': '提供方 / 模型',
        'cost.sourceNote': '单价：按 DeepSeek 官方价目表估算 · 人民币 / 百万 tokens · 2026-11 快照',
        'sessionCost.aria': '会话总花费 {amount}',
        'cost.span': '本轮跨计价时段，按结束时段（{period}）的单价计算（近似）',
        'cost.startUnknown': '缺少本轮开始时间，无法确认是否跨时段，按结束时段计价（近似）',
        'cost.mixed': '本轮含多种单价不同的模型，按 {model} 的单价计算（近似）',
        'cost.routeFallback': '本轮缺少可归属的模型记录（例如失败的尝试），按会话模型 {model} 的单价计算（近似）',
        'cost.endLabel': '结束时间（北京时间）',
        'cost.childPartialNote': '有 {count} 个子会话历史未完整加载，只统计已加载部分（实际花费可能更高）',
        'cost.incomplete': '缓存用量未完整上报，金额可能偏低',
        'cost.offPlatform': '含非 deepseek 官方路由（{providers}），其实际账单可能与官方价目表不同（近似）',
        'cost.holidayUncovered': '法定节假日表未覆盖 {year} 年：该年工作日高峰时段会把法定节假日按高峰计价（可能偏高）',
        'cost.selfLabel': '本对话',
        'cost.subagentLabel': '子智能体（{count} 个）',
        'cost.childPending': '读取中…',
        'cost.totalLabel': '合计',
        'cost.childUnpricedNote': '有 {count} 个子智能体会话模型未知或无价目，未计入金额',
        'cost.childSeededNote': '有 {count} 个 fork 子智能体会话继承了父会话历史，其用量无法从会话投影中区分，未计入金额（实际花费会更高）',
        'cost.webSearchNote': '本轮调用了 web_search：其附加模型调用的 token 不计入官方会话用量，实际账单可能略高',
        'bucket.input': '未缓存输入',
        'bucket.cacheRead': '缓存读取',
        'bucket.output': '输出',
      },
      en: {
        'cost.titleShort': 'Turn cost',
        'cost.triggerAria': 'Turn cost {amount}; open details',
        'cost.periodLabel': 'Billing period',
        'cost.periodPeak': 'Peak',
        'cost.periodOffPeak': 'Off-peak',
        'cost.periodApprox': ' (end-period rates, approximate)',
        'cost.basisLabel': 'Period basis',
        'cost.basis.peak': 'inside a weekday peak window (9:00–12:00, 14:00–18:00 Beijing time)',
        'cost.basis.weekend': 'weekend — off-peak all day',
        'cost.basis.holiday': 'public holiday — off-peak all day',
        'cost.basis.offHours': 'outside weekday peak windows (Beijing time)',
        'cost.modelLabel': 'Provider / model',
        'cost.sourceNote': 'Rates: estimated from the DeepSeek official price list · CNY / million tokens · 2026-11 snapshot',
        'sessionCost.aria': 'Session total cost {amount}',
        'cost.span': 'This Turn crossed a billing boundary; priced with the end period ({period}) rates (approximate)',
        'cost.startUnknown': 'This Turn start time is unavailable, so a boundary crossing cannot be ruled out; priced by the end period (approximate)',
        'cost.mixed': 'Mixed models with different rates this Turn; priced with {model} rates (approximate)',
        'cost.routeFallback': 'This Turn has no attributable model record (for example a failed attempt); priced with the session model {model} rates (approximate)',
        'cost.endLabel': 'End time (Beijing)',
        'cost.childPartialNote': '{count} subagent session(s) have partially loaded history; only the loaded Turns are counted (the actual bill may be higher)',
        'cost.incomplete': 'Cache usage incomplete; the amount may be understated',
        'cost.offPlatform': 'Non-official route(s) {providers}: the actual bill may differ from the official price list (approximate)',
        'cost.holidayUncovered': 'Statutory holidays for {year} are not tabulated: weekday peak hours there price public holidays as peak (may overstate)',
        'cost.selfLabel': 'This conversation',
        'cost.subagentLabel': 'Subagents ({count})',
        'cost.childPending': 'loading…',
        'cost.totalLabel': 'Total',
        'cost.childUnpricedNote': '{count} subagent session(s) have an unknown model or no price and are excluded',
        'cost.childSeededNote': '{count} forked subagent session(s) inherit the parent history, so their own usage cannot be separated from the projection and they are excluded (the actual bill is higher)',
        'cost.webSearchNote': 'This Turn called web_search: its auxiliary model call tokens are not part of the official session usage, so the actual bill may be a little higher',
        'bucket.input': 'Uncached input',
        'bucket.cacheRead': 'Cached input',
        'bucket.output': 'Output',
      },
    }

    const CSS = [
      '.dsh-turn-cost {',
      '  order: 1;',
      '  display: inline-flex;',
      '  min-width: 0;',
      '}',
      '.dsh-turn-cost-session {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  height: calc(24px + var(--dsh-content-font-delta, 0px));',
      '  padding: 0 4px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);',
      '  font-variant-numeric: tabular-nums;',
      '  white-space: nowrap;',
      '  user-select: none;',
      '}',
      '.dsh-turn-cost-trigger {',
      '  box-sizing: border-box;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  height: calc(28px + var(--dsh-content-font-delta, 0px));',
      '  padding: 6px 8px;',
      '  border: 0;',
      '  border-radius: var(--dsw-radius-sm);',
      '  background: transparent;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-family: inherit;',
      '  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);',
      '  font-variant-numeric: tabular-nums;',
      '  line-height: calc(24px + var(--dsh-content-font-delta, 0px));',
      '  white-space: nowrap;',
      '  cursor: pointer;',
      '}',
      '.dsh-turn-cost-trigger:focus-visible {',
      '  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-brand-primary);',
      '  outline-offset: 1px;',
      '}',
      '.dsh-turn-cost-trigger[aria-expanded="true"] {',
      '  background: var(--dsw-alias-interactive-bg-hover);',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
      '@media (hover: hover) {',
      '  .dsh-turn-cost-trigger:hover { background: var(--dsw-alias-interactive-bg-hover); }',
      '}',
      '@media (max-width: 480px) {',
      '  .dsh-turn-cost-trigger { padding: 6px; }',
      '}',
      /* Portaled detail panel: host stat-dialog skin, anchored above the pill. */
      '.dsh-turn-cost-panel {',
      '  position: fixed;',
      '  z-index: 1100;',
      '  box-sizing: border-box;',
      '  width: max-content;',
      '  min-width: min(300px, calc(100vw - 24px));',
      '  max-width: min(440px, calc(100vw - 24px));',
      '  padding: 16px;',
      '  border: 0;',
      '  border-radius: var(--dsw-radius-lg);',
      '  background: var(--dsw-specific-menu);',
      '  backdrop-filter: var(--dsw-menu-backdrop-filter);',
      '  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);',
      '  box-shadow: var(--dsw-elevation-prominent);',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-secondary);',
      '  cursor: default;',
      '  max-height: calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px)));',
      '  overflow-x: hidden;',
      '  overflow-y: auto;',
      '  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);',
      '  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);',
      '  position-area: none;',
      '  top: max(12px, var(--dsh-frame-overlay-top, 12px));',
      '  bottom: max(12px, calc(anchor(top) + 8px));',
      '  left: max(12px, anchor(left));',
      '  right: 12px;',
      '  position-try-fallbacks: --dsh-turn-cost-window, --dsh-turn-cost-opposite, --dsh-turn-cost-wide-opposite, --dsh-turn-cost-tall, --dsh-turn-cost-viewport;',
      '  align-self: end;',
      '  justify-self: start;',
      '  height: fit-content;',
      '  min-height: 0;',
      '  margin: 0;',
      '}',
      '.dsh-turn-cost-panel-title {',
      '  display: flex;',
      '  justify-content: space-between;',
      '  gap: 16px;',
      '  margin-bottom: 8px;',
      '  color: var(--dsw-alias-label-primary);',
      '  font-weight: 500;',
      '}',
      '.dsh-turn-cost-panel-rule {',
      '  margin-bottom: 10px;',
      '  border-top: 0.5px solid var(--dsw-alias-border-l2);',
      '}',
      '.dsh-turn-cost-panel-value {',
      '  font-variant-numeric: tabular-nums;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      '.dsh-turn-cost-details {',
      '  display: grid;',
      '  grid-template-columns: minmax(64px, auto) minmax(0, 1fr);',
      '  gap: 6px 16px;',
      '  margin: 0;',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
      '.dsh-turn-cost-details dt,',
      '.dsh-turn-cost-details dd {',
      '  min-width: 0;',
      '  margin: 0;',
      '}',
      '.dsh-turn-cost-details dd {',
      '  color: var(--dsw-alias-label-secondary);',
      '  font-variant-numeric: tabular-nums;',
      '  text-align: right;',
      '}',
      '.dsh-turn-cost-details dd.dsh-turn-cost-wrap {',
      '  overflow-wrap: anywhere;',
      '}',
      '.dsh-turn-cost-details dt.dsh-turn-cost-child-label {',
      '  padding-left: 12px;',
      '}',
      '.dsh-turn-cost-details dd.dsh-turn-cost-child-cost {',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
      '.dsh-turn-cost-details dd.dsh-turn-cost-total {',
      '  color: var(--dsw-alias-label-primary);',
      '  font-weight: 500;',
      '}',
      '.dsh-turn-cost-notes {',
      '  margin-top: 10px;',
      '  padding-top: 8px;',
      '  border-top: 0.5px solid var(--dsw-alias-border-l1);',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
      '.dsh-turn-cost-note + .dsh-turn-cost-note { margin-top: 4px; }',
      '@position-try --dsh-turn-cost-window {',
      '  position-area: none;',
      '  top: max(12px, var(--dsh-frame-overlay-top, 12px));',
      '  bottom: max(12px, calc(anchor(top) + 8px));',
      '  left: 12px;',
      '  right: 12px;',
      '  margin: 0;',
      '  align-self: safe end;',
      '  justify-self: safe end;',
      '}',
      '@position-try --dsh-turn-cost-opposite {',
      '  top: max(12px, calc(anchor(bottom) + 8px));',
      '  bottom: 12px;',
      '  align-self: start;',
      '}',
      '@position-try --dsh-turn-cost-wide-opposite {',
      '  top: max(12px, calc(anchor(bottom) + 8px));',
      '  bottom: 12px;',
      '  left: 12px;',
      '  right: 12px;',
      '  align-self: start;',
      '  justify-self: safe end;',
      '}',
      '@position-try --dsh-turn-cost-tall {',
      '  position-area: none;',
      '  top: max(12px, var(--dsh-frame-overlay-top, 12px));',
      '  bottom: 12px;',
      '  left: max(12px, anchor(left));',
      '  right: 12px;',
      '  margin: 0;',
      '  align-self: safe start;',
      '  justify-self: start;',
      '}',
      '@position-try --dsh-turn-cost-viewport {',
      '  position-area: none;',
      '  inset: max(12px, var(--dsh-frame-overlay-top, 12px)) 12px 12px;',
      '  margin: 0;',
      '  align-self: safe start;',
      '  justify-self: safe end;',
      '}',
    ].join('\n')

    const DAY_MS = 24 * 60 * 60 * 1000
    const pad2 = value => String(value).padStart(2, '0')

    /** Group digits the way the host formats token counts. */
    function integer(value) {
      return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    /** Drop a toFixed()'s trailing zeros without losing the integer part. */
    function trimZeros(text) {
      return text.indexOf('.') === -1 ? text : text.replace(/0+$/, '').replace(/\.$/, '')
    }

    /** Format one CNY amount with enough significant digits for a single Turn. */
    function formatCny(value) {
      if (!Number.isFinite(value) || value <= 0) return '¥0'
      if (value >= 1000) return '¥' + integer(value)
      if (value >= 100) return '¥' + trimZeros(value.toFixed(1))
      if (value >= 0.01) return '¥' + trimZeros(value.toFixed(3))
      if (value >= 0.001) return '¥' + trimZeros(value.toFixed(4))
      if (value >= 0.0001) return '¥' + trimZeros(value.toFixed(5))
      return '¥' + trimZeros(value.toFixed(6))
    }

    /** Format one per-million-token price in CNY. */
    function formatRate(value) {
      return trimZeros(value.toFixed(4))
    }

    /** Whether two price entries bill every bucket identically. */
    function sameRates(left, right) {
      return left.input === right.input
        && left.cacheRead === right.cacheRead
        && left.output === right.output
    }

    /** @returns a Date whose UTC fields read as Beijing wall-clock time. */
    function beijingDate(ms) {
      return new Date(ms + BEIJING_OFFSET_MS)
    }

    /** @returns one instant as its Beijing wall-clock `YYYY-MM-DD HH:mm`. */
    function beijingClock(ms) {
      const date = beijingDate(ms)
      return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1) + '-' + pad2(date.getUTCDate())
        + ' ' + pad2(date.getUTCHours()) + ':' + pad2(date.getUTCMinutes())
    }

    /** @returns one Beijing calendar date as `YYYY-MM-DD` (UTC fields of the shifted Date). */
    function holidayKey(date) {
      return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
    }

    /** @returns whether one Beijing date is a published statutory holiday. */
    function isStatutoryHoliday(date) {
      const year = date.getUTCFullYear()
      if (!Object.prototype.hasOwnProperty.call(CN_HOLIDAYS, year)) return false
      const dates = CN_HOLIDAYS[year]
      return dates !== undefined && dates.has(holidayKey(date))
    }

    /** @returns whether one instant bills at the peak rate. */
    function isPeakInstant(ms) {
      const date = beijingDate(ms)
      const weekday = date.getUTCDay()
      if (weekday === 0 || weekday === 6) return false
      if (isStatutoryHoliday(date)) return false
      const minute = date.getUTCHours() * 60 + date.getUTCMinutes()
      return PEAK_WINDOWS.some(([start, end]) => minute >= start && minute < end)
    }

    /**
     * Every instant inside `(startMs, endMs]` at which the billed period could
     * change, so a Turn that crosses 9/12/14/18-o'clock or midnight is detected.
     */
    function periodBoundaryInstants(startMs, endMs) {
      if (!(endMs > startMs)) return []
      const startDate = beijingDate(startMs)
      const endDate = beijingDate(endMs)
      const firstDay = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate())
      const lastDay = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate())
      const instants = []
      for (let day = firstDay; day <= lastDay && instants.length < 400; day += DAY_MS) {
        for (const hour of PERIOD_BOUNDARY_HOURS) {
          const at = day + hour * 60 * 60 * 1000 - BEIJING_OFFSET_MS
          if (at > startMs && at <= endMs) instants.push(at)
        }
      }
      return instants
    }

    /**
     * The billed period of one Turn. Requests are charged at request time, so
     * when the Turn crosses a period boundary the end period prices the whole
     * Turn and `spans` reports the approximation.
     * @param startMs - `turn/start` time, absent when the window starts mid-Turn.
     * @param endMs - `turn/end` time.
     * @returns the applied period and whether the Turn crossed a boundary.
     */
    function resolveBillingPeriod(startMs, endMs) {
      const endPeak = isPeakInstant(endMs)
      const year = beijingDate(endMs).getUTCFullYear()
      const holidayYearCovered = Object.prototype.hasOwnProperty.call(CN_HOLIDAYS, year)
      if (startMs === undefined || !(endMs > startMs)) {
        return { peak: endPeak, spans: false, startKnown: false, year, holidayYearCovered }
      }
      let spans = isPeakInstant(startMs) !== endPeak
      if (!spans) {
        for (const at of periodBoundaryInstants(startMs, endMs)) {
          if (isPeakInstant(at) !== endPeak) {
            spans = true
            break
          }
        }
      }
      return { peak: endPeak, spans, startKnown: true, year, holidayYearCovered }
    }


    /**
     * Resolve the billed route prices of one Turn.
     *
     * `TurnTokenUsage.routes` is absent whenever any billed attempt lacked
     * provider/model attribution (for example a failed attempt that still
     * reported usage), so an unattributed Turn falls back to the Session's
     * recorded model selection and the panel marks the amount approximate.
     * @param usage - TurnTokenUsage-like provider accounting.
     * @param peak - whether the peak period applies.
     * @param fallbackModel - Session route used when the Turn carries no routes.
     * @returns priced route facts, or null when a route has no known price.
     */
    function resolvePricing(usage, peak, fallbackModel) {
      const routes = Array.isArray(usage.routes) ? usage.routes : []
      const models = []
      for (const route of routes) {
        if (route !== null && typeof route === 'object'
          && typeof route.model === 'string' && !models.includes(route.model)) {
          models.push(route.model)
        }
      }
      let routeFallback = false
      if (models.length === 0) {
        if (!hasKnownPrice(fallbackModel)) return null
        models.push(fallbackModel)
        routeFallback = true
      }
      const priced = []
      for (const model of models) {
        if (!hasKnownPrice(model)) return null
        const table = PRICES_CNY_PER_MILLION[model]
        priced.push({ model, rates: peak ? table.peak : table.offPeak })
      }
      const first = priced[0]
      const offPlatformProviders = []
      for (const route of routes) {
        if (route === null || typeof route !== 'object' || typeof route.provider !== 'string') continue
        if (route.provider.startsWith('deepseek')) continue
        if (!offPlatformProviders.includes(route.provider)) offPlatformProviders.push(route.provider)
      }
      return {
        model: first.model,
        rates: first.rates,
        uniform: priced.every(entry => sameRates(entry.rates, first.rates)),
        offPlatform: offPlatformProviders.length > 0,
        offPlatformProviders,
        models,
        routes,
        routeFallback,
      }
    }

    /**
     * Price one Turn's exact token buckets.
     * @returns the amounts plus whether an optional bucket the rate charges for
     *   was not reported (which makes the amount a lower bound).
     */
    function computeCost(usage, rates) {
      const input = usage.uncachedInputTokens || 0
      const output = usage.outputTokens || 0
      const cacheRead = usage.cacheReadTokens
      const incomplete = cacheRead === undefined && rates.cacheRead > 0
      const cny = (input * rates.input + output * rates.output
        + (cacheRead || 0) * rates.cacheRead) / 1e6
      return {
        input,
        output,
        cacheRead: cacheRead || 0,
        incomplete,
        cny,
      }
    }

    /** @returns the locale key explaining why the period is peak or off-peak. */
    function basisKey(period, endMs) {
      if (period.peak) return 'cost.basis.peak'
      const date = beijingDate(endMs)
      const weekday = date.getUTCDay()
      if (weekday === 0 || weekday === 6) return 'cost.basis.weekend'
      if (isStatutoryHoliday(date)) return 'cost.basis.holiday'
      return 'cost.basis.offHours'
    }

    /** @returns whether one model id has an official rate table in this bundle. */
    function hasKnownPrice(model) {
      return typeof model === 'string'
        && Object.prototype.hasOwnProperty.call(PRICES_CNY_PER_MILLION, model)
    }

    /** @returns the first priced model id among a bucket map's keys, if any. */
    function firstPricedModel(buckets) {
      if (buckets === null || typeof buckets !== 'object') return undefined
      for (const modelId of Object.keys(buckets)) {
        if (hasKnownPrice(modelId)) return modelId
      }
      return undefined
    }

    /** @returns the priced model id named by one modelSelection projection view. */
    function selectionModelId(selection) {
      if (selection === null || typeof selection !== 'object') return undefined
      const route = selection.lastUsed ?? selection.next ?? null
      if (route === null || typeof route !== 'object') return undefined
      return hasKnownPrice(route.model) ? route.model : undefined
    }

    /**
     * @returns the model/hour bucket map of one Host `turnCostUsage` view.
     *   Legacy bare bucket maps (before the `{ buckets, seeded }` view) are
     *   tolerated so a half-loaded Host/client pair never loses the total.
     */
    function usageBucketsOf(value) {
      if (value === null || typeof value !== 'object') return undefined
      const buckets = value.buckets
      if (buckets !== null && buckets !== undefined && typeof buckets === 'object') return buckets
      return value
    }

    /**
     * @returns whether one Host view reports fork-inherited history, or
     *   undefined when the value predates the flag.
     */
    function usageSeededOf(value) {
      if (value === null || value === undefined || typeof value !== 'object') return undefined
      return typeof value.seeded === 'boolean' ? value.seeded : undefined
    }

    /** @returns the fork-cut instant of one seeded Host view, when known. */
    function usageOwnFromOf(value) {
      if (value === null || value === undefined || typeof value !== 'object') return undefined
      return Number.isFinite(value.ownFrom) ? value.ownFrom : undefined
    }

    /** @returns one session projection from an explicit read, then the list summary row. */
    function sessionProjection(sessionsState, sessionId, key) {
      if (sessionsState === null || sessionsState === undefined) return undefined
      const explicit = sessionsState.projectionsBySession === undefined
        ? undefined
        : sessionsState.projectionsBySession[sessionId]
      const explicitValue = explicit === undefined || explicit.values === undefined
        ? undefined
        : explicit.values[key]
      if (explicitValue !== undefined) return explicitValue
      const summary = sessionsState.byId === undefined ? undefined : sessionsState.byId[sessionId]
      return summary === undefined || summary.projectionValues === undefined
        ? undefined
        : summary.projectionValues[key]
    }

    /** @returns the latest model route recorded for one session, when known. */
    function sessionModel(sessionsState, sessionId) {
      const selection = sessionProjection(sessionsState, sessionId, 'modelSelection')
      if (selection === null || typeof selection !== 'object') return undefined
      const route = selection.lastUsed ?? selection.next ?? null
      if (route === null || typeof route !== 'object') return undefined
      if (typeof route.provider !== 'string' || typeof route.model !== 'string') return undefined
      return { provider: route.provider, model: route.model }
    }

    /**
     * Price the Host projection's whole-log model/hour buckets. An hour boundary
     * is also a Beijing hour boundary, so a bucket's start instant decides its
     * peak/off-peak rate exactly.
     * @param buckets - `{ [model]: { [epochHour]: { input, cacheRead, output } } }`.
     * @param defaultModel - route used for buckets recorded before a model was known.
     * @returns the CNY amount plus whether any bucket could not be priced.
     */
    function priceUsageBuckets(buckets, defaultModel) {
      if (buckets === null || buckets === undefined || typeof buckets !== 'object') {
        return { cny: 0, unknown: true, fallback: false, empty: true }
      }
      let cny = 0
      let unknown = false
      let fallback = false
      let empty = true
      for (const [modelId, hours] of Object.entries(buckets)) {
        if (hours === null || typeof hours !== 'object') {
          unknown = true
          continue
        }
        const resolved = modelId === 'unknown' ? defaultModel : modelId
        if (!hasKnownPrice(resolved)) {
          unknown = true
          continue
        }
        if (modelId === 'unknown') fallback = true
        const table = PRICES_CNY_PER_MILLION[resolved]
        for (const [hourKey, bucket] of Object.entries(hours)) {
          const hour = Number(hourKey)
          if (!Number.isFinite(hour) || bucket === null || typeof bucket !== 'object') {
            unknown = true
            continue
          }
          const rates = isPeakInstant(hour * 60 * 60 * 1000) ? table.peak : table.offPeak
          const input = Number(bucket.input)
          const cacheRead = Number(bucket.cacheRead)
          const output = Number(bucket.output)
          if (!Number.isFinite(input) || !Number.isFinite(cacheRead) || !Number.isFinite(output)) {
            unknown = true
            continue
          }
          cny += (input * rates.input + cacheRead * rates.cacheRead + output * rates.output) / 1e6
          empty = false
        }
      }
      return { cny, unknown, fallback, empty }
    }

    /** @returns the approximation notes shown above the panel's permanent scope notes. */
    function approximationNotes(t, pricing, cost, period) {
      const notes = []
      if (!period.startKnown) notes.push(t('cost.startUnknown'))
      if (cost.incomplete) notes.push(t('cost.incomplete'))
      if (pricing.routeFallback) notes.push(t('cost.routeFallback', { model: pricing.model }))
      if (!pricing.uniform) notes.push(t('cost.mixed', { model: pricing.model }))
      if (period.spans) {
        notes.push(t('cost.span', { period: t(period.peak ? 'cost.periodPeak' : 'cost.periodOffPeak') }))
      }
      if (pricing.offPlatform) {
        notes.push(t('cost.offPlatform', { providers: pricing.offPlatformProviders.join(', ') }))
      }
      if (period.peak && !period.holidayYearCovered) {
        notes.push(t('cost.holidayUncovered', { year: period.year }))
      }
      return notes
    }

    /**
     * Cache one Chat snapshot's kind indexes. Every completed-Turn action row
     * needs the same two facts (its Turn tail and its web_search count); a
     * single O(nodes) pass per snapshot replaces a full scan inside every row's
     * selector on every update.
     */
    const EMPTY_CHAT_INDEX = { tails: new Map(), toolCallNames: new Map() }
    // Keyed on the stable node store, not the per-publish ChatSnapshot literal;
    // the store's materialized `values()` array changes exactly when nodes do.
    const chatSnapshotIndexCache = new WeakMap()

    /** Count one tool call tree: a PTC root owns nested calls that must still be found. */
    function countToolCall(byTurn, turn, block) {
      if (block === null || typeof block !== 'object') return
      const name = typeof block.name === 'string' ? block.name : undefined
      if (name !== undefined) {
        let names = byTurn.get(turn)
        if (names === undefined) {
          names = new Map()
          byTurn.set(turn, names)
        }
        names.set(name, (names.get(name) || 0) + 1)
      }
      const subCalls = block.subCalls
      if (Array.isArray(subCalls)) {
        for (const sub of subCalls) countToolCall(byTurn, turn, sub)
      }
    }

    /** @returns the per-node-store tail and tool-call indexes. */
    function chatSnapshotIndex(snapshot) {
      if (snapshot === null || snapshot === undefined || snapshot.nodes === undefined) return EMPTY_CHAT_INDEX
      const store = snapshot.nodes
      const materialized = store.values()
      const values = Array.isArray(materialized) ? materialized : [...materialized]
      const cached = chatSnapshotIndexCache.get(store)
      if (cached !== undefined && cached.values === values) return cached.index
      const tails = new Map()
      const toolCallNames = new Map()
      for (const node of values) {
        if (node === null || typeof node !== 'object') continue
        if (node.kind === 'turn-tail') {
          const data = node.data
          if (data === null || data === undefined) continue
          const closing = data.closing
          const messageId = closing === null || closing === undefined || closing.finalNode === undefined
            ? undefined
            : closing.finalNode.messageId
          if (typeof messageId === 'string') tails.set(messageId, data)
          continue
        }
        if (node.kind === 'tool-call') {
          const location = node.location
          if (location === null || location === undefined) continue
          if (location.kind !== 'turn' && location.kind !== 'step') continue
          // ConversationLocation.turn is a TurnLocation object; its own `turn`
          // field is the durable Turn number the Chat snapshot keys tails by.
          const turnLocation = location.turn
          const turn = turnLocation === null || turnLocation === undefined ? undefined : turnLocation.turn
          if (typeof turn !== 'number') continue
          const data = node.data
          const root = data === null || data === undefined ? undefined : data.root
          if (root !== null && root !== undefined) countToolCall(toolCallNames, turn, root)
        }
      }
      const index = { tails, toolCallNames }
      chatSnapshotIndexCache.set(store, { values, index })
      return index
    }

    /** @returns the completed Turn that closes with one durable assistant message. */
    function tailOfTurn(snapshot, messageId) {
      return chatSnapshotIndex(snapshot).tails.get(messageId)
    }

    /** @returns how many tool calls of one name belong to the Turn closing at this message. */
    function turnToolCallCount(snapshot, messageId, toolName) {
      const snapshots = chatSnapshotIndex(snapshot)
      const tail = snapshots.tails.get(messageId)
      if (tail === undefined) return 0
      const names = snapshots.toolCallNames.get(tail.turn)
      return names === undefined ? 0 : names.get(toolName) || 0
    }

    /** @returns whether two Turn usage disclosures bill the same buckets. */
    function sameTokenUsage(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      if (typeof left !== 'object' || typeof right !== 'object') return false
      if (left.uncachedInputTokens !== right.uncachedInputTokens
        || left.outputTokens !== right.outputTokens
        || left.cacheReadTokens !== right.cacheReadTokens
        || left.cacheWriteTokens !== right.cacheWriteTokens
        || left.totalTokens !== right.totalTokens) return false
      const leftRoutes = left.routes
      const rightRoutes = right.routes
      if (leftRoutes === rightRoutes) return true
      if (!Array.isArray(leftRoutes) || !Array.isArray(rightRoutes) || leftRoutes.length !== rightRoutes.length) return false
      for (let index = 0; index < leftRoutes.length; index += 1) {
        const leftRoute = leftRoutes[index]
        const rightRoute = rightRoutes[index]
        if (leftRoute === null || rightRoute === null || leftRoute === undefined || rightRoute === undefined) return false
        if (leftRoute.provider !== rightRoute.provider || leftRoute.model !== rightRoute.model) return false
      }
      return true
    }

    /** @returns whether two Turn tails carry the same billing facts. */
    function sameTurnTail(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      if (left.turn !== right.turn || left.time !== right.time) return false
      if (!sameTokenUsage(left.tokenUsage, right.tokenUsage)) return false
      const leftClosing = left.closing
      const rightClosing = right.closing
      const leftMessage = leftClosing === null || leftClosing === undefined || leftClosing.finalNode === undefined
        ? undefined
        : leftClosing.finalNode.messageId
      const rightMessage = rightClosing === null || rightClosing === undefined || rightClosing.finalNode === undefined
        ? undefined
        : rightClosing.finalNode.messageId
      return leftMessage === rightMessage
    }

    /**
     * Sorted parent-Turn windows for child attribution, cached per timings Map.
     * @param timings - Chat legacy turnTimings Map, when loaded.
     * @returns the windows plus a per-Turn lookup; stable references matter
     *   because the value is a selector result.
     */
    const EMPTY_TIMINGS = { turns: [], byTurn: new Map() }
    const turnTimingsCache = new WeakMap()

    function turnTimingsIndex(timings) {
      if (timings === null || timings === undefined) return EMPTY_TIMINGS
      let index = turnTimingsCache.get(timings)
      if (index !== undefined) return index
      const turns = []
      const byTurn = new Map()
      timings.forEach((timing, turn) => {
        if (timing === null || timing === undefined || !Number.isFinite(timing.startTime)) return
        const window = { turn, startTime: timing.startTime, endTime: timing.endTime }
        turns.push(window)
        byTurn.set(turn, window)
      })
      turns.sort((left, right) => left.startTime - right.startTime)
      index = { turns, byTurn }
      turnTimingsCache.set(timings, index)
      return index
    }

    /** @returns whether two parent-Turn indexes describe the same windows. */
    function sameTimingIndex(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      if (left.turns.length !== right.turns.length) return false
      for (let index = 0; index < left.turns.length; index += 1) {
        const leftTurn = left.turns[index]
        const rightTurn = right.turns[index]
        if (leftTurn.turn !== rightTurn.turn
          || leftTurn.startTime !== rightTurn.startTime
          || leftTurn.endTime !== rightTurn.endTime) return false
      }
      return true
    }

    /** @returns the locale key explaining why the period is peak or off-peak. */
    function sameTurnFacts(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      if (left.webSearchCalls !== right.webSearchCalls) return false
      if (!sameTurnTail(left.tail, right.tail)) return false
      return sameTimingIndex(left.timings, right.timings)
    }

    /**
     * Walk the parent's subagent catalog depth-first, attaching each local
     * child to its parent entry and reading nested catalogs the tracker holds.
     * @param catalog - `subagentCatalog` projection view of the parent session.
     * @param catalogOf - reads one child session's own catalog, when loaded.
     * @param epoch - tracker catalog epoch; invalidates the cache on load.
     */
    const EMPTY_ENTRIES = []
    const subagentEntriesCache = new WeakMap()

    function subagentEntries(catalog, catalogOf, epoch) {
      if (!Array.isArray(catalog)) return EMPTY_ENTRIES
      const cached = subagentEntriesCache.get(catalog)
      if (cached !== undefined && cached.epoch === epoch && cached.catalogOf === catalogOf) {
        return cached.entries
      }
      const entries = []
      const seen = new Set()
      const visit = (rows, level, parentId) => {
        if (!Array.isArray(rows) || level > 4) return
        for (const row of rows) {
          if (row === null || typeof row !== 'object' || row.mode === 'external') continue
          if (typeof row.id !== 'string' || seen.has(row.id)) continue
          seen.add(row.id)
          entries.push({
            id: row.id,
            name: typeof row.name === 'string' ? row.name : (typeof row.label === 'string' ? row.label : row.id),
            mode: row.mode,
            createdAt: typeof row.createdAt === 'number' ? row.createdAt : undefined,
            level,
            parentId,
          })
          visit(catalogOf === undefined ? undefined : catalogOf(row.id), level + 1, row.id)
        }
      }
      visit(catalog, 0, undefined)
      subagentEntriesCache.set(catalog, { epoch, catalogOf, entries })
      return entries
    }

    /** @returns whether two child Turn lists carry the same billing facts. */
    function sameChildTurns(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      if (left.length !== right.length) return false
      for (let index = 0; index < left.length; index += 1) {
        const leftTurn = left[index]
        const rightTurn = right[index]
        if (leftTurn.turn !== rightTurn.turn
          || leftTurn.startTime !== rightTurn.startTime
          || leftTurn.endTime !== rightTurn.endTime
          || !sameTokenUsage(leftTurn.usage, rightTurn.usage)) return false
      }
      return true
    }

    /** Read one subagent Session's completed Turns from its Chat snapshot. */
    const childTurnsCache = new WeakMap()

    function readChildTurns(snapshot) {
      if (snapshot === null || snapshot === undefined) return EMPTY_ENTRIES
      let cached = childTurnsCache.get(snapshot)
      if (cached !== undefined) return cached
      const turns = []
      if (snapshot.nodes !== undefined) {
        const timings = snapshot.legacy === undefined || snapshot.legacy === null
          ? undefined
          : snapshot.legacy.turnTimings
        for (const node of snapshot.nodes.values()) {
          if (node === null || typeof node !== 'object' || node.kind !== 'turn-tail') continue
          const data = node.data
          if (data === null || data === undefined || data.tokenUsage === undefined) continue
          const timing = timings === undefined ? undefined : timings.get(data.turn)
          turns.push({
            turn: data.turn,
            startTime: timing === undefined ? undefined : timing.startTime,
            endTime: data.time,
            usage: data.tokenUsage,
          })
        }
      }
      childTurnsCache.set(snapshot, turns)
      return turns
    }

    /**
     * Retain the subagent Sessions of the open Session and read each one's own
     * Turn usage from its Conversation Chat snapshot, so a resumed child's later
     * Turns can be attributed to the parent Turn that caused them. Retained
     * references are capped; the oldest is released first.
     * @param ctx - client root context carrying the Session and Conversation services.
     * @returns the ensure/read store consumed by the slot entries.
     */
    function createSubagentTracker(ctx) {
      const records = new Map()
      const listeners = new Set()
      let version = 0
      let catalogEpoch = 0
      let notifyScheduled = false
      const notify = () => {
        if (notifyScheduled) return
        notifyScheduled = true
        queueMicrotask(() => {
          notifyScheduled = false
          version += 1
          for (const listener of [...listeners]) listener()
        })
      }
      const releaseRecord = (record) => {
        for (const dispose of record.disposes) {
          try { dispose() } catch { /* already released */ }
        }
        record.disposes = []
        record.target = undefined
        record.owner = undefined
        if (record.reference !== undefined) {
          try { record.reference.release() } catch { /* already released */ }
          record.reference = undefined
        }
      }
      const readPartial = (record) => {
        const partial = record.owner !== undefined && record.owner.session.getSnapshot().hasMore === true
        if (partial === record.partial) return
        record.partial = partial
        notify()
      }
      const read = (record) => {
        const target = record.target
        if (target === undefined) return
        const snapshot = target.getSnapshot()
        if (snapshot === record.chatSnapshot) return
        record.chatSnapshot = snapshot
        const turns = readChildTurns(snapshot)
        if (sameChildTurns(record.turns, turns)) return
        record.turns = turns
        notify()
      }
      /** Bind one session projection face into a record field; notify on change only. */
      const bindFace = (record, projections, key, assign) => {
        const face = projections.faceOf(key)
        assign(face.getSnapshot())
        record.disposes.push(face.subscribe(() => {
          if (assign(face.getSnapshot()) === false) return
          notify()
        }))
      }
      const ensure = (sessionId) => {
        if (records.has(sessionId)) return
        if (records.size >= 60) {
          const oldest = records.keys().next()
          if (!oldest.done) {
            const stale = records.get(oldest.value)
            records.delete(oldest.value)
            if (stale !== undefined) releaseRecord(stale)
          }
        }
        const record = {
          turns: undefined,
          chatSnapshot: undefined,
          usage: undefined,
          model: undefined,
          catalog: undefined,
          target: undefined,
          disposes: [],
          reference: undefined,
          owner: undefined,
          partial: false,
        }
        records.set(sessionId, record)
        let reference
        try {
          reference = ctx.sessions.retain(sessionId, { source: 'turn-cost' })
        } catch {
          records.delete(sessionId)
          return
        }
        record.reference = reference
        reference.ready.then(() => {
          if (records.get(sessionId) !== record) {
            try { reference.release() } catch { /* already released */ }
            return
          }
          const owner = ctx.sessions.binding(sessionId)
          if (owner === undefined) return
          record.owner = owner
          const session = owner.session
          const projections = session === undefined ? undefined : session.projections
          if (projections !== undefined) {
            bindFace(record, projections, 'turnCostUsage', (view) => {
              if (view === record.usage) return false
              record.usage = view
              return true
            })
            bindFace(record, projections, 'modelSelection', (selection) => {
              const model = selectionModelId(selection)
              if (model === record.model) return false
              record.model = model
              return true
            })
            bindFace(record, projections, 'subagentCatalog', (catalog) => {
              record.catalog = Array.isArray(catalog) ? catalog : undefined
              catalogEpoch += 1
              return true
            })
          }
          record.disposes.push(session.subscribe(() => { readPartial(record) }))
          readPartial(record)
          const conversation = ctx.uiConversation.binding(owner)
          const target = conversation.target('chat')
          record.target = target
          record.disposes.push(target.subscribe(() => { read(record) }))
          read(record)
        }).catch(() => {
          // A failed initial open must not pin a record (and its retained
          // reference) in "loading" forever: drop it so the next ensure retries.
          if (records.get(sessionId) !== record) return
          records.delete(sessionId)
          releaseRecord(record)
          notify()
        })
      }
      const lookup = (sessionId) => records.get(sessionId)
      const store = {
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
        getSnapshot: () => version,
      }
      const dispose = () => {
        for (const record of records.values()) releaseRecord(record)
        records.clear()
      }
      return {
        ensure,
        turnsOf: (sessionId) => { const record = lookup(sessionId); return record === undefined ? undefined : record.turns },
        usageOf: (sessionId) => { const record = lookup(sessionId); return record === undefined ? undefined : record.usage },
        modelOf: (sessionId) => { const record = lookup(sessionId); return record === undefined ? undefined : record.model },
        catalogOf: (sessionId) => { const record = lookup(sessionId); return record === undefined ? undefined : record.catalog },
        partialOf: (sessionId) => { const record = lookup(sessionId); return record === undefined ? false : record.partial },
        catalogEpoch: () => catalogEpoch,
        store,
        dispose,
      }
    }

    /**
     * @returns whether one subagent session is a forked (inherited-history)
     *   child, or undefined while its projection is still unread. The Host
     *   labels this exactly; a descriptor-event-seq guess misreads fresh
     *   children created under an agent preset, so unknown stays unknown.
     */
    function childSeeded(entry, subagents) {
      return usageSeededOf(subagents.usageOf(entry.id))
    }

    /** Empty per-Turn child attribution used before any catalog data arrives. */
    const EMPTY_ATTRIBUTION = { byTurn: new Map() }
    const childAttributionCache = new WeakMap()

    /** @returns the accumulating attribution bucket of one parent Turn. */
    function attributionBucket(byTurn, turn) {
      let bucket = byTurn.get(turn)
      if (bucket === undefined) {
        bucket = { groups: new Map(), total: 0, pending: 0, unpriced: 0, seeded: 0, partial: 0, approximate: false }
        byTurn.set(turn, bucket)
      }
      return bucket
    }

    /** @returns one root's group row inside one Turn bucket. */
    function attributionGroup(bucket, root) {
      let group = bucket.groups.get(root.id)
      if (group === undefined) {
        group = { id: root.id, name: root.name, cost: 0, pending: false }
        bucket.groups.set(root.id, group)
      }
      return group
    }

    /**
     * Attribute every loaded child Turn to the parent Turn that contained its
     * start, once per tracker epoch instead of once per rendered row. All rows
     * of one conversation share the resulting per-Turn map.
     * @param catalog - current parent `subagentCatalog` view.
     * @param catalogOf - tracker reader for nested child catalogs.
     * @param epoch - tracker catalog epoch.
     * @param timingIndex - parent Turn windows.
     * @param fallbackModel - session route used for children without a model.
     * @param trackerVersion - tracker notification version; invalidates.
     * @param subagents - tracker face.
     */
    function childAttribution(catalog, catalogOf, epoch, timingIndex, fallbackModel, trackerVersion, subagents) {
      if (!Array.isArray(catalog) || timingIndex === undefined) return EMPTY_ATTRIBUTION
      const cached = childAttributionCache.get(catalog)
      if (cached !== undefined
        && cached.epoch === epoch
        && cached.timingIndex === timingIndex
        && cached.fallbackModel === fallbackModel
        && cached.version === trackerVersion
        && cached.subagents === subagents) {
        return cached.attribution
      }
      const windows = timingIndex.turns
      const byTurn = new Map()
      const placeTurn = (point) => {
        if (point === undefined) return undefined
        let latest
        for (const candidate of windows) {
          if (candidate.startTime > point) break
          if (candidate.endTime === undefined || candidate.endTime >= point) return candidate.turn
          latest = candidate.turn
        }
        return latest
      }
      const windowsContaining = (createdAt) => {
        const contained = []
        if (createdAt === undefined) return contained
        for (const candidate of windows) {
          const end = candidate.endTime === undefined ? Infinity : candidate.endTime
          if (candidate.startTime <= createdAt && createdAt <= end) contained.push(candidate.turn)
        }
        return contained
      }
      const entries = subagentEntries(catalog, catalogOf, epoch)
      if (entries.length > 0) {
        const childrenOf = new Map()
        const roots = []
        for (const entry of entries) {
          if (entry.parentId === undefined) {
            roots.push(entry)
            continue
          }
          const siblings = childrenOf.get(entry.parentId)
          if (siblings === undefined) childrenOf.set(entry.parentId, [entry])
          else siblings.push(entry)
        }
        const collectSessions = (entry, out) => {
          out.push(entry)
          for (const child of childrenOf.get(entry.id) ?? []) collectSessions(child, out)
        }
        for (const root of roots) {
          const containedTurns = windowsContaining(root.createdAt)
          const subtree = []
          collectSessions(root, subtree)
          for (const entry of subtree) {
            const seeded = childSeeded(entry, subagents)
            if (seeded === true) {
              for (const turn of containedTurns) attributionBucket(byTurn, turn).seeded += 1
              continue
            }
            if (seeded === undefined) {
              for (const turn of containedTurns) {
                const bucket = attributionBucket(byTurn, turn)
                bucket.pending += 1
                attributionGroup(bucket, root).pending = true
              }
              continue
            }
            const turns = subagents.turnsOf(entry.id)
            if (turns === undefined) {
              for (const turn of containedTurns) {
                const bucket = attributionBucket(byTurn, turn)
                bucket.pending += 1
                attributionGroup(bucket, root).pending = true
              }
              continue
            }
            const partial = subagents.partialOf(entry.id)
            const route = subagents.modelOf(entry.id)
            const modelId = route === undefined ? fallbackModel : route
            const priced = hasKnownPrice(modelId)
            const table = priced ? PRICES_CNY_PER_MILLION[modelId] : undefined
            const attributedTurns = new Set()
            for (const childTurn of turns) {
              if (childTurn.usage === undefined || childTurn.usage === null) continue
              const point = childTurn.startTime ?? childTurn.endTime
              const turn = placeTurn(point)
              if (turn === undefined) continue
              attributedTurns.add(turn)
              if (!priced) continue
              const bucket = attributionBucket(byTurn, turn)
              const group = attributionGroup(bucket, root)
              const childPeriod = resolveBillingPeriod(childTurn.startTime, childTurn.endTime)
              const childCost = computeCost(childTurn.usage, childPeriod.peak ? table.peak : table.offPeak)
              group.cost += childCost.cny
              bucket.total += childCost.cny
              if (childCost.incomplete) bucket.approximate = true
            }
            if (!priced) {
              const affected = attributedTurns.size > 0 ? attributedTurns : containedTurns
              for (const turn of affected) attributionBucket(byTurn, turn).unpriced += 1
            }
            if (partial) {
              for (const turn of attributedTurns) attributionBucket(byTurn, turn).partial += 1
            }
            if (partial || route === undefined) {
              for (const turn of attributedTurns) attributionBucket(byTurn, turn).approximate = true
            }
          }
        }
        for (const bucket of byTurn.values()) {
          bucket.groups = [...bucket.groups.values()].filter(group => group.cost > 0 || group.pending)
        }
      }
      const attribution = { byTurn }
      childAttributionCache.set(catalog, {
        epoch, timingIndex, fallbackModel, version: trackerVersion, subagents, attribution,
      })
      return attribution
    }

    /** @returns the inert subagent face used when the slot provides none (tests, partial compositions). */
    function emptySubagentFace() {
      return {
        subscribe: () => () => {},
        getSnapshot: () => undefined,
        trackerSubscribe: () => () => {},
        trackerSnapshot: () => 0,
        refreshSelf: () => {},
        ensureProjection: () => {},
        ensureSession: () => {},
        turnsOf: () => undefined,
        usageOf: () => undefined,
        modelOf: () => undefined,
        catalogOf: () => undefined,
        partialOf: () => false,
        catalogEpoch: () => 0,
      }
    }

    /** Empty selector result for a row whose Turn tail is not loaded yet. */
    const EMPTY_TURN_FACTS = { tail: undefined, webSearchCalls: 0, timings: undefined }

    /**
     * One completed Turn's cost trigger plus its click-open detail panel;
     * renders nothing when the Turn carries no attributable usage, bills
     * nothing, or its model has no price in this bundle.
     * @param props - owner message id, the Chat selector hook, and the locale seat.
     * @returns the trigger and, while open, its portaled panel.
     */
    function TurnCost(props) {
      const { messageId, useChat, useProjection, t } = props
      const fallbackSubagents = React.useMemo(() => emptySubagentFace(), [])
      const subagents = props.subagents ?? fallbackSubagents
      const [open, setOpen] = React.useState(false)
      const rootRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const anchorName = '--dsh-turn-cost-' + String(React.useId()).replace(/:/g, '')
      const panelId = anchorName + '-panel'

      React.useEffect(() => {
        if (!open) return undefined
        const close = () => { setOpen(false) }
        const contains = (target) => {
          if (target === null || target === undefined || typeof Node === 'undefined' || !(target instanceof Node)) {
            return false
          }
          return (rootRef.current !== null && rootRef.current.contains(target))
            || (panelRef.current !== null && panelRef.current.contains(target))
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          close()
          if (triggerRef.current !== null) triggerRef.current.focus()
        }
        const onPointerDown = (event) => { if (!contains(event.target)) close() }
        const onClick = (event) => { if (!contains(event.target)) close() }
        document.addEventListener('keydown', onKeyDown)
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('click', onClick, true)
        if (panelRef.current !== null) panelRef.current.focus()
        return () => {
          document.removeEventListener('keydown', onKeyDown)
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('click', onClick, true)
        }
      }, [open])

      const subagentCatalog = useProjection('subagentCatalog')
      const modelSelection = useProjection('modelSelection')
      const sessionUsage = useProjection('turnCostUsage')
      const trackerVersion = React.useSyncExternalStore(subagents.trackerSubscribe, subagents.trackerSnapshot)
      const hasCatalog = Array.isArray(subagentCatalog) && subagentCatalog.length > 0
      const selectFacts = React.useMemo(() => snapshot => {
        const index = chatSnapshotIndex(snapshot)
        const tail = index.tails.get(messageId)
        if (tail === undefined) return EMPTY_TURN_FACTS
        const names = index.toolCallNames.get(tail.turn)
        const legacy = snapshot === null || snapshot === undefined ? undefined : snapshot.legacy
        return {
          tail,
          webSearchCalls: names === undefined ? 0 : (names.get('web_search') || 0),
          timings: turnTimingsIndex(legacy === undefined || legacy === null ? undefined : legacy.turnTimings),
        }
      }, [messageId])
      const facts = useChat(selectFacts, sameTurnFacts)
      const tail = facts === undefined ? undefined : facts.tail
      const webSearchCalls = facts === undefined ? 0 : facts.webSearchCalls
      const timingIndex = facts === undefined ? undefined : facts.timings
      const usage = tail === undefined ? undefined : tail.tokenUsage
      const fallbackModel = selectionModelId(modelSelection)
      const period = React.useMemo(() => {
        if (tail === undefined) return undefined
        const timing = timingIndex === undefined ? undefined : timingIndex.byTurn.get(tail.turn)
        return resolveBillingPeriod(timing === undefined ? undefined : timing.startTime, tail.time)
      }, [tail, timingIndex])
      const pricing = React.useMemo(
        () => (usage === undefined || usage === null || period === undefined
          ? null
          : resolvePricing(usage, period.peak, fallbackModel)),
        [usage, period, fallbackModel],
      )
      const attribution = React.useMemo(
        () => (tail === undefined || timingIndex === undefined || !hasCatalog
          ? EMPTY_ATTRIBUTION
          : childAttribution(subagentCatalog, subagents.catalogOf, subagents.catalogEpoch(), timingIndex, fallbackModel, trackerVersion, subagents)),
        [subagentCatalog, timingIndex, hasCatalog, fallbackModel, trackerVersion, subagents],
      )
      const childBreakdown = tail === undefined ? null : attribution.byTurn.get(tail.turn) ?? null

      // Retain every child Session in this Session's subagent tree and load its
      // own Turns; the tracker publishes again once each Chat snapshot is built.
      React.useEffect(() => {
        if (!hasCatalog) return
        for (const entry of subagentEntries(subagentCatalog, subagents.catalogOf, subagents.catalogEpoch())) {
          subagents.ensureProjection(entry.id)
          subagents.ensureSession(entry.id)
        }
      }, [subagentCatalog, subagents, hasCatalog, trackerVersion])

      // A fork-seeded Session's inherited Turns were billed in the parent
      // Session (the Host projection folds only the own suffix); showing a
      // pill for them would double count against the parent transcript.
      if (usageSeededOf(sessionUsage) === true) {
        const ownFrom = usageOwnFromOf(sessionUsage)
        if (ownFrom !== undefined && tail !== undefined && tail.time <= ownFrom) return null
      }
      if (usage === undefined || usage === null || period === undefined || pricing === null) return null
      const cost = computeCost(usage, pricing.rates)
      if (!(cost.cny > 0)) return null
      const childCost = childBreakdown === null ? 0 : childBreakdown.total
      const childPending = childBreakdown !== null && childBreakdown.pending > 0
      const totalCny = cost.cny + childCost
      const totalAmount = formatCny(totalCny)
      const approximate = !pricing.uniform || cost.incomplete || period.spans
        || !period.startKnown || pricing.offPlatform || pricing.routeFallback
        || childPending
        || (childBreakdown !== null && childBreakdown.approximate)
        || webSearchCalls > 0
      const shown = totalAmount
      const notes = approximationNotes(t, pricing, cost, period)
      if (childBreakdown !== null) {
        if (childBreakdown.unpriced > 0) notes.push(t('cost.childUnpricedNote', { count: childBreakdown.unpriced }))
        if (childBreakdown.partial > 0) notes.push(t('cost.childPartialNote', { count: childBreakdown.partial }))
        if (childBreakdown.seeded > 0) notes.push(t('cost.childSeededNote', { count: childBreakdown.seeded }))
      }
      if (webSearchCalls > 0) notes.push(t('cost.webSearchNote'))
      const routes = pricing.routes.length > 0
        ? pricing.routes.map(route => route.provider + '/' + route.model).join(', ')
        : pricing.model
      const bucketRows = [
        ['bucket.input', cost.input, pricing.rates.input],
        ['bucket.cacheRead', cost.cacheRead, pricing.rates.cacheRead],
        ['bucket.output', cost.output, pricing.rates.output],
      ].filter(([, tokens, rate]) => tokens > 0 && rate > 0)
      const hasChildren = childBreakdown !== null && childBreakdown.groups.length > 0

      const panel = open
        ? ReactDOM.createPortal(h('div', {
          ref: panelRef,
          id: panelId,
          tabIndex: -1,
          className: 'dsh-turn-cost-panel',
          role: 'dialog',
          'aria-label': t('cost.titleShort'),
          style: { positionAnchor: anchorName },
        },
        h('div', { className: 'dsh-turn-cost-panel-title' },
          h('span', null, t('cost.titleShort')),
          h('span', { className: 'dsh-turn-cost-panel-value' }, shown)),
        h('div', { className: 'dsh-turn-cost-panel-rule', 'aria-hidden': true }),
        h('dl', { className: 'dsh-turn-cost-details' },
          h('dt', null, t('cost.periodLabel')),
          h('dd', null, t(period.peak ? 'cost.periodPeak' : 'cost.periodOffPeak')
            + (period.spans ? t('cost.periodApprox') : '')),
          h('dt', null, t('cost.endLabel')),
          h('dd', null, beijingClock(tail.time)),
          h('dt', null, t('cost.basisLabel')),
          h('dd', null, t(basisKey(period, tail.time))),
          h('dt', null, t('cost.totalLabel')),
          h('dd', { className: 'dsh-turn-cost-total' }, totalAmount),
          h('dt', null, t('cost.selfLabel')),
          h('dd', null, formatCny(cost.cny)),
          bucketRows.map(([key, tokens, rate]) => [
            h('dt', { key: 'label-' + key }, t(key)),
            h('dd', { key: 'value-' + key },
              integer(tokens) + ' tok × ¥' + formatRate(rate) + '/M = ' + formatCny(tokens * rate / 1e6)),
          ]),
          hasChildren ? [
            h('dt', { key: 'subagent-label' }, t('cost.subagentLabel', { count: childBreakdown.groups.length })),
            h('dd', { key: 'subagent-cost' }, childPending ? t('cost.childPending') : formatCny(childCost)),
            childBreakdown.groups.map(group => [
              h('dt', { key: 'child-' + group.id, className: 'dsh-turn-cost-child-label' }, group.name),
              h('dd', {
                key: 'child-cost-' + group.id,
                className: 'dsh-turn-cost-child-cost',
              }, group.pending ? t('cost.childPending') : formatCny(group.cost)),
            ]),
          ] : null,
          h('dt', null, t('cost.modelLabel')),
          h('dd', { className: 'dsh-turn-cost-wrap' }, routes),
          ),
        h('div', { className: 'dsh-turn-cost-notes' },
          notes.map((note, index) => h('div', { key: 'note-' + index, className: 'dsh-turn-cost-note' }, note)),
          h('div', { className: 'dsh-turn-cost-note' }, t('cost.sourceNote')))),
        document.body)
        : null

      return h('span', { ref: rootRef, className: 'dsh-turn-cost', style: { anchorName } },
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'dsh-turn-cost-trigger',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-controls': open ? panelId : undefined,
          'aria-label': t('cost.triggerAria', { amount: shown }),
          onClick: () => { setOpen(value => !value) },
          'data-dsh-turn-cost': String(Math.round(usage.totalTokens || 0)),
          'data-dsh-turn-cost-approximate': approximate ? '' : undefined,
          'data-dsh-turn-cost-period': period.peak ? 'peak' : 'off-peak',
          'data-dsh-turn-cost-subagents': hasChildren ? String(childBreakdown.groups.length) : undefined,
        }, shown),
        panel)
    }

    /** @returns the loaded-Turn total used when the Host projection is absent. */
    function loadedTurnCosts(snapshot, fallbackModel) {
      if (snapshot === null || snapshot === undefined || snapshot.nodes === undefined) return undefined
      const timings = snapshot.legacy === undefined || snapshot.legacy === null ? undefined : snapshot.legacy.turnTimings
      let cny = 0
      let approximate = false
      let seen = false
      for (const node of snapshot.nodes.values()) {
        if (node === null || typeof node !== 'object' || node.kind !== 'turn-tail') continue
        const data = node.data
        if (data === null || data === undefined || data.tokenUsage === undefined) continue
        const timing = timings === undefined ? undefined : timings.get(data.turn)
        const period = resolveBillingPeriod(timing === undefined ? undefined : timing.startTime, data.time)
        const pricing = resolvePricing(data.tokenUsage, period.peak, fallbackModel)
        if (pricing === null) {
          approximate = true
          continue
        }
        const cost = computeCost(data.tokenUsage, pricing.rates)
        cny += cost.cny
        seen = true
        if (cost.incomplete || period.spans || !period.startKnown
          || pricing.offPlatform || !pricing.uniform || pricing.routeFallback) approximate = true
      }
      return seen ? { cny, approximate } : undefined
    }

    /** @returns whether two fallback totals carry the same amount and flags. */
    function sameLoadedCosts(left, right) {
      if (left === right) return true
      if (left === null || right === null || left === undefined || right === undefined) return false
      return left.cny === right.cny && left.approximate === right.approximate
    }

    /**
     * Whole-Session cost beside the Session title: every loaded Turn of this
     * conversation plus every subagent Session, each priced with its own
     * billing period. The Host projection supplies the whole durable log, so
     * the amount does not grow while older history pages in.
     * @param props - standard Session selectors plus this plugin's subagent face.
     * @returns the compact amount label, or null before any Turn has usage.
     */
    function SessionCost(props) {
      const { sessionId, useChat, useProjection, useSession, t } = props
      const fallbackSubagents = React.useMemo(() => emptySubagentFace(), [])
      const subagents = props.subagents ?? fallbackSubagents
      const projectedUsage = useProjection('turnCostUsage')
      const projectedCatalog = useProjection('subagentCatalog')
      const modelSelection = useProjection('modelSelection')
      const sessionsState = React.useSyncExternalStore(subagents.subscribe, subagents.getSnapshot)
      const trackerVersion = React.useSyncExternalStore(subagents.trackerSubscribe, subagents.trackerSnapshot)
      const ownUsage = projectedUsage
      const partialHistory = useSession(snapshot => snapshot.hasMore === true)
      const ownBuckets = usageBucketsOf(ownUsage)
      const fallbackModel = selectionModelId(modelSelection)
      const defaultModel = fallbackModel ?? firstPricedModel(ownBuckets)
      const selectFallback = React.useMemo(
        () => (snapshot => (ownBuckets !== undefined ? undefined : loadedTurnCosts(snapshot, fallbackModel))),
        [ownBuckets, fallbackModel],
      )
      const fallbackTurns = useChat(selectFallback, sameLoadedCosts)
      const subagentCatalog = projectedCatalog
        ?? (sessionsState === undefined || typeof sessionId !== 'string'
          ? undefined
          : sessionProjection(sessionsState, sessionId, 'subagentCatalog'))

      React.useEffect(() => {
        if (projectedUsage === null || projectedUsage === undefined) subagents.refreshSelf()
      }, [projectedUsage, subagents])

      const childEntries = React.useMemo(() => {
        if (Array.isArray(subagentCatalog)) {
          const fromCatalog = subagentEntries(subagentCatalog, subagents.catalogOf, subagents.catalogEpoch())
          if (fromCatalog.length > 0) return fromCatalog
        }
        if (sessionsState === undefined || sessionsState.byId === undefined || typeof sessionId !== 'string') return []
        const entries = []
        const byId = sessionsState.byId
        const visit = (parentId, level) => {
          if (level > 4) return
          for (const summary of Object.values(byId)) {
            if (summary === null || typeof summary !== 'object') continue
            const id = summary.id ?? summary.sessionId
            if (typeof id !== 'string' || summary.parentId !== parentId) continue
            entries.push({
              id,
              name: summary.title ?? summary.displayTitle ?? id,
              mode: 'continuable',
              createdAt: summary.updatedAt,
              level,
              parentId: level === 0 ? undefined : parentId,
            })
            visit(id, level + 1)
          }
        }
        visit(sessionId, 0)
        return entries
      }, [subagentCatalog, sessionsState, sessionId, trackerVersion, subagents])

      React.useEffect(() => {
        for (const entry of childEntries) {
          subagents.ensureProjection(entry.id)
          subagents.ensureSession(entry.id)
        }
      }, [childEntries, subagents])

      const summary = React.useMemo(() => {
        let approximate = false
        let own = 0
        const ownProjected = ownBuckets !== undefined
        if (ownProjected) {
          const priced = priceUsageBuckets(ownBuckets, defaultModel)
          own += priced.cny
          if (priced.unknown || priced.empty || priced.fallback) approximate = true
        } else if (fallbackTurns !== undefined) {
          own += fallbackTurns.cny
          if (fallbackTurns.approximate) approximate = true
        } else {
          return null
        }
        let subagent = 0
        for (const entry of childEntries) {
          const explicit = subagents.usageOf(entry.id)
            ?? (sessionsState === undefined ? undefined : sessionProjection(sessionsState, entry.id, 'turnCostUsage'))
          const buckets = usageBucketsOf(explicit)
          // A seeded child's Host buckets now cover only its own suffix, so it
          // can contribute to the Session total; an unread view cannot be told
          // apart from an inherited-prefix fold and stays out.
          const seeded = childSeeded(entry, subagents)
          if (seeded === undefined) {
            approximate = true
            continue
          }
          const route = subagents.modelOf(entry.id)
            ?? (sessionsState === undefined ? undefined : sessionModel(sessionsState, entry.id))
          const modelId = route === undefined ? defaultModel : route.model
          if (buckets !== undefined) {
            const priced = priceUsageBuckets(buckets, modelId)
            subagent += priced.cny
            if (priced.unknown || priced.fallback) approximate = true
            continue
          }
          const turns = subagents.turnsOf(entry.id)
          if (turns === undefined) {
            approximate = true
            continue
          }
          if (route === undefined) approximate = true
          if (!hasKnownPrice(modelId)) {
            approximate = true
            continue
          }
          const table = PRICES_CNY_PER_MILLION[modelId]
          for (const childTurn of turns) {
            if (childTurn.usage === undefined || childTurn.usage === null) continue
            const childPeriod = resolveBillingPeriod(childTurn.startTime, childTurn.endTime)
            subagent += computeCost(childTurn.usage, childPeriod.peak ? table.peak : table.offPeak).cny
          }
        }
        const total = own + subagent
        if (!(total > 0)) return null
        return { total, approximate, ownProjected, seededOwn: usageSeededOf(ownUsage) === true }
      }, [ownBuckets, defaultModel, fallbackTurns, childEntries, sessionsState, trackerVersion, subagents])

      if (summary === null) return null
      const amount = formatCny(summary.total)
      const lowerBound = summary.ownProjected === false && partialHistory
      const marker = lowerBound ? '≥' : ''
      const shown = marker + amount
      return h('span', {
        className: 'dsh-turn-cost-session',
        'aria-label': t('sessionCost.aria', { amount: shown }),
        'data-dsh-session-cost': String(Math.round(summary.total * 10000)),
        'data-dsh-session-cost-approximate': summary.approximate ? '' : undefined,
        'data-dsh-session-cost-partial': lowerBound ? '' : undefined,
        'data-dsh-session-cost-seeded': summary.seededOwn ? '' : undefined,
      }, shown)
    }


    /**
     * Browser-half body: dictionaries, the trigger/panel stylesheet, and the
     * action-row entry. Every resource is disposed with the plugin fiber.
     * @param ctx - client root context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICTS), 'dsh-turn-cost: dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-dsh-turn-cost', '')
        style.textContent = CSS
        document.head.append(style)
        return () => { style.remove() }
      }, 'dsh-turn-cost: styles')
      const tracker = createSubagentTracker(ctx)
      ctx.effect(() => () => { tracker.dispose() }, 'dsh-turn-cost: subagent sessions')
      const refreshed = new Set()
      const refresh = (id) => {
        if (refreshed.has(id)) return
        // Mirror the official subagent catalog: never re-read a Session whose
        // format migration is required or whose projection read already failed.
        const state = ctx.sessions.list.getSnapshot()
        const summary = state.byId === undefined ? undefined : state.byId[id]
        if (summary !== undefined && summary.formatStatus === 'migration-required') return
        const projection = state.projectionsBySession === undefined ? undefined : state.projectionsBySession[id]
        if (projection !== undefined
          && (projection.state === 'migration-required' || projection.state === 'error')) return
        refreshed.add(id)
        ctx.sessions.refreshProjections(id).catch(() => { refreshed.delete(id) })
      }
      const subagentsFace = (sessionId) => {
        const list = ctx.sessions.list
        return {
          subagents: {
            refreshSelf: () => { if (typeof sessionId === 'string') refresh(sessionId) },
            subscribe: listener => list.subscribe(listener),
            getSnapshot: () => list.getSnapshot(),
            trackerSubscribe: tracker.store.subscribe,
            trackerSnapshot: tracker.store.getSnapshot,
            ensureProjection: (targetId) => { refresh(targetId) },
            ensureSession: (targetId) => { tracker.ensure(targetId) },
            turnsOf: tracker.turnsOf,
            usageOf: tracker.usageOf,
            modelOf: tracker.modelOf,
            catalogOf: tracker.catalogOf,
            partialOf: tracker.partialOf,
            catalogEpoch: tracker.catalogEpoch,
          },
        }
      }
      ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
        name: 'conversation.chat.assistant-actions',
        id: 'turn-cost',
        order: 20,
        locale: NS,
        inject: subagentsFace,
      }, TurnCost))
      ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions',
        id: 'turn-cost-session',
        order: 5,
        locale: NS,
        inject: subagentsFace,
      }, SessionCost))
    }

    /**
     * Pure internals exposed for the node test suite only; the Host/Client
     * runtime never reads this property. Keeping one seam avoids a second copy
     * of the pricing calendar in tests.
     */
    const internals = {
      BEIJING_OFFSET_MS,
      PEAK_WINDOWS,
      CN_HOLIDAYS,
      PRICES_CNY_PER_MILLION,
      formatCny,
      formatRate,
      integer,
      beijingDate,
      isPeakInstant,
      isStatutoryHoliday,
      periodBoundaryInstants,
      resolveBillingPeriod,
      resolvePricing,
      computeCost,
      priceUsageBuckets,
      selectionModelId,
      usageBucketsOf,
      usageSeededOf,
      sameTokenUsage,
      turnTimingsIndex,
      subagentEntries,
      readChildTurns,
      loadedTurnCosts,
      chatSnapshotIndex,
      tailOfTurn,
      turnToolCallCount,
      childAttribution,
      usageOwnFromOf,
      TurnCost,
      SessionCost,
    }

    return { inject: ['slots', 'locale', 'sessions', 'uiConversation'], apply, __internals: internals }
  },
})
