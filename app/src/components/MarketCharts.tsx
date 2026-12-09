import { motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { fetchPotHistory, demoPotHistory, type PotPoint } from '../lib/history'
import { fetchSolPrices, type Range } from '../lib/prices'
import { DEMO, usePoll, type MarketView } from '../lib/data'
import { thresholdTick, tickToUsd } from '../lib/chain'
import { sol, when } from '../lib/format'
import { LineChart, type Pt } from './Chart'
import { spring } from './ui'

const yesPct = (yes: bigint, no: bigint) => (yes + no === 0n ? 50 : Number((yes * 10000n) / (yes + no)) / 100)
const usd = (v: number) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The market's charts: YES odds after each bet (every market), and SOL's price against the target (price markets). */
export function MarketCharts({ v, now }: { v: MarketView; now: number }) {
  const isPrice = v.m.kind === 'price'
  const [tab, setTab] = useState<'odds' | 'price'>(isPrice ? 'price' : 'odds')
  const [range, setRange] = useState<Range>('1D')
  const addr = v.m.address.toBase58()

  const hist = usePoll(
    async (): Promise<PotPoint[]> => (DEMO ? demoPotHistory(v.m.address.toBytes()[0], v.m.yes, v.m.no, Math.floor(Date.now() / 1000) - 600) : fetchPotHistory(v.m.address)),
    [addr],
    60_000,
  )
  // A new bet moved the pots: read the new transactions.
  const { reload } = hist
  useEffect(() => {
    reload()
  }, [v.m.yes, v.m.no, reload])

  const prices = usePoll(async () => (tab === 'price' ? fetchSolPrices(range) : null), [tab, range], 60_000)

  // Odds change only when someone bets: one point per bet, held until "now" (or until bets closed).
  const tick = Math.floor(now / 30) * 30
  const odds = useMemo(() => {
    const h = hist.data ?? []
    const pts: Pt[] = h.map((p) => ({ t: p.t, v: yesPct(p.yes, p.no) }))
    const pots = h.map((p) => p.yes + p.no)
    const end = v.m.status === 'open' ? Math.min(tick, v.m.closes) : (h[h.length - 1]?.t ?? 0)
    if (h.length && end > h[h.length - 1].t) {
      pts.push({ t: end, v: yesPct(v.m.yes, v.m.no) })
      pots.push(v.m.yes + v.m.no)
    }
    return { pts, pots }
  }, [hist.data, tick, v.m.status, v.m.closes, v.m.yes, v.m.no])

  const target = tickToUsd(thresholdTick(v.m))

  return (
    <div className="card rounded-[16px] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {isPrice ? (
          <Toggle
            id="chart-tab"
            value={tab}
            set={setTab}
            options={[
              { id: 'price', label: 'SOL price' },
              { id: 'odds', label: 'Odds' },
            ]}
          />
        ) : (
          <h3 className="text-[15px] font-medium">YES odds</h3>
        )}
        {tab === 'price' && (
          <Toggle
            id="chart-range"
            value={range}
            set={setRange}
            options={(['1D', '1W', '1M'] as const).map((r) => ({ id: r, label: r }))}
          />
        )}
      </div>
      <p className="mt-1.5 text-sm text-muted">
        {tab === 'odds'
          ? 'After each bet, read from the market’s transactions.'
          : `SOL’s average on Raydium over the 10 minutes before ${when(v.m.deadline)} decides. Chart from CoinGecko.`}
      </p>

      <div className="mt-5">
        {tab === 'odds' ? (
          hist.error && !hist.data ? (
            <Note>Couldn’t load the bet history. Retrying.</Note>
          ) : !hist.data ? (
            <div className="skeleton h-[220px] rounded-[12px]" />
          ) : odds.pts.length < 2 ? (
            <Note>{v.m.yes + v.m.no === 0n ? 'No bets yet. The line starts with the first one.' : 'One bet so far. The line starts with the next one.'}</Note>
          ) : (
            <LineChart
              data={odds.pts}
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              step
              format={(n) => `${Math.round(n)}%`}
              tip={(n) => `${Math.round(n)}% YES`}
              detail={(i) => `${100 - Math.round(odds.pts[i].v)}% NO · ${sol(odds.pots[i])} SOL pot`}
              label="YES odds over time"
              drawKey={addr}
            />
          )
        ) : prices.error && !prices.data ? (
          <Note>No price data right now. Retrying.</Note>
        ) : !prices.data ? (
          <div className="skeleton h-[220px] rounded-[12px]" />
        ) : (
          <LineChart
            data={prices.data}
            format={usd}
            refLine={{ v: target, label: `YES above ${usd(target)}` }}
            label={`SOL price, ${range}`}
            drawKey={range}
          />
        )}
      </div>
    </div>
  )
}

function Note({ children }: { children: React.ReactNode }) {
  return <div className="flex h-[220px] items-center justify-center rounded-[12px] bg-surface-2 px-6 text-center text-sm text-muted">{children}</div>
}

function Toggle<T extends string>({ id, value, set, options }: { id: string; value: T; set: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <div className="flex items-center gap-1">
      {options.map((o) => (
        <button key={o.id} onClick={() => set(o.id)} className="relative rounded-full px-3 py-1.5 text-sm">
          {value === o.id && (
            <motion.span layoutId={id} className="absolute inset-0 rounded-full bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-line-strong" transition={spring} />
          )}
          <span className={`relative transition-colors ${value === o.id ? 'text-text' : 'text-dim hover:text-text'}`}>{o.label}</span>
        </button>
      ))}
    </div>
  )
}
