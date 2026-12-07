import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Link } from 'wouter'
import { ArrowDown, ArrowUpRight, Plus } from '@phosphor-icons/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { canCreate, phaseOf, useMarkets, useNow, type MarketView } from '../lib/data'
import { MarketRow, RowSkeleton } from '../components/MarketCard'
import { Button, Mark, Reveal, Ticker, ease, spring } from '../components/ui'
import { sol } from '../lib/format'

type Tab = 'live' | 'settle' | 'done'
const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'settle', label: 'To settle' },
  { id: 'done', label: 'Settled' },
]

function tabOf(v: MarketView, now: number): Tab {
  const p = phaseOf(v.m, v.subject.reading, now)
  return p === 'live' ? 'live' : p === 'settled' ? 'done' : 'settle'
}

export function Home() {
  const { data, error } = useMarkets()
  const now = useNow(1000)
  const [tab, setTab] = useState<Tab>('live')

  const groups = useMemo(() => {
    const g: Record<Tab, MarketView[]> = { live: [], settle: [], done: [] }
    for (const v of data ?? []) g[tabOf(v, now)].push(v)
    return g
    // regroup each 5 s, not each tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, Math.floor(now / 5)])

  const stats = useMemo(() => {
    const all = data ?? []
    return {
      live: groups.live.length,
      pot: all.reduce((s, v) => s + (v.m.status === 'open' ? v.m.yes + v.m.no : 0n), 0n),
      paid: all.reduce((s, v) => s + v.m.paid, 0n),
    }
  }, [data, groups])

  const list = groups[tab]

  return (
    <>
      <section className="flex flex-col items-center pb-16 pt-16 text-center md:pb-20 md:pt-24">
        <Reveal>
          <a
            href="https://github.com/augustesirois/decide"
            target="_blank"
            rel="noreferrer"
            className="btn-white mb-7 inline-flex h-8 items-center gap-2 rounded-full pl-1.5 pr-3 text-[13px] text-muted transition-colors hover:text-text"
          >
            <span className="rounded-full bg-text px-2 py-0.5 text-[11px] font-medium text-white">Lean 4</span>
            Written in Lean, runs on Solana
            <ArrowUpRight size={12} />
          </a>
        </Reveal>
        <Reveal delay={0.04}>
          <h1 className="text-[40px] font-semibold leading-[1.04] tracking-[-0.04em] md:text-[68px]">
            <span className="block text-balance">Bet on Solana tokens.</span>
            <span className="block text-balance">Payouts proven in Lean.</span>
          </h1>
        </Reveal>
        <Reveal delay={0.1}>
          <p className="mx-auto mt-5 max-w-lg text-balance text-[17px] leading-relaxed text-muted">
            YES or NO markets settled from on-chain data. No house, no resolver, and the math that pays winners is proven
            correct.
          </p>
        </Reveal>
        <Reveal delay={0.14} className="mt-8 flex flex-wrap justify-center gap-3">
          <Button onClick={() => document.getElementById('markets')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="px-7">
            Explore markets <ArrowDown size={16} weight="bold" />
          </Button>
          <a
            href="https://github.com/augustesirois/decide#what-is-proven"
            target="_blank"
            rel="noreferrer"
            className="btn-white inline-flex h-11 items-center gap-2 rounded-[12px] px-6 text-[15px] font-medium"
          >
            How it’s proven <ArrowUpRight size={16} />
          </a>
        </Reveal>
        <Reveal delay={0.2}>
          <dl className="mt-14 flex items-start justify-center divide-x divide-line">
            <Stat label="Live markets" value={stats.live} fmt={(n) => Math.round(n).toString()} loading={!data} />
            <Stat label="SOL in play" value={Number(stats.pot) / 1e9} fmt={(n) => sol(BigInt(Math.round(n * 1e9)))} loading={!data} />
            <Stat label="SOL paid out" value={Number(stats.paid) / 1e9} fmt={(n) => sol(BigInt(Math.round(n * 1e9)))} loading={!data} />
          </dl>
        </Reveal>
      </section>

      <Reveal delay={0.1}>
        <section id="markets" className="card scroll-mt-24 overflow-hidden rounded-[16px]">
          <div className="flex flex-wrap items-end justify-between gap-4 px-4 pb-4 pt-5 sm:px-5">
            <div>
              <h2 className="text-xl font-medium tracking-[-0.01em]">Markets</h2>
              <p className="mt-0.5 text-sm text-muted">Settled by the chain, paid out by the program</p>
            </div>
            <div className="flex items-center gap-1">
              {TABS.map((t) => (
                <button key={t.id} onClick={() => setTab(t.id)} className="relative rounded-full px-3 py-1.5 text-sm">
                  {tab === t.id && <motion.span layoutId="tab-pill" className="absolute inset-0 rounded-full bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-line-strong" transition={spring} />}
                  <span className={`relative flex items-center gap-1.5 transition-colors ${tab === t.id ? 'text-text' : 'text-dim hover:text-text'}`}>
                    {t.label}
                    {data && groups[t.id].length > 0 && <span className="num text-xs text-dim">{groups[t.id].length}</span>}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="hidden grid-cols-[minmax(0,1fr)_170px_100px_130px_64px] gap-x-4 border-t border-line px-5 py-2.5 text-xs text-dim md:grid">
            <span>Market</span>
            <span>Odds</span>
            <span className="text-right">Pot</span>
            <span className="text-right">Status</span>
            <span />
          </div>
          <div className="border-t border-line">
            {error && !data && <p className="py-16 text-center text-sm text-muted">Couldn’t reach Solana. Retrying.</p>}
            {!data && !error && Array.from({ length: 5 }, (_, i) => <RowSkeleton key={i} />)}
            {data && list.length === 0 && <Empty tab={tab} />}
            {data && list.map((v, i) => <MarketRow key={v.m.address.toBase58()} v={v} now={now} index={i} />)}
          </div>
        </section>
      </Reveal>
    </>
  )
}

function Stat({ label, value, fmt, loading }: { label: string; value: number; fmt: (n: number) => string; loading: boolean }) {
  return (
    <div className="flex min-w-[104px] flex-col-reverse gap-1 px-5 sm:min-w-[150px] sm:px-8">
      <dt className="text-xs text-muted sm:text-sm">{label}</dt>
      <dd className="text-2xl font-medium tracking-[-0.03em] sm:text-[32px]">
        {loading ? <span className="skeleton inline-block h-6 w-12 rounded-full align-middle" /> : <Ticker value={value} format={fmt} />}
      </dd>
    </div>
  )
}

function Empty({ tab }: { tab: Tab }) {
  const { publicKey } = useWallet()
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.5, ease }}
      className="flex flex-col items-center gap-4 px-6 py-20 text-center"
    >
      <motion.div animate={{ rotate: [0, 180, 360] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}>
        <Mark size={36} />
      </motion.div>
      <div>
        <p className="font-medium">{tab === 'live' ? 'No live markets yet' : tab === 'settle' ? 'Nothing waiting to settle' : 'Nothing settled yet'}</p>
        <p className="mt-1 text-sm text-muted">{tab === 'live' ? 'New markets show up here.' : 'Settled markets show up here.'}</p>
      </div>
      {tab === 'live' && canCreate(publicKey) && (
        <Link href="/new" className="btn-ink mt-2 inline-flex h-11 items-center gap-1.5 rounded-[12px] px-5 text-[15px] font-medium">
          <Plus size={16} weight="bold" /> New market
        </Link>
      )}
    </motion.div>
  )
}
