import type { AccountInfo, PublicKey } from '@solana/web3.js'
import { PRICE_WINDOW, PYTH_SOL, feeOf, readSubject, type Market } from '../../app/src/lib/chain.ts'

/** What to send for one market: a settle (and, when the result has a fee, the sweep in the same transaction), or a
 * sweep alone for a market someone else settled. */
export interface Action {
  m: Market
  settle: boolean
  sweep: boolean
  why: string
}

/** The account a market's settle reads: Pyth's SOL/USD account for price markets, the stored subject otherwise. */
export const subjectOf = (m: Market): PublicKey => (m.kind === 'price' ? PYTH_SOL : m.subject)

const losingPot = (m: Market, side: 'yes' | 'no') => (side === 'yes' ? m.no : m.yes)

/** Decides what to do, reading each subject exactly as the program would. Pure, so it is tested on its own. */
export function plan(markets: Market[], subjects: Map<string, AccountInfo<Uint8Array> | null>, now: number): Action[] {
  const out: Action[] = []
  for (const m of markets) {
    if (m.status === 'open') {
      const r = readSubject(m, subjects.get(subjectOf(m).toBase58()) ?? null, now)
      if (r === 'wait') continue
      const both = m.yes > 0n && m.no > 0n
      const sweep = both && (r === 'yes' || r === 'no') && feeOf(losingPot(m, r)) > 0n
      out.push({ m, settle: true, sweep, why: both ? r : 'one side empty' })
    } else if ((m.status === 'yes' || m.status === 'no') && !m.swept && feeOf(losingPot(m, m.status)) > 0n) {
      out.push({ m, settle: false, sweep: true, why: 'fee not sent' })
    }
  }
  return out
}

/** Price markets whose deadline is close or whose two-minute window is open: these are watched every few seconds,
 * because Pyth's free account only shows each price until the next one, about a minute later. */
export const hot = (markets: Market[], now: number, lead = 5) =>
  markets.filter((m) => m.kind === 'price' && m.status === 'open' && now >= m.deadline - lead && now <= m.deadline + PRICE_WINDOW + lead)
