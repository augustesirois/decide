import { Coins, Wallet } from '@phosphor-icons/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { motion } from 'motion/react'
import { Link } from 'wouter'
import { claimIx, fetchAccounts, decodeMarket, payoutOf, quote, type Market, type Position } from '../lib/chain'
import { usePoll, useNow, phaseOf, type MarketView } from '../lib/data'
import { fetchPositions, resolveSubject } from '../lib/chain'
import { tokenInfo } from '../lib/tokens'
import { sol } from '../lib/format'
import { Button, Reveal, Ticker, TokenAvatar, spring } from '../components/ui'
import { PhasePill, Question } from '../components/MarketCard'
import { useTx } from '../components/TxIsland'
import { openWalletModal } from '../components/Wallet'

interface Row {
  v: MarketView
  positions: Position[]
}

export function Portfolio() {
  const { publicKey } = useWallet()
  const { run, busy } = useTx()
  const now = useNow(1000)
  const { data, reload } = usePoll(async (): Promise<Row[]> => {
    if (!publicKey) return []
    const pos = await fetchPositions(publicKey)
    const keys = [...new Map(pos.map((p) => [p.market.toBase58(), p.market])).values()]
    const accs = await fetchAccounts(keys)
    const markets = keys.map((k, i) => (accs[i] ? decodeMarket(k, accs[i]!) : null)).filter((m): m is Market => !!m)
    const subs = await fetchAccounts(markets.map((m) => m.subject))
    const rows = await Promise.all(
      markets.map(async (m, i) => {
        const subject = await resolveSubject(m, m.kind === 'price' ? null : subs[i])
        const token = subject.mint ? await tokenInfo(subject.mint.toBase58()) : null
        return { v: { m, subject, token }, positions: pos.filter((p) => p.market.equals(m.address)) }
      }),
    )
    return rows.sort((a, b) => b.v.m.deadline - a.v.m.deadline)
  }, [publicKey?.toBase58()], 15_000)

  if (!publicKey)
    return (
      <div className="flex flex-col items-center gap-4 py-32 text-center">
        <Wallet size={36} weight="duotone" className="text-accent" />
        <p className="font-medium">Connect to see your bets</p>
        <Button onClick={openWalletModal}>Connect</Button>
      </div>
    )

  const claimable = (data ?? []).flatMap((r) => r.positions.filter((p) => !p.claimed && payoutOf(r.v.m, p) > 0n).map((p) => ({ m: r.v.m, p })))
  const total = claimable.reduce((s, c) => s + payoutOf(c.m, c.p), 0n)
  const staked = (data ?? []).filter((r) => r.v.m.status === 'open').reduce((s, r) => s + r.positions.reduce((x, p) => x + p.yes + p.no, 0n), 0n)

  const claimAll = async () => {
    const ok = await run({
      label: 'Claiming',
      done: `${sol(total, 4)} SOL claimed`,
      build: async () => ({ ixs: claimable.slice(0, 8).map((c) => claimIx(c.m, c.p.address, publicKey)) }),
    })
    if (ok) reload()
  }

  return (
    <div className="pt-12">
      <Reveal>
        <h1 className="text-[34px] font-semibold tracking-[-0.03em] md:text-[44px]">Portfolio</h1>
      </Reveal>
      <Reveal delay={0.06} className="mt-8 grid gap-px overflow-hidden rounded-[20px] bg-line ring-1 ring-line sm:grid-cols-[1fr_1fr_auto]">
        <div className="bg-surface p-5">
          <p className="text-xs text-muted">In open markets</p>
          <Ticker value={Number(staked) / 1e9} format={(n) => sol(BigInt(Math.round(n * 1e9)), 4) + ' SOL'} className="mt-1.5 block text-2xl" />
        </div>
        <div className="bg-surface p-5">
          <p className="text-xs text-muted">Ready to claim</p>
          <Ticker value={Number(total) / 1e9} format={(n) => sol(BigInt(Math.round(n * 1e9)), 4) + ' SOL'} className="mt-1.5 block text-2xl text-accent" />
        </div>
        <div className="flex items-center bg-surface p-5">
          <Button onClick={claimAll} busy={busy} disabled={total === 0n} className="w-full sm:w-auto">
            <Coins size={18} weight="fill" /> Claim all
          </Button>
        </div>
      </Reveal>

      <div className="mt-10 flex flex-col gap-2">
        {!data &&
          Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton h-20 rounded-[20px]" />)}
        {data && data.length === 0 && (
          <div className="rounded-[20px] border border-dashed border-line-strong py-16 text-center">
            <p className="font-medium">No bets yet</p>
            <Link href="/" className="mt-1 inline-block text-sm text-muted underline underline-offset-4 hover:text-text">
              Browse markets
            </Link>
          </div>
        )}
        {data?.map((r, i) => {
          const yes = r.positions.reduce((s, p) => s + p.yes, 0n)
          const no = r.positions.reduce((s, p) => s + p.no, 0n)
          const phase = phaseOf(r.v.m, r.v.subject.reading, now)
          const out = r.v.m.status === 'open' ? null : r.positions.reduce((s, p) => s + payoutOf(r.v.m, p), 0n)
          const label = r.v.token?.symbol ? '$' + r.v.token.symbol : '?'
          return (
            <motion.div key={r.v.m.address.toBase58()} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.04 }}>
              <Link
                href={`/m/${r.v.m.address.toBase58()}`}
                className="flex flex-wrap items-center gap-4 rounded-[20px] bg-surface p-4 ring-1 ring-line transition-colors hover:ring-line-strong sm:flex-nowrap"
              >
                <TokenAvatar icon={r.v.token?.icon} label={label} size={36} />
                <Question v={r.v} className="min-w-0 flex-1 truncate text-[15px] text-muted" />
                <span className="num text-sm">
                  {yes > 0n && <span className="text-yes">{sol(yes, 3)} YES </span>}
                  {no > 0n && <span className="text-no">{sol(no, 3)} NO</span>}
                </span>
                <span className="num w-28 text-right text-sm text-muted">
                  {out !== null
                    ? out > 0n
                      ? `+${sol(out, 4)}`
                      : 'Lost'
                    : phase === 'live'
                      ? `to win ${sol(yes > no ? quote(r.v.m, 'yes', 0n, yes) : quote(r.v.m, 'no', 0n, no), 3)}`
                      : ''}
                </span>
                <PhasePill v={r.v} now={now} />
              </Link>
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}
