import { ArrowLeft, ArrowUpRight, CheckCircle, Gavel, Coins, ShieldCheck } from '@phosphor-icons/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { Keypair, PublicKey } from '@solana/web3.js'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { Link } from 'wouter'
import {
  GRACE,
  MIN_BET,
  betIx,
  claimIx,
  newPositionIx,
  payoutOf,
  quote,
  connection,
  settleIx,
  sweepIx,
  thresholdTick,
  tickToUsd,
  type Position,
} from '../lib/chain'
import { phaseOf, settleSubject, useMarket, useNow, usePositions, type MarketView } from '../lib/data'
import { explorer, parseSol, sol, timeLeft, units, when } from '../lib/format'
import { KIND_LABEL, PhasePill, Question, SOL_ICON, pct } from '../components/MarketCard'
import { Button, OddsBar, Reveal, Ticker, TokenAvatar, ease, spring } from '../components/ui'
import { useTx } from '../components/TxIsland'
import { MarketCharts } from '../components/MarketCharts'
import { openWalletModal, useBalance } from '../components/Wallet'

export function MarketPage({ address }: { address: string }) {
  const valid = useMemo(() => {
    try {
      new PublicKey(address)
      return true
    } catch {
      return false
    }
  }, [address])
  const { data: v, reload } = useMarket(valid ? address : '11111111111111111111111111111111')
  const { publicKey } = useWallet()
  const pos = usePositions(publicKey, v?.m.address)
  const now = useNow(1000)

  if (!valid || v === null) return <div className="py-32 text-center text-muted">This market doesn’t exist.</div>
  if (!v) return <MarketSkeleton />

  const refresh = () => {
    reload()
    pos.reload()
  }
  const phase = phaseOf(v.m, v.subject.reading, now)
  const p = pct(v.m.yes, v.m.no)
  const isSol = v.m.kind === 'price'
  const label = isSol ? 'SOL' : v.token?.symbol ? '$' + v.token.symbol : '?'

  return (
    <div className="pt-8">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-text">
        <ArrowLeft size={14} /> Markets
      </Link>

      <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_380px] lg:gap-x-12 lg:gap-y-12">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <Reveal>
            <div className="flex flex-wrap items-center gap-3">
              <TokenAvatar icon={isSol ? SOL_ICON : v.token?.icon} label={label} size={44} />
              <div className="flex flex-col">
                <span className="text-sm font-medium">{isSol ? 'Solana' : (v.token?.name ?? label)}</span>
                <span className="text-xs text-muted">{KIND_LABEL[v.m.kind]}</span>
              </div>
              <span className="ml-auto">
                <PhasePill v={v} now={now} />
              </span>
            </div>
            <h1 className="mt-6 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-text md:text-[44px]">
              <Question v={v} className="[&>span]:text-accent" />
            </h1>
            <p className="mt-3 text-muted">
              {v.m.status === 'open' ? 'Deadline ' : 'Deadline was '}
              <span className="text-text">{when(v.m.deadline)}</span>
            </p>
          </Reveal>

          <Reveal delay={0.08} className="mt-10">
            <div className="flex items-end justify-between">
              <div>
                <div className="text-sm text-muted">YES</div>
                <Ticker value={p} format={(n) => n.toFixed(1) + '%'} mono={false} className="text-5xl font-semibold text-yes md:text-7xl" />
              </div>
              <div className="text-right">
                <div className="text-sm text-muted">NO</div>
                <Ticker value={100 - p} format={(n) => n.toFixed(1) + '%'} mono={false} className="text-5xl font-semibold text-no md:text-7xl" />
              </div>
            </div>
            <div className="mt-5">
              <OddsBar yes={v.m.yes} no={v.m.no} height={10} />
            </div>
            <div className="mt-3 flex justify-between text-sm">
              <span className="num text-muted">{sol(v.m.yes)} SOL</span>
              <span className="num text-muted">{sol(v.m.no)} SOL</span>
            </div>
          </Reveal>

          <Reveal delay={0.12} className="mt-10">
            <MarketCharts v={v} now={now} />
          </Reveal>

        </div>

        <div className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <Reveal delay={0.1}>
            <AnimatePresence mode="wait">
              <motion.div key={phase} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.3, ease }}>
                {phase === 'live' && <BetPanel v={v} positions={pos.data ?? []} onDone={refresh} />}
                {phase === 'settle' && <SettlePanel v={v} onDone={refresh} />}
                {phase === 'waiting' && <WaitingPanel v={v} now={now} />}
                {phase === 'settled' && <ClaimPanel v={v} positions={pos.data ?? []} onDone={refresh} />}
              </motion.div>
            </AnimatePresence>
            {phase !== 'settled' && (pos.data?.length ?? 0) > 0 && <MyStake v={v} positions={pos.data!} />}
          </Reveal>
        </div>

        <Reveal delay={0.14} className="lg:col-start-1 lg:row-start-2">
          <Facts v={v} now={now} />
        </Reveal>
      </div>
    </div>
  )
}

/* ---------- facts ---------- */

function Facts({ v, now }: { v: MarketView; now: number }) {
  const { m, subject } = v
  const dec = subject.decimals ?? v.token?.decimals ?? 0
  const rows: { k: string; v: React.ReactNode }[] = []
  if (m.kind === 'burn') {
    rows.push({ k: 'Supply now', v: subject.supply !== undefined ? units(subject.supply, dec) : '…' })
    rows.push({ k: 'YES if below', v: units(m.threshold, dec) })
  }
  if (m.kind === 'holds') {
    rows.push({ k: 'Balance now', v: subject.balance !== undefined ? units(subject.balance, dec) : '…' })
    rows.push({ k: 'Must keep', v: units(m.threshold, dec) })
  }
  if (m.kind === 'price') {
    rows.push({ k: 'SOL, last 10 min', v: subject.avg ? usd(subject.avg) : '…' })
    rows.push({ k: 'YES if average above', v: usd(tickToUsd(thresholdTick(m)), 4) })
    rows.push({ k: 'Averaged over', v: `10 min before ${when(m.deadline)}` })
  }
  if (m.kind === 'pump' || m.kind === 'dbc') {
    rows.push({ k: 'Venue', v: m.kind === 'pump' ? 'pump.fun' : 'Meteora' })
    rows.push({ k: 'Graduated', v: subject.graduated ? 'Yes' : 'Not yet' })
  }
  const open = m.status === 'open' && now < m.closes && subject.reading === 'wait'
  rows.push({ k: open ? 'Bets close in' : 'Bets', v: open ? timeLeft(m.closes, now) : 'Closed' })
  rows.push({
    k: 'Reads',
    v: (
      <a href={explorer(settleSubject(m).toBase58())} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-1 transition-colors hover:text-accent">
        {m.kind === 'price' ? 'Raydium SOL/USDC' : settleSubject(m).toBase58().slice(0, 6) + '…'}
        <ArrowUpRight size={12} />
      </a>
    ),
  })

  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3">
      {rows.map((r) => (
        <div key={r.k} className="flex flex-col gap-1">
          <span className="text-xs text-muted">{r.k}</span>
          <span className="num text-[15px]">{r.v}</span>
        </div>
      ))}
      <div className="col-span-full flex items-start gap-3 rounded-[16px] bg-surface p-4 text-sm text-muted ring-1 ring-line">
        <ShieldCheck size={20} weight="duotone" className="mt-0.5 shrink-0 text-accent" />
        <span>
          Winners split the losing pot, minus 2%. A winner never gets back less than they bet. If one side is empty, everyone is refunded.{' '}
          <a href="https://github.com/augustesirois/decide#what-is-proven" target="_blank" rel="noreferrer" className="text-text underline decoration-line-strong underline-offset-4 hover:decoration-accent">
            Proven in Lean
          </a>
        </span>
      </div>
    </div>
  )
}

/* ---------- panels ---------- */

const Panel = ({ children }: { children: React.ReactNode }) => (
  <div className="rounded-[16px] bg-surface p-5 shadow-[var(--shadow)] ring-1 ring-line">{children}</div>
)

function BetPanel({ v, positions, onDone }: { v: MarketView; positions: Position[]; onDone: () => void }) {
  const wallet = useWallet()
  const { run, busy } = useTx()
  const bal = useBalance()
  const [side, setSide] = useState<'yes' | 'no'>('yes')
  const [amount, setAmount] = useState('0.1')
  const [burst, setBurst] = useState(0)
  const lamports = parseSol(amount)
  const mine = positions[0]
  const already = mine ? (side === 'yes' ? mine.yes : mine.no) : 0n
  const back = lamports && lamports > 0n ? quote(v.m, side, lamports, already) : 0n
  const total = (lamports ?? 0n) + already
  const mult = total > 0n ? Number((back * 1000n) / total) / 1000 : 0
  const tooMuch = bal.data !== undefined && lamports !== null && lamports + 3_000_000n > bal.data
  const room = v.m.cap > v.m.yes + v.m.no ? v.m.cap - v.m.yes - v.m.no : 0n
  const tooSmall = lamports !== null && lamports > 0n && lamports < MIN_BET
  const overCap = lamports !== null && lamports > room
  const blocked = tooMuch || tooSmall || overCap

  const submit = async () => {
    if (!wallet.publicKey) return openWalletModal()
    if (!lamports || lamports <= 0n) return
    const ok = await run({
      label: 'Placing your bet',
      done: `Bet ${side.toUpperCase()} placed`,
      build: async () => {
        if (mine) return { ixs: [betIx(v.m, mine.address, wallet.publicKey!, side, lamports)] }
        const kp = Keypair.generate()
        return { ixs: [await newPositionIx(wallet.publicKey!, kp), betIx(v.m, kp.publicKey, wallet.publicKey!, side, lamports)], signers: [kp] }
      },
    })
    if (ok) {
      setBurst((b) => b + 1)
      onDone()
      bal.reload()
    }
  }

  return (
    <Panel>
      <div className="relative grid grid-cols-2 gap-1 rounded-[12px] bg-surface-2 p-1 ring-1 ring-line">
        {(['yes', 'no'] as const).map((s) => (
          <button key={s} onClick={() => setSide(s)} className="relative h-10 rounded-[9px] text-[15px] font-medium">
            {side === s && (
              <motion.span layoutId="side" className={`absolute inset-0 rounded-[9px] ${s === 'yes' ? 'btn-yes' : 'btn-no'}`} transition={spring} />
            )}
            <span className={`relative transition-colors ${side === s ? 'text-white' : 'text-muted hover:text-text'}`}>
              {s === 'yes' ? 'YES' : 'NO'}
            </span>
          </button>
        ))}
      </div>

      <label className="mt-5 block text-xs text-muted" htmlFor="amt">
        Amount
      </label>
      <div className="mt-2 flex items-center rounded-[12px] bg-surface px-4 ring-1 ring-line transition-shadow focus-within:ring-line-strong focus-within:shadow-[0_0_0_4px_rgb(0_0_0/0.04)]">
        <input
          id="amt"
          inputMode="decimal"
          value={amount}
          onChange={(e) => /^\d*\.?\d{0,9}$/.test(e.target.value) && setAmount(e.target.value)}
          className="num h-14 w-full bg-transparent text-2xl outline-none placeholder:text-dim"
          placeholder="0"
        />
        <span className="text-muted">SOL</span>
      </div>
      <div className="mt-2.5 flex gap-1.5">
        {['0.1', '0.5', '1', '5'].map((c) => (
          <motion.button
            key={c}
            whileTap={{ scale: 0.94 }}
            onClick={() => setAmount(c)}
            className={`num btn-white h-8 flex-1 rounded-[8px] text-xs ${amount === c ? 'border-text text-text' : 'text-muted hover:text-text'}`}
          >
            {c}
          </motion.button>
        ))}
      </div>

      <div className="mt-5 flex flex-col gap-2 text-sm">
        <Row k={`If ${side.toUpperCase()} wins`}>
          <Ticker value={Number(back) / 1e9} format={(n) => sol(BigInt(Math.round(n * 1e9)), 4) + ' SOL'} className="text-text" />
        </Row>
        <Row k="Multiplier">
          <Ticker value={mult} format={(n) => n.toFixed(2) + '×'} className={side === 'yes' ? 'text-yes' : 'text-no'} />
        </Row>
      </div>

      <div className="relative mt-5">
        <Button
          variant={side}
          className="w-full"
          onClick={submit}
          busy={busy}
          disabled={wallet.publicKey ? !lamports || lamports <= 0n || blocked : false}
        >
          {!wallet.publicKey
            ? 'Connect to bet'
            : tooSmall
              ? 'The smallest bet is 0.01 SOL'
              : overCap
                ? `This market has room for ${sol(room, 4)} SOL more`
                : tooMuch
                  ? 'Not enough SOL'
                  : `Bet ${side.toUpperCase()}`}
        </Button>
        <Burst key={burst} active={burst > 0} color={side === 'yes' ? 'var(--yes)' : 'var(--no)'} />
      </div>
      <p className="mt-3 text-center text-xs text-dim">
        The odds move as others bet. Payout is set when the market settles. A new position also locks about 0.0016 SOL of
        rent with your bet.
      </p>
    </Panel>
  )
}

function SettlePanel({ v, onDone }: { v: MarketView; onDone: () => void }) {
  const wallet = useWallet()
  const { run, busy } = useTx()
  const r = v.subject.reading
  const both = v.m.yes > 0n && v.m.no > 0n
  const result = !both ? 'refund' : r === 'yes' ? 'YES' : r === 'no' ? 'NO' : 'refund'
  const settle = async () => {
    if (!wallet.publicKey) return openWalletModal()
    const ok = await run({
      label: 'Settling',
      done: 'Market settled',
      build: async () => {
        // a price market names the two Raydium snapshots that bound its average, read fresh
        const a = v.m.kind === 'price' ? await connection.getAccountInfo(settleSubject(v.m)) : null
        const s = settleIx(v.m, settleSubject(v.m), a ? new Uint8Array(a.data) : undefined)
        return { ixs: result === 'refund' ? [s] : [s, sweepIx(v.m)] }
      },
    })
    if (ok) onDone()
  }
  return (
    <Panel>
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-accent text-on-accent">
          <Gavel size={20} weight="fill" />
        </span>
        <div>
          <p className="font-medium">The chain has an answer</p>
          <p className="text-sm text-muted">
            {result === 'refund' ? 'Everyone gets refunded.' : (
              <>
                <span className={result === 'YES' ? 'text-yes' : 'text-no'}>{result}</span> wins.
              </>
            )}
          </p>
        </div>
      </div>
      <Button className="mt-5 w-full" onClick={settle} busy={busy}>
        {wallet.publicKey ? 'Settle market' : 'Connect to settle'}
      </Button>
      <p className="mt-3 text-center text-xs text-dim">Anyone can settle. Then winners claim.</p>
    </Panel>
  )
}

function WaitingPanel({ v, now }: { v: MarketView; now: number }) {
  return (
    <Panel>
      <p className="font-medium">Betting is closed</p>
      <p className="mt-1 text-sm text-muted">
        {v.m.kind === 'price'
          ? now < v.m.deadline
            ? `SOL's 10-minute average is taken at the deadline, in ${timeLeft(v.m.deadline, now)}.`
            : `Waiting for Raydium's next snapshot after the deadline, usually under a minute. If the market isn't settled within about 40 minutes, the snapshots roll over and everyone can be refunded in ${timeLeft(v.m.deadline + GRACE, now)}.`
          : now < v.m.deadline
            ? `The result is read at the deadline, in ${timeLeft(v.m.deadline, now)}.`
            : `Waiting for the result. If none comes, everyone can be refunded in ${timeLeft(v.m.deadline + GRACE, now)}.`}
      </p>
    </Panel>
  )
}

function ClaimPanel({ v, positions, onDone }: { v: MarketView; positions: Position[]; onDone: () => void }) {
  const wallet = useWallet()
  const { run, busy } = useTx()
  const claimable = positions.filter((p) => !p.claimed && payoutOf(v.m, p) > 0n)
  const total = claimable.reduce((s, p) => s + payoutOf(v.m, p), 0n)
  const claimed = positions.filter((p) => p.claimed).reduce((s, p) => s + payoutOf(v.m, p), 0n)
  const won = v.m.status === 'yes' ? 'YES' : v.m.status === 'no' ? 'NO' : null

  const claim = async () => {
    if (!wallet.publicKey) return openWalletModal()
    const ok = await run({
      label: 'Claiming',
      done: `${sol(total, 4)} SOL claimed`,
      build: async () => ({ ixs: claimable.map((p) => claimIx(v.m, p.address, wallet.publicKey!)) }),
    })
    if (ok) onDone()
  }

  return (
    <Panel>
      <div className="flex items-center gap-3">
        <span className={`flex size-10 items-center justify-center rounded-full ${won === 'YES' ? 'bg-yes-soft text-yes' : won === 'NO' ? 'bg-no-soft text-no' : 'bg-surface-2 text-muted'}`}>
          <CheckCircle size={22} weight="fill" />
        </span>
        <div>
          <p className="font-medium">{won ? `${won} won` : 'Refunded'}</p>
          <p className="text-sm text-muted">{won ? 'Winners split the losing pot.' : 'Every bet comes back in full.'}</p>
        </div>
      </div>
      {!wallet.publicKey ? (
        <Button variant="ghost" className="mt-5 w-full" onClick={openWalletModal}>
          Connect to check
        </Button>
      ) : total > 0n ? (
        <>
          <div className="mt-5 flex items-baseline justify-between">
            <span className="text-sm text-muted">Yours to claim</span>
            <Ticker value={Number(total) / 1e9} format={(n) => sol(BigInt(Math.round(n * 1e9)), 4) + ' SOL'} className="text-2xl text-text" />
          </div>
          <Button className="mt-4 w-full" onClick={claim} busy={busy}>
            <Coins size={18} weight="fill" /> Claim
          </Button>
        </>
      ) : (
        <p className="mt-5 text-sm text-muted">{claimed > 0n ? `You claimed ${sol(claimed, 4)} SOL.` : positions.length ? 'Nothing to claim on this one.' : 'You had no bet here.'}</p>
      )}
    </Panel>
  )
}

function MyStake({ v, positions }: { v: MarketView; positions: Position[] }) {
  const yes = positions.reduce((s, p) => s + p.yes, 0n)
  const no = positions.reduce((s, p) => s + p.no, 0n)
  if (yes + no === 0n) return null
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-3 rounded-[16px] bg-surface p-5 ring-1 ring-line">
      <p className="text-xs text-muted">Your bet</p>
      <div className="mt-3 flex flex-col gap-2 text-sm">
        {yes > 0n && (
          <Row k={<span className="text-yes">YES</span>}>
            <span className="num">
              {sol(yes, 4)} SOL <span className="text-dim">to win {sol(payoutOf({ ...v.m, status: 'yes' }, { yes, no }), 4)}</span>
            </span>
          </Row>
        )}
        {no > 0n && (
          <Row k={<span className="text-no">NO</span>}>
            <span className="num">
              {sol(no, 4)} SOL <span className="text-dim">to win {sol(payoutOf({ ...v.m, status: 'no' }, { yes, no }), 4)}</span>
            </span>
          </Row>
        )}
      </div>
    </motion.div>
  )
}

const Row = ({ k, children }: { k: React.ReactNode; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4">
    <span className="text-muted">{k}</span>
    {children}
  </div>
)

/** A small burst of dots from the button when a bet lands. */
function Burst({ active, color }: { active: boolean; color: string }) {
  const dots = useRef(
    Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4
      const d = 50 + Math.random() * 50
      return { x: Math.cos(a) * d * 1.6, y: Math.sin(a) * d * 0.7, s: 3 + Math.random() * 4 }
    }),
  ).current
  if (!active) return null
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
      {dots.map((d, i) => (
        <motion.span
          key={i}
          className="absolute rounded-full"
          style={{ width: d.s, height: d.s, background: color }}
          initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
          animate={{ x: d.x, y: d.y, opacity: 0, scale: 0.4 }}
          transition={{ duration: 0.8, ease }}
        />
      ))}
    </div>
  )
}

function MarketSkeleton() {
  return (
    <div className="pt-8">
      <div className="skeleton h-4 w-20 rounded-full" />
      <div className="mt-6 grid gap-12 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-4">
          <div className="skeleton size-11 rounded-full" />
          <div className="skeleton h-10 w-4/5 rounded-full" />
          <div className="skeleton h-10 w-2/5 rounded-full" />
          <div className="skeleton mt-10 h-16 w-full rounded-[16px]" />
        </div>
        <div className="skeleton h-80 rounded-[16px]" />
      </div>
    </div>
  )
}

const usd = (x: number, digits = 2) => '$' + x.toLocaleString('en-US', { maximumFractionDigits: digits })
