import { PublicKey } from '@solana/web3.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  RAYDIUM_OBS,
  thresholdTick,
  tickToUsd,
  usdToTick,
  TREASURY,
  fetchAccounts,
  fetchMarket,
  fetchMarkets,
  fetchPositions,
  resolveSubject,
  type Market,
  type Position,
  type Reading,
  type Subject,
} from './chain'
import { tokenInfo, type TokenInfo } from './tokens'
import { units } from './format'

export interface MarketView {
  m: Market
  subject: Subject
  token: TokenInfo | null
}

export type Phase = 'live' | 'settle' | 'waiting' | 'settled'

/** Where a market is: taking bets, ready for anyone to settle, closed and waiting for its deadline, or done. */
export function phaseOf(m: Market, reading: Reading, now: number): Phase {
  if (m.status !== 'open') return 'settled'
  if (reading !== 'wait') return 'settle'
  if (now < m.closes) return 'live'
  return 'waiting'
}

export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

/** Runs `fn` now and every `ms`, keeping the last good value. `reload` runs it again at once. */
export function usePoll<T>(fn: () => Promise<T>, deps: unknown[], ms: number) {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const seq = useRef(0)
  const run = useCallback(async () => {
    const mine = ++seq.current
    try {
      const v = await fnRef.current()
      if (mine === seq.current) {
        setData(v)
        setError(null)
      }
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => {
    setData(undefined)
    run()
    const id = setInterval(run, ms)
    const onFocus = () => run()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', onFocus)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, error, reload: run }
}

async function enrich(markets: Market[]): Promise<MarketView[]> {
  const subs = await fetchAccounts(markets.map((m) => settleSubject(m)))
  return Promise.all(
    markets.map(async (m, i) => {
      const subject = await resolveSubject(m, subs[i])
      const token = subject.mint ? await tokenInfo(subject.mint.toBase58()) : null
      return { m, subject, token }
    }),
  )
}

/* Dev only (?demo): real subject accounts with made-up pots, to look at the UI before markets exist. */
export const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo')
function demoMarkets(): Market[] {
  const now = Math.floor(Date.now() / 1000)
  const mk = (seed: number, kind: Market['kind'], subject: string, threshold: bigint, yes: number, no: number, dl: number, status: Market['status'] = 'open'): Market => ({
    address: new PublicKey(new Uint8Array(32).fill(seed)),
    kind,
    status,
    swept: false,
    closes: now + dl - 600,
    deadline: now + dl,
    cap: 1000n * 1_000_000_000n,
    wallet: new PublicKey(subject),
    subject: new PublicKey(subject),
    aux: PublicKey.default,
    threshold,
    yes: BigInt(Math.round(yes * 1e9)),
    no: BigInt(Math.round(no * 1e9)),
    paid: 0n,
    lamports: 0,
  })
  return [
    mk(1, 'burn', 'B2HU7PEkoKmhkMhfZa5tFN3YJdwLeLq6Fg85saoo111', 990_000_000_000_000n, 12.4, 7.1, 86400 * 2 + 3700),
    mk(2, 'pump', 'iD9xpAzMGXusQp71ftcSsUtXRByTB69ajf4y4w1M3Vm', 0n, 3.2, 9.8, 5 * 3600 + 120),
    mk(3, 'dbc', 'JCfBBiozpnVcGJsvmwSoS56M639TpFMsGp8reMLbvqrZ', 0n, 1.5, 1.1, 40 * 60),
    mk(4, 'pump', 'G47HyyLActDKyJAbBRjFTzE17XURdYWLLzGzStiSvaHM', 0n, 4, 2.5, 86400),
    mk(5, 'burn', 'B2HU7PEkoKmhkMhfZa5tFN3YJdwLeLq6Fg85saoo111', 999_000_000_000_000n, 6, 2, -3600, 'yes'),
    { ...mk(6, 'price', RAYDIUM_OBS.toBase58(), BigInt.asUintN(64, BigInt(usdToTick(65))), 5.5, 8.2, 6 * 3600), closes: now + 5 * 3600 },
  ]
}

export function useMarkets() {
  return usePoll(async () => {
    const ms = DEMO ? demoMarkets() : await fetchMarkets()
    const views = await enrich(ms)
    return views.sort((a, b) => Number(b.m.yes + b.m.no - (a.m.yes + a.m.no)))
  }, [], 20_000)
}

export function useMarket(address: string) {
  return usePoll(async () => {
    const m = DEMO ? (demoMarkets().find((d) => d.address.toBase58() === address) ?? null) : await fetchMarket(new PublicKey(address))
    if (!m) return null
    return (await enrich([m]))[0]
  }, [address], 8_000)
}

export function usePositions(owner: PublicKey | null, market?: PublicKey) {
  const o = owner?.toBase58()
  const mk = market?.toBase58()
  return usePoll(async (): Promise<Position[]> => (owner ? fetchPositions(owner, market) : []), [o, mk], 15_000)
}

/** Opening markets is for the treasury wallet for now (holders of the token later). */
export const canCreate = (k: PublicKey | null) => !!k && k.equals(TREASURY)

/** The account a market's settle reads. */
export const settleSubject = (m: Market): PublicKey => (m.kind === 'price' ? RAYDIUM_OBS : m.subject)

/** The question a market asks, in parts so the ticker can be styled. */
export function question(v: MarketView): { before: string; ticker?: string; after: string } {
  const { m, subject, token } = v
  const ticker = token?.symbol ? '$' + token.symbol : subject.mint ? shortMint(subject.mint) : undefined
  const dec = subject.decimals ?? token?.decimals ?? 0
  switch (m.kind) {
    case 'burn':
      return { before: 'Will', ticker, after: `supply drop below ${units(m.threshold, dec)}?` }
    case 'holds':
      return {
        before: subject.wallet ? `Will ${shortMint(subject.wallet)} still hold ${units(m.threshold, dec)}` : 'Will the wallet still hold',
        ticker,
        after: '?',
      }
    case 'pump':
    case 'dbc':
      return { before: 'Will', ticker, after: 'graduate?' }
    case 'price':
      return {
        before: 'Will SOL average above',
        ticker: '$' + tickToUsd(thresholdTick(m)).toLocaleString('en-US', { maximumFractionDigits: 2 }),
        after: '?',
      }
  }
}

const shortMint = (k: PublicKey) => {
  const s = k.toBase58()
  return s.slice(0, 4) + '…' + s.slice(-4)
}
