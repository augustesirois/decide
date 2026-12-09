import type { Pt } from '../components/Chart'

export type Range = '1D' | '1W' | '1M'
const DAYS: Record<Range, number> = { '1D': 1, '1W': 7, '1M': 30 }
// Coinbase candle sizes that keep each range under its 300-candle limit.
const GRAIN: Record<Range, number> = { '1D': 300, '1W': 3600, '1M': 21600 }

const memo = new Map<Range, { at: number; pts: Pt[] }>()

/** SOL/USD over a range, for the chart only: markets settle from Raydium's snapshots on chain, never from this. CoinGecko first,
 * Coinbase if CoinGecko is rate-limited or down. Cached for a minute. */
export async function fetchSolPrices(range: Range): Promise<Pt[]> {
  const hit = memo.get(range)
  if (hit && Date.now() - hit.at < 60_000) return hit.pts
  let pts: Pt[]
  try {
    const r = await fetch(`https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=${DAYS[range]}`)
    if (!r.ok) throw new Error('coingecko ' + r.status)
    const j = (await r.json()) as { prices: [number, number][] }
    pts = j.prices.map(([ms, v]) => ({ t: Math.floor(ms / 1000), v }))
  } catch {
    const end = Math.floor(Date.now() / 1000)
    const start = end - DAYS[range] * 86400
    const r = await fetch(
      `https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=${GRAIN[range]}&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`,
    )
    if (!r.ok) throw new Error('No price data right now')
    const rows = (await r.json()) as [number, number, number, number, number, number][]
    pts = rows.map(([t, , , , close]) => ({ t, v: close })).sort((a, b) => a.t - b.t)
  }
  if (pts.length < 2) throw new Error('No price data right now')
  memo.set(range, { at: Date.now(), pts })
  return pts
}
