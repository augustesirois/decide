import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  type AccountInfo,
  type Keypair,
} from '@solana/web3.js'
import { Buffer } from 'buffer'

/* ---------- addresses ---------- */

export const PROGRAM_ID = new PublicKey('Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER')
export const TREASURY = new PublicKey('GPNMQfA6yTsoH5CeS8NijgqqkQYJG5pCk8Re3Eiv91bp')
export const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P')
export const DBC = new PublicKey('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN')
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
/** Raydium's concentrated-liquidity program, its largest SOL/USDC pool, and that pool's snapshot ("observation")
 * account: the pool's own price history, which SOL price markets settle from. */
export const RAYDIUM_CLMM = new PublicKey('CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK')
export const RAYDIUM_POOL = new PublicKey('3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv')
export const RAYDIUM_OBS = new PublicKey('3Y695CuQ8AP4anbwAqiEBeQF9KxqHFr8piEwvw3UePnQ')
/** Program.lean's timings: a price market averages the 10 minutes before its deadline (and its bets close before
 * those 10 minutes start); a wallet balance is read in the 60 s after the deadline; any market unsettled a day after
 * its deadline refunds. Other markets' bets close at least 5 minutes before. */
export const AVG_WINDOW = 600
export const HOLDS_WINDOW = 60
export const GRACE = 86400
export const MIN_GAP = 300
/** The smallest bet, 0.01 SOL. */
export const MIN_BET = 10_000_000n

const rpc = (url: string) => new Connection(url, { commitment: 'confirmed', disableRetryOnRateLimit: false })

/** The site reads through its own /rpc; the settle bot points this at its RPC with useRpc. */
export let connection = typeof window === 'undefined' ? (null as unknown as Connection) : rpc(new URL('/rpc', window.location.origin).toString())
export const useRpc = (url: string) => {
  connection = rpc(url)
}

/* ---------- layouts (Program.lean) ---------- */

export const MARKET_SIZE = 176
export const POSITION_SIZE = 96
const MAGIC_MARKET = 0x4b4d454449434544n
const MAGIC_POSITION = 0x5350454449434544n

export type Kind = 'burn' | 'price' | 'holds' | 'pump' | 'dbc'
const KIND_BY_CODE: Record<number, Kind> = { 1: 'burn', 2: 'price', 3: 'holds', 4: 'pump', 5: 'dbc' }
export const KIND_CODE: Record<Kind, number> = { burn: 1, price: 2, holds: 3, pump: 4, dbc: 5 }

export type Status = 'open' | 'yes' | 'no' | 'refund'
const STATUS_BY_CODE: Status[] = ['open', 'yes', 'no', 'refund']

export type Reading = 'wait' | 'yes' | 'no' | 'unclear'

export interface Market {
  address: PublicKey
  kind: Kind
  status: Status
  swept: boolean
  closes: number
  deadline: number
  subject: PublicKey
  aux: PublicKey
  threshold: bigint
  yes: bigint
  no: bigint
  paid: bigint
  /** the most both pots may hold together */
  cap: bigint
  /** holds: the wallet that must own the token account */
  wallet: PublicKey
  lamports: number
}

export interface Position {
  address: PublicKey
  market: PublicKey
  owner: PublicKey
  yes: bigint
  no: bigint
  claimed: boolean
}

const u64 = (d: Uint8Array, o: number) => new DataView(d.buffer, d.byteOffset).getBigUint64(o, true)
const key = (d: Uint8Array, o: number) => new PublicKey(d.slice(o, o + 32))

export function decodeMarket(address: PublicKey, a: AccountInfo<Uint8Array>): Market | null {
  const d = a.data
  if (d.length !== MARKET_SIZE || u64(d, 0) !== MAGIC_MARKET || !a.owner.equals(PROGRAM_ID)) return null
  const kind = KIND_BY_CODE[d[8]]
  if (!kind) return null
  return {
    address,
    kind,
    status: STATUS_BY_CODE[d[9]] ?? 'open',
    swept: d[10] !== 0,
    closes: Number(u64(d, 16)),
    deadline: Number(u64(d, 24)),
    subject: key(d, 32),
    aux: key(d, 64),
    threshold: u64(d, 96),
    yes: u64(d, 104),
    no: u64(d, 112),
    paid: u64(d, 120),
    cap: u64(d, 136),
    wallet: key(d, 144),
    lamports: a.lamports,
  }
}

export function decodePosition(address: PublicKey, a: AccountInfo<Uint8Array>): Position | null {
  const d = a.data
  if (d.length !== POSITION_SIZE || u64(d, 0) !== MAGIC_POSITION || !a.owner.equals(PROGRAM_ID)) return null
  return {
    address,
    market: key(d, 8),
    owner: key(d, 40),
    yes: u64(d, 72),
    no: u64(d, 80),
    claimed: d[88] !== 0,
  }
}

/* ---------- payouts (the model's formula, in exact integers) ---------- */

export const feeOf = (losing: bigint) => (losing * 200n) / 10000n

export function payoutOf(m: Pick<Market, 'status' | 'yes' | 'no'>, p: Pick<Position, 'yes' | 'no'>): bigint {
  if (m.status === 'yes') return m.yes === 0n ? 0n : p.yes + (p.yes * (m.no - feeOf(m.no))) / m.yes
  if (m.status === 'no') return m.no === 0n ? 0n : p.no + (p.no * (m.yes - feeOf(m.yes))) / m.no
  if (m.status === 'refund') return p.yes + p.no
  return 0n
}

/** What `amount` more on `side` would pay if that side wins, with the pots as they are now. */
export function quote(m: Pick<Market, 'yes' | 'no'>, side: 'yes' | 'no', amount: bigint, already = 0n): bigint {
  const mine = already + amount
  const win = (side === 'yes' ? m.yes : m.no) + amount
  const lose = side === 'yes' ? m.no : m.yes
  if (win === 0n) return 0n
  return mine + (mine * (lose - feeOf(lose))) / win
}

/* ---------- readers (Program.lean's, mirrored) ---------- */

export function withTimeout(now: number, t: number, r: Reading): Reading {
  return t + GRACE <= now ? 'unclear' : r
}
export function readBurn(supply: bigint, n: bigint, now: number, t: number): Reading {
  if (now <= t) return supply < n ? 'yes' : 'wait'
  return supply < n ? 'unclear' : 'no'
}
export function readHolds(bal: bigint, a: bigint, now: number, t: number): Reading {
  if (now < t) return 'wait'
  if (t + HOLDS_WINDOW < now) return 'unclear'
  return a <= bal ? 'yes' : 'no'
}
export function readPump(complete: boolean, now: number, t: number): Reading {
  if (now <= t) return complete ? 'yes' : 'wait'
  return complete ? 'unclear' : 'no'
}
export function readDbc(progress: number, finish: number, now: number, t: number): Reading {
  return progress >= 1 && finish <= t ? 'yes' : t < now ? 'no' : 'wait'
}

/* ---------- SOL price: Raydium's snapshots ---------- */

/** A Raydium tick as USDC per SOL: 1.0001^tick, times 10^(9 − 6) for the two tokens' decimals. */
export const tickToUsd = (tick: number) => Math.pow(1.0001, tick) * 1e3
/** The tick nearest a USDC price. */
export const usdToTick = (usd: number) => Math.round(Math.log(usd / 1e3) / Math.log(1.0001))
/** Raydium's largest tick; a price market's threshold is a tick within ±MAX_TICK. */
export const MAX_TICK = 443_636
/** A price market's threshold tick (stored as an i64). */
export const thresholdTick = (m: Pick<Market, 'threshold'>) => Number(BigInt.asIntN(64, m.threshold))

/** The pool's ring of 100 snapshots: time (u32) and running sum of tick × seconds (i64); `idx` is the newest. */
export interface Snapshots {
  idx: number
  ts: number[]
  cum: bigint[]
}
const OBS_DISC = 0x84a5098135c5ae7an
export function decodeObs(d: Uint8Array | undefined): Snapshots | null {
  if (!d || d.length !== 4483) return null
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  if (v.getBigUint64(0, true) !== OBS_DISC || !key(d, 19).equals(RAYDIUM_POOL)) return null
  const ts: number[] = []
  const cum: bigint[] = []
  for (let i = 0; i < 100; i++) {
    ts.push(v.getUint32(51 + i * 44, true))
    cum.push(v.getBigInt64(55 + i * 44, true))
  }
  return { idx: v.getUint16(17, true), ts, cum }
}

const nextSnap = (i: number) => (i + 1) % 100
/** The one snapshot at or before `x` whose successor in time is after `x` (never the newest). */
function lastAt(o: Snapshots, x: number): number | null {
  for (let i = 0; i < 100; i++) if (i !== o.idx && o.ts[i] <= x && x < o.ts[nextSnap(i)]) return i
  return null
}

/** The two snapshots a price market's settle names: the last at or before `t − AVG_WINDOW` and the last at or before
 * `t`. Null until the snapshot after `t` exists, or once the window has rolled out of the ring. */
export function priceSnaps(o: Snapshots, t: number): [number, number] | null {
  const s = lastAt(o, t - AVG_WINDOW)
  const e = lastAt(o, t)
  return s === null || e === null ? null : [s, e]
}

/** The program's rule: YES if the average tick between the two snapshots is above the threshold tick `k`. */
export function readPrice(o: Snapshots | null, k: number, t: number): Reading {
  const se = o && priceSnaps(o, t)
  if (!o || !se) return 'wait'
  const [s, e] = se
  const dt = o.ts[e] - o.ts[s]
  if (dt <= 0) return 'unclear'
  const x = o.cum[e] - o.cum[s] - BigInt(k) * BigInt(dt)
  return x > 0n ? 'yes' : x < 0n ? 'no' : 'unclear'
}

/** The pool's average price over about the last `secs` seconds, in USDC per SOL (for display). */
export function recentAverage(o: Snapshots | null, secs = AVG_WINDOW): number | null {
  if (!o) return null
  const e = o.idx
  let s = e
  for (let n = 0; n < 99; n++) {
    const p = (s + 99) % 100
    if (o.ts[p] === 0 || o.ts[p] > o.ts[s]) break
    s = p
    if (o.ts[e] - o.ts[s] >= secs) break
  }
  const dt = o.ts[e] - o.ts[s]
  return dt > 0 ? tickToUsd(Number(o.cum[e] - o.cum[s]) / dt) : null
}

/** What the subject account says right now, as the program would read it (a day after the deadline: refund). */
export function readSubject(m: Market, subj: AccountInfo<Uint8Array> | null, now: number): Reading {
  return withTimeout(now, m.deadline, readSubjectNow(m, subj, now))
}

function readSubjectNow(m: Market, subj: AccountInfo<Uint8Array> | null, now: number): Reading {
  const d = subj?.data
  switch (m.kind) {
    case 'burn':
      return d && d.length >= 82 ? readBurn(u64(d, 36), m.threshold, now, m.deadline) : 'wait'
    case 'holds': {
      // a token account handed to another owner holds nothing for the wallet
      const bal = d && d.length >= 165 && key(d, 32).equals(m.wallet) ? u64(d, 64) : 0n
      return readHolds(bal, m.threshold, now, m.deadline)
    }
    case 'pump':
      return d && d.length >= 49 ? readPump(d[48] !== 0, now, m.deadline) : 'wait'
    case 'dbc':
      return d && d.length === 424
        ? readDbc(d[308], Number(u64(d, 344)), now, m.deadline)
        : 'wait'
    case 'price':
      return readPrice(decodeObs(d), thresholdTick(m), m.deadline)
  }
}

/* ---------- fetching ---------- */

export async function fetchMarkets(): Promise<Market[]> {
  const rows = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ dataSize: MARKET_SIZE }],
  })
  return rows
    .map((r) => decodeMarket(r.pubkey, { ...r.account, data: new Uint8Array(r.account.data) }))
    .filter((m): m is Market => m !== null)
}

export async function fetchMarket(address: PublicKey): Promise<Market | null> {
  const a = await connection.getAccountInfo(address)
  return a ? decodeMarket(address, { ...a, data: new Uint8Array(a.data) }) : null
}

export async function fetchPositions(owner: PublicKey, market?: PublicKey): Promise<Position[]> {
  const filters: Parameters<Connection['getProgramAccounts']>[1] = {
    filters: [
      { dataSize: POSITION_SIZE },
      { memcmp: { offset: 40, bytes: owner.toBase58() } },
      ...(market ? [{ memcmp: { offset: 8, bytes: market.toBase58() } }] : []),
    ],
  }
  const rows = await connection.getProgramAccounts(PROGRAM_ID, filters)
  return rows
    .map((r) => decodePosition(r.pubkey, { ...r.account, data: new Uint8Array(r.account.data) }))
    .filter((p): p is Position => p !== null)
}

export async function fetchAccounts(keys: PublicKey[]): Promise<(AccountInfo<Uint8Array> | null)[]> {
  const out: (AccountInfo<Uint8Array> | null)[] = []
  for (let i = 0; i < keys.length; i += 100) {
    const part = await connection.getMultipleAccountsInfo(keys.slice(i, i + 100))
    out.push(...part.map((a) => (a ? { ...a, data: new Uint8Array(a.data) } : null)))
  }
  return out
}

/* ---------- subjects: which token a market is about ---------- */

export interface Subject {
  mint: PublicKey | null
  wallet?: PublicKey
  decimals?: number
  supply?: bigint
  /** holds: the wallet's balance now */
  balance?: bigint
  /** pump: complete; dbc: migration progress >= 1 */
  graduated?: boolean
  /** price: SOL's average price over the last 10 minutes, in USDC */
  avg?: number | null
  reading: Reading
}

/** Resolves the token behind a market's subject account. */
export async function resolveSubject(m: Market, subj: AccountInfo<Uint8Array> | null): Promise<Subject> {
  const now = Math.floor(Date.now() / 1000)
  const reading = readSubject(m, subj, now)
  const d = subj?.data
  if (m.kind === 'burn') {
    return { mint: m.subject, decimals: d?.[44], supply: d ? u64(d, 36) : undefined, reading }
  }
  if (m.kind === 'holds') {
    if (!d || d.length < 165) return { mint: null, balance: 0n, reading }
    const mint = key(d, 0)
    return { mint, wallet: key(d, 32), balance: u64(d, 64), decimals: await decimalsOf(mint), reading }
  }
  if (m.kind === 'dbc') {
    return { mint: d && d.length === 424 ? key(d, 136) : null, graduated: !!d && d.length === 424 && d[308] >= 1, reading }
  }
  if (m.kind === 'price') {
    return { mint: null, avg: recentAverage(decodeObs(d)), reading }
  }
  if (m.kind === 'pump') {
    return { mint: await pumpMint(m.subject), graduated: !!d && d.length >= 49 && d[48] !== 0, reading }
  }
  return { mint: null, reading }
}

const decimalsCache = new Map<string, number>()
export async function decimalsOf(mint: PublicKey): Promise<number | undefined> {
  const k = mint.toBase58()
  if (decimalsCache.has(k)) return decimalsCache.get(k)
  const a = await connection.getAccountInfo(mint)
  if (!a || a.data.length < 82) return undefined
  decimalsCache.set(k, a.data[44])
  return a.data[44]
}

/** The mint a pump.fun curve holds: the curve's own token account says it. */
async function pumpMint(curve: PublicKey): Promise<PublicKey | null> {
  const k = 'pump-mint:' + curve.toBase58()
  const cached = localStorage.getItem(k)
  if (cached) return new PublicKey(cached)
  for (const programId of [TOKEN_2022, TOKEN]) {
    const r = await connection.getTokenAccountsByOwner(curve, { programId })
    const acc = r.value.find((v) => v.pubkey.equals(ata(curve, programId, new PublicKey(v.account.data.slice(0, 32)))[0]))
    const first = acc ?? r.value[0]
    if (first) {
      const mint = new PublicKey(first.account.data.slice(0, 32))
      localStorage.setItem(k, mint.toBase58())
      return mint
    }
  }
  return null
}

/* ---------- PDAs ---------- */

export const ata = (wallet: PublicKey, tokenProgram: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([wallet.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM)

export const pumpCurve = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([new TextEncoder().encode('bonding-curve'), mint.toBytes()], PUMP)

/** The Meteora DBC pool whose base token is `mint`, if there is one. */
export async function findDbcPool(mint: PublicKey): Promise<PublicKey | null> {
  const rows = await connection.getProgramAccounts(DBC, {
    dataSlice: { offset: 0, length: 0 },
    filters: [{ dataSize: 424 }, { memcmp: { offset: 136, bytes: mint.toBase58() } }],
  })
  return rows[0]?.pubkey ?? null
}

/* ---------- instructions ---------- */

function le64(n: bigint | number): Uint8Array {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true)
  return b
}

export interface CreateArgs {
  kind: Kind
  closes: number
  deadline: number
  threshold: bigint
  /** holds: the wallet; pump: the mint */
  key?: PublicKey
  bump?: number
  /** burn: [mint]; holds: [ata, mint]; pump: [curve]; dbc: [pool]; price: [] */
  extra: PublicKey[]
  /** the most both pots may hold together, in lamports */
  cap: bigint
}

export async function createMarketIxs(creator: PublicKey, market: Keypair, a: CreateArgs) {
  const rent = await connection.getMinimumBalanceForRentExemption(MARKET_SIZE)
  const data = new Uint8Array(72)
  data[0] = 0
  data[1] = KIND_CODE[a.kind]
  data[2] = a.bump ?? 0
  data.set(le64(a.closes), 8)
  data.set(le64(a.deadline), 16)
  data.set(le64(a.threshold), 24)
  if (a.key) data.set(a.key.toBytes(), 32)
  data.set(le64(a.cap), 64)
  return [
    SystemProgram.createAccount({
      fromPubkey: creator,
      newAccountPubkey: market.publicKey,
      lamports: rent,
      space: MARKET_SIZE,
      programId: PROGRAM_ID,
    }),
    new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: market.publicKey, isSigner: true, isWritable: true },
        { pubkey: creator, isSigner: true, isWritable: true },
        ...a.extra.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })),
      ],
      data: Buffer.from(data),
    }),
  ]
}

export async function newPositionIx(bettor: PublicKey, position: Keypair) {
  const rent = await connection.getMinimumBalanceForRentExemption(POSITION_SIZE)
  return SystemProgram.createAccount({
    fromPubkey: bettor,
    newAccountPubkey: position.publicKey,
    lamports: rent,
    space: POSITION_SIZE,
    programId: PROGRAM_ID,
  })
}

export function betIx(
  m: Pick<Market, 'address' | 'kind' | 'subject'>,
  position: PublicKey,
  bettor: PublicKey,
  side: 'yes' | 'no',
  amount: bigint,
) {
  const data = new Uint8Array(16)
  data[0] = 1
  data[1] = side === 'yes' ? 1 : 2
  data.set(le64(amount), 8)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: m.address, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: bettor, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...(m.kind === 'price' ? [] : [{ pubkey: m.subject, isSigner: false, isWritable: false }]),
    ],
    data: Buffer.from(data),
  })
}

/** A settle. A price market names the two Raydium snapshots that bound its average, read from `subjData` (once a
 * day has passed after the deadline it refunds without them). */
export function settleIx(m: Pick<Market, 'address' | 'kind' | 'deadline'>, subject: PublicKey, subjData?: Uint8Array) {
  const se = m.kind === 'price' ? (() => {
    const o = decodeObs(subjData)
    return o && priceSnaps(o, m.deadline)
  })() : null
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: m.address, isSigner: false, isWritable: true },
      { pubkey: subject, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(se ? [2, se[0], se[1]] : [2]),
  })
}

export function claimIx(m: Pick<Market, 'address'>, position: PublicKey, owner: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: m.address, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: true },
    ],
    data: Buffer.from([3]),
  })
}

export function sweepIx(m: Pick<Market, 'address'>) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: m.address, isSigner: false, isWritable: true },
      { pubkey: TREASURY, isSigner: false, isWritable: true },
    ],
    data: Buffer.from([4]),
  })
}

/* ---------- errors ---------- */

const CUSTOM: Record<number, string> = {
  1: 'Betting is closed',
  2: 'Nothing to settle yet',
  3: 'Already settled',
  4: 'Not settled yet',
  5: 'Already claimed',
  6: 'Nothing to claim',
  7: 'That account isn’t the one this market reads',
  8: 'Bets must close at least 5 minutes before a deadline at most 366 days out',
  9: 'Fee already sent',
  10: 'That token can still be minted',
  11: 'Only the Decide wallet can open markets for now',
  12: 'That token has an extension that can move or hide balances',
  13: 'The smallest bet is 0.01 SOL',
  14: 'This market is full: the pots have reached its cap',
}

export function explainError(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e)
  if (/rejected|declined|cancel/i.test(s)) return 'Cancelled in wallet'
  const m = s.match(/custom program error: 0x([0-9a-f]+)/i) ?? s.match(/"Custom":(\d+)/)
  if (m) {
    const n = m[0].includes('0x') ? parseInt(m[1], 16) : Number(m[1])
    if (CUSTOM[n]) return CUSTOM[n]
  }
  if (/insufficient (funds|lamports)/i.test(s) || /0x1\b/.test(s)) return 'Not enough SOL'
  if (/blockhash/i.test(s)) return 'Took too long, try again'
  return s.length > 90 ? s.slice(0, 90) + '…' : s
}
