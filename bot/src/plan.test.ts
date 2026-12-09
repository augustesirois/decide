import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Keypair, type AccountInfo } from '@solana/web3.js'
import { readFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import {
  GRACE,
  PROGRAM_ID,
  RAYDIUM_OBS,
  decodeObs,
  priceSnaps,
  settleIx,
  thresholdTick,
  tickToUsd,
  usdToTick,
  type Market,
} from '../../app/src/lib/chain.ts'
import { hot, plan, subjectOf } from './plan.ts'

const T = 1_800_000_000
const SOL = 1_000_000_000n

const market = (o: Partial<Market>): Market => ({
  address: Keypair.generate().publicKey,
  kind: 'price',
  status: 'open',
  swept: false,
  closes: T - 3600,
  deadline: T,
  subject: Keypair.generate().publicKey,
  aux: Keypair.generate().publicKey,
  cap: 1000n * SOL,
  wallet: Keypair.generate().publicKey,
  threshold: 0n,
  yes: SOL,
  no: 2n * SOL,
  paid: 0n,
  lamports: 0,
  ...o,
})

const acc = (data: Uint8Array): AccountInfo<Uint8Array> => ({ data, owner: PROGRAM_ID, lamports: 1, executable: false, rentEpoch: 0 })

/** Raydium's real SOL/USDC snapshot account (fixtures/), and its numbers as the program reads them. */
const fx = JSON.parse(readFileSync(new URL('../../fixtures/raydium_sol_usdc_observations.json', import.meta.url), 'utf8'))
const OBS = Uint8Array.from(Buffer.from(fx.data_base64, 'base64'))
const snaps = decodeObs(OBS)!
const obsMap = (d = OBS) => new Map([[RAYDIUM_OBS.toBase58(), acc(d)]])
/** A deadline whose window ends inside the ring: one second before the newest snapshot. */
const TP = snaps.ts[snaps.idx] - 1
const [S, E] = priceSnaps(snaps, TP)!
const DT = snaps.ts[E] - snaps.ts[S]
const AVG = Number(snaps.cum[E] - snaps.cum[S]) / DT
const tickAt = (k: number) => BigInt.asUintN(64, BigInt(k))
const pm = (o: Partial<Market>) => market({ deadline: TP, closes: TP - 3600, threshold: tickAt(Math.floor(AVG) - 5), ...o })

test('price: the snapshots decode, and the window spans about 10 minutes', () => {
  assert.ok(DT > 540 && DT <= 600, `window ${DT} s`)
  assert.ok(tickToUsd(AVG) > 10 && tickToUsd(AVG) < 10_000)
  assert.equal(thresholdTick({ threshold: tickAt(-28_000) }), -28_000)
  assert.equal(usdToTick(tickToUsd(-28_000)), -28_000)
})

test('price: nothing until the snapshot after the deadline exists', () => {
  assert.deepEqual(plan([pm({ deadline: snaps.ts[snaps.idx] + 5 })], obsMap(), snaps.ts[snaps.idx] + 10), [])
})

test('price: average above the line is YES and sends the fee; below is NO', () => {
  const [a] = plan([pm({})], obsMap(), TP + 30)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, true, 'yes'])
  const ix = settleIx(a.m, RAYDIUM_OBS, a.subj)
  assert.deepEqual([...ix.data], [2, S, E])
  const [b] = plan([pm({ threshold: tickAt(Math.ceil(AVG) + 5) })], obsMap(), TP + 30)
  assert.equal(b.why, 'no')
})

test('price: an average exactly on the line refunds, with no fee', () => {
  const tie = Uint8Array.from(OBS)
  const k = Math.floor(AVG)
  new DataView(tie.buffer).setBigInt64(55 + E * 44, snaps.cum[S] + BigInt(k) * BigInt(DT), true)
  const [a] = plan([pm({ threshold: tickAt(k) })], obsMap(tie), TP + 30)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'unclear'])
})

test('price: a window that rolled out of the ring waits, then refunds a day later', () => {
  const old = snaps.ts[(snaps.idx + 1) % 100] + 300
  assert.deepEqual(plan([pm({ deadline: old })], obsMap(), TP + 30), [])
  const [a] = plan([pm({ deadline: old })], obsMap(), old + GRACE)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'unclear'])
  assert.deepEqual([...settleIx(a.m, RAYDIUM_OBS, a.subj).data], [2])
})

test('price: another account at the address reads as nothing', () => {
  const bad = Uint8Array.from(OBS)
  bad[19] ^= 1
  assert.deepEqual(plan([pm({})], obsMap(bad), TP + 30), [])
})

test('timeout: without a result, any market refunds a day after its deadline', () => {
  const b = market({ kind: 'burn', threshold: 1000n })
  assert.deepEqual(plan([b], new Map([[b.subject.toBase58(), null]]), T + GRACE - 1), [])
  const [c] = plan([b], new Map([[b.subject.toBase58(), null]]), T + GRACE)
  assert.equal(c.why, 'unclear')
})

test('price: one side empty settles as a refund, no fee', () => {
  const [a] = plan([pm({ no: 0n })], obsMap(), TP + 30)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'one side empty'])
})

test('burn: YES up to the deadline, NO after it, and a late burn refunds', () => {
  const mint = new Uint8Array(82)
  const dv = new DataView(mint.buffer)
  dv.setBigUint64(36, 900n, true)
  const m = market({ kind: 'burn', threshold: 1000n })
  const subj = new Map([[m.subject.toBase58(), acc(mint)]])
  const [a] = plan([m], subj, T - 1000)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, true, 'yes'])
  assert.equal(plan([m], subj, T)[0].why, 'yes')
  assert.equal(plan([m], subj, T + 1)[0].why, 'unclear')
  dv.setBigUint64(36, 1000n, true)
  assert.deepEqual(plan([m], subj, T - 1000), [])
  assert.deepEqual(plan([m], subj, T), [])
  assert.equal(plan([m], subj, T + 1)[0].why, 'no')
})

test('holds: read only in the minute after the deadline', () => {
  const m = market({ kind: 'holds', threshold: 5n })
  const tok = new Uint8Array(165)
  tok.set(m.wallet.toBytes(), 32)
  new DataView(tok.buffer).setBigUint64(64, 9n, true)
  const subj = new Map([[m.subject.toBase58(), acc(tok)]])
  assert.deepEqual(plan([m], subj, T - 1), [])
  assert.equal(plan([m], subj, T)[0].why, 'yes')
  assert.equal(plan([m], subj, T + 60)[0].why, 'yes')
  assert.equal(plan([m], subj, T + 61)[0].why, 'unclear')
  const other = Uint8Array.from(tok)
  other.set(Keypair.generate().publicKey.toBytes(), 32)
  assert.equal(plan([m], new Map([[m.subject.toBase58(), acc(other)]]), T)[0].why, 'no')
  assert.equal(plan([m], new Map([[m.subject.toBase58(), null]]), T)[0].why, 'no')
  assert.deepEqual(plan([m], new Map([[m.subject.toBase58(), null]]), T - 1000), [])
})

test('settled markets: sweep an unsent fee once, skip a zero fee', () => {
  assert.deepEqual(plan([market({ status: 'yes' })], new Map(), T).map((a) => [a.settle, a.sweep]), [[false, true]])
  assert.deepEqual(plan([market({ status: 'yes', swept: true })], new Map(), T), [])
  assert.deepEqual(plan([market({ status: 'no', yes: 10n })], new Map(), T), []) // 2% of 10 lamports is 0
  assert.deepEqual(plan([market({ status: 'refund' })], new Map(), T), [])
})

test('hot: non-price markets around their deadline', () => {
  const p = market({})
  const b = market({ kind: 'burn' })
  assert.deepEqual(hot([p, b], T - 91), [])
  assert.deepEqual(hot([p, b], T - 90), [b])
  assert.deepEqual(hot([p, b], T + 65), [b])
  assert.deepEqual(hot([p, b], T + 66), [])
  assert.equal(subjectOf(p).toBase58(), RAYDIUM_OBS.toBase58())
})
