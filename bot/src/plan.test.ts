import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Keypair, type AccountInfo } from '@solana/web3.js'
import { PRICE_GRACE, PYTH_SOL, PROGRAM_ID, type Market } from '../../app/src/lib/chain.ts'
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
  threshold: 150n * 100_000_000n, // $150
  yes: SOL,
  no: 2n * SOL,
  paid: 0n,
  lamports: 0,
  ...o,
})

const acc = (data: Uint8Array): AccountInfo<Uint8Array> => ({ data, owner: PROGRAM_ID, lamports: 1, executable: false, rentEpoch: 0 })

/** A Pyth price update: price and confidence in units of 1e-8 USD, publish time in seconds. */
function pyth(usd: number, pub: number, confUsd = 0.05) {
  const d = new Uint8Array(134)
  const v = new DataView(d.buffer)
  d[40] = 1
  v.setBigInt64(73, BigInt(Math.round(usd * 1e8)), true)
  v.setBigUint64(81, BigInt(Math.round(confUsd * 1e8)), true)
  v.setInt32(89, -8, true)
  v.setBigInt64(93, BigInt(pub), true)
  return new Map([[PYTH_SOL.toBase58(), acc(d)]])
}

test('price: nothing before the deadline', () => {
  assert.deepEqual(plan([market({})], pyth(200, T - 10), T - 5), [])
})

test('price: first update inside the window settles and sends the fee', () => {
  const [a] = plan([market({})], pyth(200, T + 40), T + 42)
  assert.equal(a.settle, true)
  assert.equal(a.sweep, true)
  assert.equal(a.why, 'yes')
  const [b] = plan([market({})], pyth(100, T + 120), T + 121)
  assert.equal(b.why, 'no')
})

test('price: inside the confidence range refunds, with no fee', () => {
  const [a] = plan([market({ threshold: 200n * 100_000_000n })], pyth(200, T + 30, 1), T + 31)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'unclear'])
})

test('price: a missed window waits for the day-later refund', () => {
  assert.deepEqual(plan([market({})], pyth(200, T + 121), T + 125), [])
  assert.deepEqual(plan([market({})], pyth(200, T + 4000), T + PRICE_GRACE - 1), [])
  const [a] = plan([market({})], pyth(200, T + 90_000), T + PRICE_GRACE)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'unclear'])
})

test('price: one side empty settles as a refund, no fee', () => {
  const [a] = plan([market({ no: 0n })], pyth(200, T + 30), T + 31)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, false, 'one side empty'])
})

test('burn: settles YES as soon as supply is below, before the deadline', () => {
  const mint = new Uint8Array(82)
  new DataView(mint.buffer).setBigUint64(36, 900n, true)
  const m = market({ kind: 'burn', threshold: 1000n })
  const [a] = plan([m], new Map([[m.subject.toBase58(), acc(mint)]]), T - 1000)
  assert.deepEqual([a.settle, a.sweep, a.why], [true, true, 'yes'])
  new DataView(mint.buffer).setBigUint64(36, 1000n, true)
  assert.deepEqual(plan([m], new Map([[m.subject.toBase58(), acc(mint)]]), T - 1000), [])
})

test('holds: a closed token account means the wallet sold', () => {
  const m = market({ kind: 'holds', threshold: 5n })
  const [a] = plan([m], new Map([[m.subject.toBase58(), null]]), T - 1000)
  assert.equal(a.why, 'no')
})

test('settled markets: sweep an unsent fee once, skip a zero fee', () => {
  assert.deepEqual(plan([market({ status: 'yes' })], new Map(), T).map((a) => [a.settle, a.sweep]), [[false, true]])
  assert.deepEqual(plan([market({ status: 'yes', swept: true })], new Map(), T), [])
  assert.deepEqual(plan([market({ status: 'no', yes: 10n })], new Map(), T), []) // 2% of 10 lamports is 0
  assert.deepEqual(plan([market({ status: 'refund' })], new Map(), T), [])
})

test('hot: price markets around the deadline only', () => {
  const p = market({})
  const b = market({ kind: 'burn' })
  assert.deepEqual(hot([p, b], T - 60), [])
  assert.deepEqual(hot([p, b], T - 3), [p])
  assert.deepEqual(hot([p, b], T + 125), [p])
  assert.deepEqual(hot([p, b], T + 126), [])
  assert.equal(subjectOf(p).toBase58(), PYTH_SOL.toBase58())
})
