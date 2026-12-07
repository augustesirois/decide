import type { PublicKey, VersionedTransactionResponse } from '@solana/web3.js'
import { PROGRAM_ID, connection } from './chain'

/** The pots right after a bet landed. */
export interface PotPoint {
  t: number
  yes: bigint
  no: bigint
}

interface Cache {
  /** newest signature already read */
  last?: string
  pts: [number, string, string][]
}

const key = (m: PublicKey) => 'decide:pots:' + m.toBase58()
const MAX_SIGS = 3000

/** Rebuilds a market's pots over time by replaying its bets, read from the market's own transactions. Each `bet`
 * instruction carries its side and amount, so the replay is exact. Already-read history is cached in the browser,
 * so a refresh only reads the new transactions. */
export async function fetchPotHistory(market: PublicKey): Promise<PotPoint[]> {
  let cache: Cache = { pts: [] }
  try {
    cache = JSON.parse(localStorage.getItem(key(market)) ?? '') as Cache
  } catch {
    /* nothing cached */
  }

  const sigs: { signature: string; err: unknown }[] = []
  let before: string | undefined
  while (sigs.length < MAX_SIGS) {
    const page = await connection.getSignaturesForAddress(market, { before, until: cache.last, limit: 1000 })
    sigs.push(...page)
    if (page.length < 1000) break
    before = page[page.length - 1].signature
  }
  const todo = sigs.filter((s) => !s.err).reverse() // oldest first

  const pts = cache.pts.slice()
  let yes = pts.length ? BigInt(pts[pts.length - 1][1]) : 0n
  let no = pts.length ? BigInt(pts[pts.length - 1][2]) : 0n
  for (let i = 0; i < todo.length; i += 20) {
    const txs = await connection.getTransactions(
      todo.slice(i, i + 20).map((s) => s.signature),
      { maxSupportedTransactionVersion: 0, commitment: 'confirmed' },
    )
    for (const tx of txs) {
      const bet = betsIn(tx, market)
      if (!bet || !tx?.blockTime) continue
      yes += bet.yes
      no += bet.no
      pts.push([tx.blockTime, yes.toString(), no.toString()])
    }
  }

  if (sigs.length) {
    try {
      localStorage.setItem(key(market), JSON.stringify({ last: sigs[0].signature, pts } satisfies Cache))
    } catch {
      /* storage full: fine, read it again next time */
    }
  }
  return pts.map(([t, y, n]) => ({ t, yes: BigInt(y), no: BigInt(n) }))
}

/** The SOL a transaction bet on this market, per side; null if it placed no bet here. */
export function betsIn(tx: VersionedTransactionResponse | null, market: PublicKey): { yes: bigint; no: bigint } | null {
  if (!tx || tx.meta?.err) return null
  const msg = tx.transaction.message
  const keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses })
  let yes = 0n
  let no = 0n
  let found = false
  for (const ix of msg.compiledInstructions) {
    const d = ix.data
    if (d.length !== 16 || d[0] !== 1) continue
    if (!keys.get(ix.programIdIndex)?.equals(PROGRAM_ID)) continue
    if (!keys.get(ix.accountKeyIndexes[0])?.equals(market)) continue
    const amount = new DataView(d.buffer, d.byteOffset).getBigUint64(8, true)
    if (d[1] === 1) yes += amount
    else if (d[1] === 2) no += amount
    else continue
    found = true
  }
  return found ? { yes, no } : null
}

/** Dev only (?demo): a made-up run of bets that ends at the market's real pots. */
export function demoPotHistory(seed: number, yes: bigint, no: bigint, end: number): PotPoint[] {
  let r = seed * 9301 + 49297
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280)
  const n = 26
  const out: PotPoint[] = []
  let y = 0
  let x = 0
  const ws = Array.from({ length: n }, () => [rnd(), rnd()])
  const sy = ws.reduce((s, w) => s + w[0], 0)
  const sn = ws.reduce((s, w) => s + w[1], 0)
  for (let i = 0; i < n; i++) {
    y += (ws[i][0] / sy) * Number(yes)
    x += (ws[i][1] / sn) * Number(no)
    out.push({ t: end - (n - i) * 2400 - Math.round(rnd() * 1800), yes: BigInt(Math.round(y)), no: BigInt(Math.round(x)) })
  }
  out[n - 1] = { ...out[n - 1], yes, no }
  return out
}
