import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Link } from 'wouter'
import { Plus } from '@phosphor-icons/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { canCreate, phaseOf, useMarkets, useNow, type MarketView } from '../lib/data'
import { CardSkeleton, MarketCard } from '../components/MarketCard'
import { Mark, Reveal, Ticker, ease, spring } from '../components/ui'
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
      <section className="grid items-end gap-10 pb-14 pt-14 md:grid-cols-[1.4fr_1fr] md:pt-20">
        <div>
          <Reveal>
            <h1 className="text-[40px] font-semibold leading-[1.02] tracking-[-0.035em] md:text-[64px]">
              Bet on what
              <br />
              <span className="text-muted">the chain will say.</span>
            </h1>
          </Reveal>
          <Reveal delay={0.08}>
            <p className="mt-5 max-w-md text-[17px] leading-relaxed text-muted">
              YES or NO on Solana tokens. Settled from on-chain data, with no house and no one to trust.
            </p>
          </Reveal>
        </div>
        <Reveal delay={0.16}>
          <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-[20px] bg-line ring-1 ring-line">
            <Stat label="Live markets" value={stats.live} fmt={(n) => Math.round(n).toString()} loading={!data} />
            <Stat label="SOL in play" value={Number(stats.pot) / 1e9} fmt={(n) => sol(BigInt(Math.round(n * 1e9)))} loading={!data} />
            <Stat label="SOL paid out" value={Number(stats.paid) / 1e9} fmt={(n) => sol(BigInt(Math.round(n * 1e9)))} loading={!data} />
          </dl>
        </Reveal>
      </section>

      <div className="mb-6 flex items-center gap-1">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className="relative rounded-full px-4 py-2 text-sm">
            {tab === t.id && <motion.span layoutId="tab-pill" className="absolute inset-0 rounded-full bg-surface ring-1 ring-line-strong" transition={spring} />}
            <span className={`relative flex items-center gap-2 transition-colors ${tab === t.id ? 'text-text' : 'text-muted hover:text-text'}`}>
              {t.label}
              {data && <span className="num text-xs text-dim">{groups[t.id].length}</span>}
            </span>
          </button>
        ))}
      </div>

      {error && !data && <p className="py-16 text-center text-sm text-muted">Couldn’t reach Solana. Retrying.</p>}

      {!data && !error && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      )}

      {data && list.length === 0 && <Empty tab={tab} />}

      {data && list.length > 0 && (
        <motion.div layout className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((v, i) => (
            <MarketCard key={v.m.address.toBase58()} v={v} now={now} index={i} />
          ))}
        </motion.div>
      )}
    </>
  )
}

function Stat({ label, value, fmt, loading }: { label: string; value: number; fmt: (n: number) => string; loading: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 bg-surface p-4 sm:p-5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-xl font-medium tracking-tight sm:text-2xl">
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
      className="flex flex-col items-center gap-4 rounded-[20px] border border-dashed border-line-strong px-6 py-20 text-center"
    >
      <motion.div animate={{ rotate: [0, 180, 360] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}>
        <Mark size={36} />
      </motion.div>
      <div>
        <p className="font-medium">{tab === 'live' ? 'No live markets yet' : tab === 'settle' ? 'Nothing waiting to settle' : 'Nothing settled yet'}</p>
        <p className="mt-1 text-sm text-muted">{tab === 'live' ? 'New markets show up here.' : 'Settled markets show up here.'}</p>
      </div>
      {tab === 'live' && canCreate(publicKey) && (
        <Link href="/new" className="mt-2 inline-flex h-11 items-center gap-1.5 rounded-full bg-accent px-5 text-[15px] font-medium text-on-accent transition-[filter] hover:brightness-105">
          <Plus size={16} weight="bold" /> New market
        </Link>
      )}
    </motion.div>
  )
}
