import type { AccountInfo, PublicKey } from '@solana/web3.js'
import { HOLDS_WINDOW, RAYDIUM_OBS, feeOf, readSubject, type Market } from '../../app/src/lib/chain.ts'

/** What to send for one market: a settle (and, when the result has a fee, the sweep in the same transaction), or a
 * sweep alone for a market someone else settled. */
export interface Action {
  m: Market
  settle: boolean
  sweep: boolean
  why: string
  /** the subject account's data as read, so a price market's settle can name its snapshots */
  subj?: Uint8Array
}

/** The account a market's settle reads: the stored subject, or for a price market Raydium's SOL/USDC snapshots.
 * A price market can be settled from the first snapshot after its deadline until its 10-minute window rolls out of
 * the pool's 100 snapshots (about 40 minutes later); the slow loop, every minute, covers that. */
export const subjectOf = (m: Market): PublicKey => (m.kind === 'price' ? RAYDIUM_OBS : m.subject)

const losingPot = (m: Market, side: 'yes' | 'no') => (side === 'yes' ? m.no : m.yes)

/** Decides what to do, reading each subject exactly as the program would. Pure, so it is tested on its own. */
export function plan(markets: Market[], subjects: Map<string, AccountInfo<Uint8Array> | null>, now: number): Action[] {
  const out: Action[] = []
  for (const m of markets) {
    if (m.status === 'open') {
      const acc = subjects.get(subjectOf(m).toBase58()) ?? null
      const r = readSubject(m, acc, now)
      if (r === 'wait') continue
      const both = m.yes > 0n && m.no > 0n
      const sweep = both && (r === 'yes' || r === 'no') && feeOf(losingPot(m, r)) > 0n
      out.push({ m, settle: true, sweep, why: both ? r : 'one side empty', subj: acc?.data })
    } else if ((m.status === 'yes' || m.status === 'no') && !m.swept && feeOf(losingPot(m, m.status)) > 0n) {
      out.push({ m, settle: false, sweep: true, why: 'fee not sent' })
    }
  }
  return out
}

/** Markets near their deadline, watched every few seconds: a burn or graduation must be settled YES at or before the
 * deadline, NO just after it, and a wallet balance in the minute after it. */
export const hot = (markets: Market[], now: number, lead = 90) =>
  markets.filter((m) => m.kind !== 'price' && m.status === 'open' && now >= m.deadline - lead && now <= m.deadline + HOLDS_WINDOW + 5)
