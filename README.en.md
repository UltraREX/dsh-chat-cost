# Turn cost (dsh-chat-cost)

[![DSH Market](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-en.svg)](https://dsh.market/)

Shows the model cost of each completed reply in CNY inside DeepSeek Harness, plus the cumulative session cost beside the session title.

[简体中文](README.md)

## Features

- **Turn cost**: shown at the right end of each completed reply's action row (after the token-usage pill). It covers this conversation's model fees for the Turn plus every subagent session the Turn created or resumed (nested subagents included).
- **Details panel**: click the amount to open it. It lists the billing period, end time (Beijing), period basis, total, this conversation's token buckets, subagent count and amounts, and the model/price source. Esc or an outside click closes it and returns focus to the amount.
- **Session total**: shown beside the session title and computed over the whole session log, independent of how much history is loaded.
- **Local only**: all computation happens in the browser; nothing is sent anywhere and no extra model request is made.

## Installation

Search for `dsh-chat-cost` (**Turn cost**) in the DSH plugin market and install it, or install it straight from GitHub:

```sh
dsh plugin --profile web add github:UltraREX/dsh-chat-cost
```

Then enable it in **Settings → Plugins** (if needed) and restart DSH.

## Pricing

DeepSeek publishes no per-conversation cost API; this plugin computes the amount from provider-reported token usage at the official price list. Amounts are estimates and may differ slightly from the official bill.

### Token buckets

Each request is priced from the provider-reported, disjoint token buckets:

| Bucket | Meaning |
| --- | --- |
| Uncached input | Prompt tokens that missed the cache |
| Cache read | Prompt tokens served from the cache |
| Output | Generated tokens (reasoning tokens included, not billed twice) |

DeepSeek charges no cache-write fee, so it is not billed.

### Price list

CNY per million tokens; off-peak is half of peak.

| Model | Period | Uncached input | Cache read | Output |
| --- | --- | --- | --- | --- |
| `deepseek-flash` | Peak | ¥2 / M | ¥0.04 / M | ¥8 / M |
| | Off-peak | ¥1 / M | ¥0.02 / M | ¥4 / M |
| `deepseek-v4-pro` | Peak | ¥9 / M | ¥0.3 / M | ¥27 / M |
| | Off-peak | ¥4.5 / M | ¥0.15 / M | ¥13.5 / M |

Retired model names `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are billed at Flash rates. Prices are a built-in snapshot sourced from the [DeepSeek pricing page](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/).

### Peak and off-peak periods

- **Peak**: weekdays 9:00–12:00 and 14:00–18:00 Beijing time, excluding Chinese statutory holidays.
- **Off-peak**: all other times, including weekends and holidays.
- The 2026 and 2027 statutory-holiday calendars are built in (sources: State Council notices on [2026](https://www.gov.cn/zhengce/content/202511/content_7047090.htm) and [2027](https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml) holiday arrangements). For years not covered, weekday peak hours bill holidays as peak and the panel says so.

### Per-Turn billing period

Each reply (Turn) is priced by its **end time** in Beijing time:

1. Saturday/Sunday → off-peak all day;
2. a built-in statutory holiday → off-peak all day;
3. weekday 9:00–12:00 or 14:00–18:00 → peak;
4. otherwise → off-peak.

A Turn that crosses a period boundary, or whose start time is unavailable, is priced by its end period and the panel marks it approximate.

### Subagent cost

- Subagents (`subagent`, team members, etc.) bill their model calls to their own child sessions; the plugin includes them in the parent Turn.
- Each child Turn is attributed to the parent Turn whose window contains its start: a resumed child counts in the Turn that resumed it, including children created in an earlier Turn.
- Each child Turn uses its own model rates and its own start/end times for the peak/off-peak decision.
- Nested subagents (up to four delegation levels) are merged into their direct child row.
- A row shows "loading…" until the child session is read, then updates automatically. At most 60 child sessions are loaded at once.
- Subagents created by `subagent_fork` inherit parent history and their own usage cannot be separated, so they are excluded and called out in the panel.
- Partially loaded child history is counted only for the loaded part, with a panel note.

### Session total

- Sums every request in the session log plus the subagents it created, each priced with its own period, so switching away and back does not require scrolling to load history.
- Forked sessions count only their own suffix; inherited Turns stay with the parent session and their Turn pills are hidden.
- Blank sessions (no billed request yet) show no amount.
- When the session total is unavailable, it falls back to the loaded Turns and shows `≥` (a lower bound) if history is incomplete.

## Not included and accuracy notes

Only **model token cost** is billed by this plugin. The following are not included:

- Per-call Search/Fetch API fees, file parsing/OCR, TTS, ASR.
- The auxiliary model call made by `web_search` is not part of session usage; the panel notes that the actual bill may be slightly higher when a Turn called it.

Cases that may affect accuracy are listed at the bottom of the panel:

- The Turn crossed a billing period (priced by end period).
- Cache buckets were not fully reported (the amount is a lower bound).
- The Turn mixed models with different rates (priced with the first model's rates).
- A billed attempt has no attributable model (priced with the session model, marked approximate).
- The Turn start time is unavailable.
- A non-official provider route is in use (the official price list may not apply).
- Subagent usage is still loading, or child history is partially loaded.
- A fork-type subagent is present (inherited usage cannot be separated).

## Custom price list and holidays

The tables live at the top of `client.js`:

```js
const FLASH_RATES = {
  peak: { input: 2, cacheRead: 0.04, output: 8 },
  offPeak: { input: 1, cacheRead: 0.02, output: 4 },
}
const PRO_RATES = { /* deepseek-v4-pro */ }
const CN_HOLIDAYS = {
  2026: new Set([...]), // Beijing dates, YYYY-MM-DD
}
```

After editing, disable and re-enable the plugin in **Settings → Plugins** (or restart DSH) to load the new tables.

## Behavior and limits

- Only completed Turns with settled usage show an amount; streaming Turns do not.
- The amount still shows when the usage pill is hidden by the **concise** performance-usage setting.
- A Turn whose model has no price shows no amount; a Turn that only lacks model attribution is priced with the session model and marked approximate.
- The amount is a button: click or press Enter/Space to open details; Esc or an outside click closes it, and focus returns to the amount.
- All computation is local: no data is sent and no extra model request is made.
- Disabling the plugin removes the amounts and notes without affecting the conversation or the usage pill.

## Compatibility

- DeepSeek Harness 0.2.2-rc.5 or newer within 0.2.x (web and desktop).
- UI copy is available in Simplified Chinese and English; other locales fall back to English.

## Development

Local development or offline install:

```sh
dsh plugin --profile web add /path/to/dsh-chat-cost
```

- `client.js` — browser-side plugin: price list, period rules, calculations, UI and copy.
- `index.js` — host-side plugin: whole-session usage statistics.
- `cordis.patch.yml` — loader patch.
- `locale/*.json` — plugin-manager name and description.
- `icon.svg` — plugin icon.
- `test/*.test.mjs` — unit tests.

```sh
npm test
```

## License

MIT