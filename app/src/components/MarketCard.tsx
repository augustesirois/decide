import { motion, useReducedMotion } from 'motion/react'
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

export const SOL_ICON = 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png'

/** One market as a row of the markets table. Stacks on small screens. */
export function MarketRow({ v, now, index }: { v: MarketView; now: number; index: number }) {
  const reduce = useReducedMotion()
  const p = Math.round(pct(v.m.yes, v.m.no))
  const label = v.token?.symbol ? '$' + v.token.symbol : v.m.kind === 'price' ? 'SOL' : '?'
  const icon = v.m.kind === 'price' ? SOL_ICON : v.token?.icon
  const phase = phaseOf(v.m, v.subject.reading, now)
  const cta = phase === 'live' ? 'Bet' : phase === 'settle' ? 'Settle' : 'View'

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay: Math.min(index, 10) * 0.035 }}
      className="border-t border-line first:border-t-0"
    >
      <Link
        href={`/m/${v.m.address.toBase58()}`}
        className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors hover:bg-surface-2/60 sm:px-5 md:grid-cols-[minmax(0,1fr)_170px_100px_130px_64px]"
      >
        <div className="flex min-w-0 items-center gap-3">
          <TokenAvatar icon={icon} label={label} size={36} />
          <div className="min-w-0">
            <Question v={v} className="block truncate text-[15px] text-text" />
            <span className="mt-0.5 block text-xs text-dim">{KIND_LABEL[v.m.kind]}</span>
          </div>
        </div>
        <span className="btn-white inline-flex h-8 w-16 items-center justify-center rounded-[8px] text-sm md:order-last">{cta}</span>
        <div className="col-span-2 flex flex-col gap-1.5 md:col-span-1">
          <div className="flex justify-between text-xs">
            <span className="num text-yes">YES {p}%</span>
            <span className="num text-no">{100 - p}% NO</span>
          </div>
          <OddsBar yes={v.m.yes} no={v.m.no} height={4} />
        </div>
        <span className="num text-sm text-muted md:text-right md:text-text">{sol(v.m.yes + v.m.no)} SOL</span>
        <span className="justify-self-end md:justify-self-end">
          <PhasePill v={v} now={now} />
        </span>
      </Link>
    </motion.div>
  )
}

export function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 border-t border-line px-5 py-4 first:border-t-0">
      <div className="skeleton size-9 rounded-full" />
      <div className="flex flex-1 flex-col gap-2">
        <div className="skeleton h-3.5 w-3/5 rounded-full" />
        <div className="skeleton h-3 w-24 rounded-full" />
      </div>
      <div className="skeleton hidden h-1 w-40 rounded-full md:block" />
      <div className="skeleton h-8 w-14 rounded-[8px]" />
    </div>
  )
}
