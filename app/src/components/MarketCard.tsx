import { motion, useMotionTemplate, useMotionValue, useReducedMotion } from 'motion/react'
import { Link } from 'wouter'
import type { MarketView, Phase } from '../lib/data'
import { phaseOf, question } from '../lib/data'
import { sol, timeLeft } from '../lib/format'
import { OddsBar, Pill, TokenAvatar, spring } from './ui'
import type { Kind } from '../lib/chain'

export const KIND_LABEL: Record<Kind, string> = {
  burn: 'Supply burn',
  holds: 'Diamond hands',
  pump: 'Graduation',
  dbc: 'Graduation',
  price: 'SOL price',
}

export function pct(yes: bigint, no: bigint): number {
  const t = yes + no
  return t === 0n ? 50 : Number((yes * 1000n) / t) / 10
}

export function PhasePill({ v, now }: { v: MarketView; now: number }) {
  const phase: Phase = phaseOf(v.m, v.subject.reading, now)
  if (phase === 'live') return <Pill>{timeLeft(v.m.closes, now)}</Pill>
  if (phase === 'settle') return <Pill tone="accent">Ready to settle</Pill>
  if (phase === 'waiting') return <Pill>Awaiting result</Pill>
  if (v.m.status === 'yes') return <Pill tone="yes">YES won</Pill>
  if (v.m.status === 'no') return <Pill tone="no">NO won</Pill>
  return <Pill>Refunded</Pill>
}

export function Question({ v, className = '' }: { v: MarketView; className?: string }) {
  const q = question(v)
  return (
    <span className={className}>
      {q.before} {q.ticker && <span className="font-semibold text-text">{q.ticker}</span>}
      {q.after === '?' ? '?' : ' ' + q.after}
    </span>
  )
}

export function MarketCard({ v, now, index }: { v: MarketView; now: number; index: number }) {
  const reduce = useReducedMotion()
  const x = useMotionValue(-200)
  const y = useMotionValue(-200)
  const glow = useMotionTemplate`radial-gradient(240px circle at ${x}px ${y}px, rgb(214 243 107 / 0.10), transparent 70%)`
  const p = pct(v.m.yes, v.m.no)
  const label = v.token?.symbol ? '$' + v.token.symbol : v.m.kind === 'price' ? 'SOL' : '?'
  const icon = v.m.kind === 'price' ? 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png' : v.token?.icon

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay: Math.min(index, 8) * 0.04 }}
      whileHover={reduce ? undefined : { y: -3 }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        x.set(e.clientX - r.left)
        y.set(e.clientY - r.top)
      }}
      onPointerLeave={() => {
        x.set(-200)
        y.set(-200)
      }}
      className="group relative"
    >
      <Link
        href={`/m/${v.m.address.toBase58()}`}
        className="relative flex h-full flex-col gap-5 overflow-hidden rounded-[20px] bg-surface p-5 shadow-[var(--shadow)] ring-1 ring-line transition-[box-shadow] duration-300 group-hover:ring-line-strong"
      >
        <motion.span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: glow }} />
        <div className="relative flex items-center gap-3">
          <TokenAvatar icon={icon} label={label} size={36} />
          <span className="text-xs text-muted">{KIND_LABEL[v.m.kind]}</span>
          <span className="ml-auto">
            <PhasePill v={v} now={now} />
          </span>
        </div>
        <Question v={v} className="relative min-h-[3.25rem] text-[17px] leading-snug text-muted" />
        <div className="relative mt-auto flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between text-sm">
            <span className="num text-yes">YES {Math.round(p)}%</span>
            <span className="num text-no">{100 - Math.round(p)}% NO</span>
          </div>
          <OddsBar yes={v.m.yes} no={v.m.no} />
          <div className="flex items-center justify-between pt-1 text-xs text-dim">
            <span className="num">{sol(v.m.yes + v.m.no)} SOL in the pot</span>
          </div>
        </div>
      </Link>
    </motion.div>
  )
}

export function CardSkeleton() {
  return (
    <div className="flex flex-col gap-5 rounded-[20px] bg-surface p-5 ring-1 ring-line">
      <div className="flex items-center gap-3">
        <div className="skeleton size-9 rounded-full" />
        <div className="skeleton h-3 w-20 rounded-full" />
      </div>
      <div className="flex flex-col gap-2">
        <div className="skeleton h-4 w-4/5 rounded-full" />
        <div className="skeleton h-4 w-1/2 rounded-full" />
      </div>
      <div className="skeleton mt-4 h-1.5 w-full rounded-full" />
    </div>
  )
}
