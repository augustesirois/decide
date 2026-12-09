/**
 * Decide settle bot. Anyone can settle a Decide market; this just does it on time.
 *
 * - Every minute: reads all markets, settles the ones whose subject has an answer, sends any unsent 2% fee, and
 *   refunds any market a day past its deadline.
 * - Every few seconds around a market's deadline: settles a burn or graduation YES before the deadline, NO right after
 *   it, and a wallet-hold market in the minute after it.
 * - SOL price markets settle from Raydium's SOL/USDC snapshots once the first one after the deadline exists; the
 *   every-minute loop does it well inside the ~40 minutes before the window rolls out of the pool's history.
 *
 * The program checks everything itself, so this bot can't choose a result; at worst it is late, and then anyone
 * can settle by hand, or a price market refunds a day after its deadline.
 *
 * Env: BOT_KEY (the bot wallet's secret key, as the JSON array solana-keygen writes), RPC_URL (default: the public
 * mainnet RPC), DRY_RUN=1 (simulate only), PRIORITY (micro-lamports per compute unit, default 50000).
 */
import { ComputeBudgetProgram, Keypair, TransactionMessage, VersionedTransaction, type AccountInfo } from '@solana/web3.js'
import { connection, explainError, fetchAccounts, fetchMarkets, settleIx, sweepIx, useRpc, type Market } from '../../app/src/lib/chain.ts'
import { hot, plan, subjectOf, type Action } from './plan.ts'

const RPC = process.env.RPC_URL || 'https://api.mainnet-beta.solana.com'
const DRY = process.env.DRY_RUN === '1'
const PRIORITY = Number(process.env.PRIORITY || 50_000)
const SLOW_MS = 60_000
const FAST_MS = 3_000
const LOW_BALANCE = 3_000_000 // 0.003 SOL

const redact = (s: string) => s.replace(/api-key=[^&\s"']+/gi, 'api-key=***')
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a.map((x) => redact(String(x))))
const nowSec = () => Math.floor(Date.now() / 1000)
const short = (m: Market) => m.address.toBase58().slice(0, 8)

if (!process.env.BOT_KEY && !DRY) throw new Error('BOT_KEY is not set')
const bot = process.env.BOT_KEY ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.BOT_KEY))) : Keypair.generate()
useRpc(RPC)

let markets: Market[] = []
/** Markets with a transaction in flight or just sent, so the fast loop doesn't send twice. */
const busy = new Map<string, number>()

async function act(a: Action) {
  const id = a.m.address.toBase58()
  if ((busy.get(id) ?? 0) > Date.now()) return
  busy.set(id, Date.now() + 20_000)
  const what = `${a.settle ? 'settle' : ''}${a.settle && a.sweep ? '+' : ''}${a.sweep ? 'sweep' : ''}`
  try {
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 10_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY })]
    if (a.settle) ixs.push(settleIx(a.m, subjectOf(a.m), a.subj))
    if (a.sweep) ixs.push(sweepIx(a.m))
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: bot.publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message())
    tx.sign([bot])
    const sim = await connection.simulateTransaction(tx, { sigVerify: false })
    if (sim.value.err) {
      log(`${short(a.m)} ${a.m.kind} ${what} (${a.why}) not sent: ${explainError(JSON.stringify(sim.value.err))} ${JSON.stringify(sim.value.err)}`)
      busy.set(id, Date.now() + FAST_MS)
      return
    }
    if (DRY) {
      log(`${short(a.m)} ${a.m.kind} ${what} (${a.why}) would send (dry run)`)
      return
    }
    const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 })
    const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed')
    log(`${short(a.m)} ${a.m.kind} ${what} (${a.why}) ${res.value.err ? 'FAILED ' + JSON.stringify(res.value.err) : 'done'} ${sig}`)
    if (!res.value.err && a.settle) a.m.status = 'refund' // keep the fast loop off it until the next full read
    if (!res.value.err && a.sweep) a.m.swept = true
  } catch (e) {
    log(`${short(a.m)} ${what} error: ${e instanceof Error ? e.message : e}`)
    busy.set(id, Date.now() + 5_000)
  }
}

async function readSubjects(ms: Market[]) {
  const keys = [...new Map(ms.map((m) => [subjectOf(m).toBase58(), subjectOf(m)])).values()]
  const accs = keys.length ? await fetchAccounts(keys) : []
  return new Map<string, AccountInfo<Uint8Array> | null>(keys.map((k, i) => [k.toBase58(), accs[i] ?? null]))
}

async function slow() {
  markets = await fetchMarkets()
  const todo = markets.filter((m) => m.status === 'open' || !m.swept)
  const actions = plan(todo, await readSubjects(todo.filter((m) => m.status === 'open')), nowSec())
  for (const a of actions) await act(a)
  const open = markets.filter((m) => m.status === 'open').length
  const bal = await connection.getBalance(bot.publicKey)
  log(`markets ${markets.length} (open ${open}), acted on ${actions.length}, bot balance ${(bal / 1e9).toFixed(6)} SOL${bal < LOW_BALANCE ? ' LOW: top up the bot wallet' : ''}`)
}

async function fast() {
  const h = hot(markets, nowSec())
  if (!h.length) return
  for (const a of plan(h, await readSubjects(h), nowSec())) await act(a)
}

function loop(f: () => Promise<void>, ms: number, name: string) {
  const run = async () => {
    try {
      await f()
    } catch (e) {
      log(`${name} error: ${e instanceof Error ? e.message : e}`)
    }
    setTimeout(run, ms)
  }
  run()
}

log(`decide settle bot ${bot.publicKey.toBase58()} on ${new URL(RPC).host}${DRY ? ' (dry run)' : ''}`)
loop(slow, SLOW_MS, 'slow')
loop(fast, FAST_MS, 'fast')
process.on('SIGTERM', () => process.exit(0))
