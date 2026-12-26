// What tokens cost at OpenAI, to put a figure on work that a ChatGPT plan pays for. Codex reports tokens only.
export const SOURCE = 'https://developers.openai.com/api/docs/pricing', DATE = '2026-12-26'
/** Dollars per million tokens at the standard tier: input, cached input, output. `long`: a request over 272,000 tokens costs more. `write`: writing to the cache costs more. */
type Price = { in: number; cached: number; out: number; long?: true; write?: true }
const p = (i: number, cached: number, out: number, more: Partial<Price> = {}): Price => ({ in: i, cached, out, ...more }), six = { long: true, write: true } as const, five = { long: true } as const
export const PRICES: Record<string, Price> = {
  'gpt-6.3-astra': p(8, 0.4, 40, six), 'gpt-6.2-astra': p(8, 0.4, 40, six), 'gpt-6-astra': p(10, 1, 50, six),
  'gpt-6.2-sol': p(2, 0.1, 10, six), 'gpt-6.1-sol': p(2, 0.1, 10, six), 'gpt-6-sol': p(2, 0.2, 10, six), 'gpt-6.1-terra': p(1, 0.05, 5, six), 'gpt-6-luna': p(0.1, 0.01, 0.5, six),
  'gpt-5.6-sol': p(5, 0.5, 30, six), 'gpt-5.6-terra': p(2, 0.2, 12, six), 'gpt-5.6-luna': p(0.2, 0.02, 1.2, six),
  // The page names no price for cached input of the pro models, so it counts in full.
  'gpt-5.5': p(5, 0.5, 30, five), 'gpt-5.5-pro': p(30, 30, 180, five), 'gpt-5.4': p(2.5, 0.25, 15, five), 'gpt-5.4-pro': p(30, 30, 180, five),
  'gpt-5.4-mini': p(0.75, 0.075, 4.5), 'gpt-5.4-nano': p(0.2, 0.02, 1.25), 'gpt-5.3-codex': p(1.75, 0.175, 14), 'gpt-5.2': p(1.75, 0.175, 14), 'gpt-5.2-pro': p(21, 21, 168), 'gpt-5.1': p(1.25, 0.125, 10),
}
const dearest = Object.values(PRICES).reduce((a, b) => b.out > a.out ? b : a), LONG = 272_000
export type Tokens = { inputTokens: number; cachedInputTokens: number; cacheWriteInputTokens?: number; outputTokens: number }
/** Whether the page has a price for it. Without one the dearest stands in, so that a limit in dollars still holds. */
export const isPriced = (model: string) => model in PRICES
/** The dollars of one request. Input includes what was cached; output includes the reasoning. */
export function dollars(model: string, t: Tokens) {
  const x = PRICES[model] ?? dearest, long = x.long && t.inputTokens > LONG, write = t.cacheWriteInputTokens ?? 0, fresh = Math.max(0, t.inputTokens - t.cachedInputTokens - write)
  return ((fresh * x.in + write * x.in * (x.write ? 1.25 : 1) + t.cachedInputTokens * x.cached) * (long ? 2 : 1) + t.outputTokens * x.out * (long ? 1.5 : 1)) / 1e6
}
