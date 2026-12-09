import { Fire, HandFist, RocketLaunch, ChartLineUp, CheckCircle, WarningCircle, LockSimple } from '@phosphor-icons/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { Keypair, PublicKey } from '@solana/web3.js'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import {
  MIN_BET,
  MIN_GAP,
  PUMP,
  RAYDIUM_OBS,
  AVG_WINDOW,
  MAX_TICK,
  recentAverage,
  tickToUsd,
  usdToTick,
  ata,
  decodeObs,
  betIx,
  connection,
  createMarketIxs,
  findDbcPool,
  newPositionIx,
  pumpCurve,
  type CreateArgs,
  type Kind,
} from '../lib/chain'
import { tokenInfo, type TokenInfo } from '../lib/tokens'
import { compact, parseSol, short, when } from '../lib/format'
import { Button, Dots, OddsBar, TokenAvatar, ease, spring } from '../components/ui'
import { useTx } from '../components/TxIsland'
import { canCreate } from '../lib/data'
import { openWalletModal } from '../components/Wallet'

type UiKind = 'burn' | 'holds' | 'grad' | 'price'

const KINDS: { id: UiKind; title: string; hint: string; icon: React.ReactNode; soon?: boolean }[] = [
  { id: 'burn', title: 'Supply burn', hint: 'Supply drops below a number', icon: <Fire size={20} weight="duotone" /> },
  { id: 'holds', title: 'Diamond hands', hint: 'A wallet keeps its bag', icon: <HandFist size={20} weight="duotone" /> },
  { id: 'grad', title: 'Graduation', hint: 'Bonding curve completes', icon: <RocketLaunch size={20} weight="duotone" /> },
  { id: 'price', title: 'SOL price', hint: 'SOL ends above a price', icon: <ChartLineUp size={20} weight="duotone" /> },
]

const SPANS = [
  { label: '1h', s: 3600 },
  { label: '24h', s: 86400 },
  { label: '3d', s: 3 * 86400 },
  { label: '7d', s: 7 * 86400 },
  { label: '30d', s: 30 * 86400 },
]

interface Resolved {
  mint: PublicKey
  info: TokenInfo | null
  decimals: number
  supply: bigint
  tokenProgram: PublicKey
  mintable: boolean
  venue?: { kind: 'pump' | 'dbc'; account: PublicKey; bump?: number; done: boolean }
}

function parseUnits(s: string, decimals: number): bigint | null {
  const t = s.replace(/,/g, '').trim()
  const m = t.match(/^(\d*)\.?(\d*)$/)
  if (!m || t === '' || t === '.') return null
  const [i, f = ''] = t.split('.')
  return BigInt(i || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0')
}

function parseAmount(s: string, decimals: number): bigint | null {
  const t = s.replace(/,/g, '').trim().toUpperCase()
  const k = t.endsWith('K') ? 1e3 : t.endsWith('M') ? 1e6 : t.endsWith('B') ? 1e9 : 1
  if (k === 1) return parseUnits(t, decimals)
  const n = Number(t.slice(0, -1))
  if (!isFinite(n) || n < 0) return null
  return parseUnits(String(Math.round(n * k)), decimals)
}

export function Create() {
  const wallet = useWallet()
  const { run, busy } = useTx()
  const [, go] = useLocation()
  const [kind, setKind] = useState<UiKind>('burn')
  const [mintText, setMintText] = useState('')
  const [res, setRes] = useState<Resolved | null>(null)
  const [resErr, setResErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [walletText, setWalletText] = useState('')
  const [bal, setBal] = useState<bigint | null>(null)
  const [amountText, setAmountText] = useState('')
  const [span, setSpan] = useState(86400)
  const [side, setSide] = useState<'yes' | 'no'>('yes')
  // The opener doesn't bet by default: whoever opens a market shouldn't hold a side unless they choose to.
  const [stake, setStake] = useState('0')
  const [capText, setCapText] = useState('25')
  const [spot, setSpot] = useState<number | null>(null)
  const [priceText, setPriceText] = useState('')

  // SOL's 10-minute average now, from the same Raydium snapshots the market settles from.
  useEffect(() => {
    if (kind !== 'price') return
    connection.getAccountInfo(RAYDIUM_OBS).then((a) => {
      const n = recentAverage(decodeObs(a ? new Uint8Array(a.data) : undefined))
      if (n === null) return
      setSpot(n)
      setPriceText((t) => t || String(Math.round(n)))
    })
  }, [kind])

  // Resolve the token whenever a full address is pasted.
  useEffect(() => {
    setRes(null)
    setResErr(null)
    let mint: PublicKey
    try {
      mint = new PublicKey(mintText.trim())
    } catch {
      return
    }
    let off = false
    setLoading(true)
    ;(async () => {
      const a = await connection.getAccountInfo(mint)
      if (!a || a.data.length < 82 || a.data[45] !== 1) throw new Error('Not a token mint')
      const d = new Uint8Array(a.data)
      const dv = new DataView(d.buffer)
      const r: Resolved = {
        mint,
        info: await tokenInfo(mint.toBase58()),
        decimals: d[44],
        supply: dv.getBigUint64(36, true),
        tokenProgram: a.owner,
        mintable: dv.getUint32(0, true) !== 0,
      }
      const [curve, bump] = pumpCurve(mint)
      const c = await connection.getAccountInfo(curve)
      if (c && c.owner.equals(PUMP)) r.venue = { kind: 'pump', account: curve, bump, done: c.data[48] !== 0 }
      else {
        const pool = await findDbcPool(mint).catch(() => null)
        if (pool) {
          const p = await connection.getAccountInfo(pool)
          r.venue = { kind: 'dbc', account: pool, done: !!p && p.data[308] >= 1 }
        }
      }
      if (!off) setRes(r)
    })()
      .catch((e) => !off && setResErr(e instanceof Error ? e.message : String(e)))
      .finally(() => !off && setLoading(false))
    return () => {
      off = true
    }
  }, [mintText])

  // Holds: the wallet's balance of this token.
  const walletKey = useMemo(() => {
    try {
      return new PublicKey(walletText.trim())
    } catch {
      return null
    }
  }, [walletText])
  useEffect(() => {
    setBal(null)
    if (!res || !walletKey) return
    const [a] = ata(walletKey, res.tokenProgram, res.mint)
    connection.getAccountInfo(a).then((x) => setBal(x && x.data.length >= 165 ? new DataView(new Uint8Array(x.data).buffer).getBigUint64(64, true) : 0n))
  }, [res, walletKey])

  // Sensible defaults once the token is known.
  useEffect(() => {
    if (!res) return
    // a 5% burn by default: a threshold one holder can cross cheaply makes the market theirs to decide
    if (kind === 'burn') setAmountText(compact(Number((res.supply * 95n) / 100n) / 10 ** res.decimals).toString())
  }, [res, kind])
  useEffect(() => {
    if (res && kind === 'holds' && bal !== null && bal > 0n) setAmountText(compact(Number(bal) / 10 ** res.decimals))
  }, [bal, res, kind])

  // a price market stores the Raydium tick nearest the price (an i64); the market shows that tick's exact price
  const priceUsd = Number(priceText.replace('$', ''))
  const tick = kind === 'price' && priceUsd > 0 ? usdToTick(priceUsd) : null
  const threshold = kind === 'price'
    ? (tick === null ? null : BigInt.asUintN(64, BigInt(tick)))
    : res ? parseAmount(amountText, res.decimals) : null
  const deadline = Math.floor(Date.now() / 1000) + span
  // Bets close before the deadline: half the span, at most an hour, at least the program's 5 minutes (price markets:
  // before the 10-minute average starts).
  const closes = deadline - Math.max(kind === 'price' ? AVG_WINDOW : MIN_GAP, Math.min(3600, Math.floor(span / 2)))
  const cap = parseSol(capText)
  const mayCreate = canCreate(wallet.publicKey)
  const stakeL = parseSol(stake) ?? 0n
  const ticker = res?.info?.symbol ? '$' + res.info.symbol : res ? short(res.mint.toBase58()) : '$TOKEN'

  const problem: string | null = (() => {
    if (!cap || cap < MIN_BET) return 'Set the most the market can hold, at least 0.01 SOL.'
    if (stakeL > 0n && stakeL < MIN_BET) return 'An opening bet must be at least 0.01 SOL, or 0.'
    if (stakeL > cap) return 'The opening bet is more than the market can hold.'
    if (kind === 'price') return tick === null ? 'Enter a price.' : Math.abs(tick) > MAX_TICK ? 'That price is out of range.' : null
    if (!res) return resErr
    if (kind === 'burn') {
      if (res.mintable) return 'This token can still be minted, so its supply could go up.'
      if (!threshold) return 'Enter a supply.'
      if (threshold >= res.supply) return 'Pick a number below the current supply.'
    }
    if (kind === 'holds') {
      if (!walletKey) return 'Paste the wallet to watch.'
      if (bal === null) return null
      if (!threshold || threshold === 0n) return 'Enter an amount.'
      if (bal < threshold) return 'That wallet holds less than this already.'
    }
    if (kind === 'grad') {
      if (!res.venue) return 'Not a pump.fun or Meteora curve token.'
      if (res.venue.done) return 'Already graduated.'
    }
    return null
  })()

  const ready = mayCreate && (kind === 'price' ? !problem : !!res && !problem && !loading && (kind !== 'holds' || bal !== null))

  const submit = async () => {
    if (!wallet.publicKey) return openWalletModal()
    if (!ready) return
    const me = wallet.publicKey
    const market = Keypair.generate()
    let args: CreateArgs
    let subject: PublicKey
    if (kind === 'price') {
      args = { kind: 'price', closes, deadline, threshold: threshold!, extra: [], cap: cap! }
      subject = RAYDIUM_OBS
    } else if (!res) return
    else if (kind === 'burn') {
      args = { kind: 'burn', closes, deadline, threshold: threshold!, extra: [res.mint], cap: cap! }
      subject = res.mint
    } else if (kind === 'holds') {
      const [a, bump] = ata(walletKey!, res.tokenProgram, res.mint)
      args = { kind: 'holds', closes, deadline, threshold: threshold!, key: walletKey!, bump, extra: [a, res.mint], cap: cap! }
      subject = a
    } else {
      const v = res.venue!
      const k: Kind = v.kind
      args = { kind: k, closes, deadline, threshold: 0n, key: v.kind === 'pump' ? res.mint : undefined, bump: v.bump, extra: [v.account], cap: cap! }
      subject = v.account
    }
    const sig = await run({
      label: 'Opening your market',
      done: 'Market is live',
      build: async () => {
        const ixs = await createMarketIxs(me, market, args)
        const signers = [market]
        if (stakeL > 0n) {
          const pos = Keypair.generate()
          ixs.push(await newPositionIx(me, pos), betIx({ address: market.publicKey, kind: args.kind, subject }, pos.publicKey, me, side, stakeL))
          signers.push(pos)
        }
        return { ixs, signers }
      },
    })
    if (sig) setTimeout(() => go(`/m/${market.publicKey.toBase58()}`), 600)
  }

  return (
    <div className="grid gap-10 pt-12 lg:grid-cols-[1fr_400px] lg:gap-14">
      <div className="flex flex-col gap-9">
        <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }} className="text-[34px] font-semibold tracking-[-0.03em] md:text-[44px]">
          New market
        </motion.h1>

        <Field label="What happens">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {KINDS.map((k) => (
              <motion.button
                key={k.id}
                whileTap={k.soon ? undefined : { scale: 0.97 }}
                disabled={k.soon}
                onClick={() => setKind(k.id)}
                className={`relative flex flex-col items-start gap-3 rounded-[16px] p-4 text-left ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${kind === k.id ? 'bg-surface ring-accent' : 'bg-surface ring-line hover:ring-line-strong'}`}
              >
                <span className={kind === k.id ? 'text-accent' : 'text-muted'}>{k.icon}</span>
                <span>
                  <span className="block text-sm font-medium">{k.title}</span>
                  <span className="mt-0.5 block text-xs text-muted">{k.hint}</span>
                </span>
              </motion.button>
            ))}
          </div>
        </Field>

        {kind !== 'price' && (
        <Field label="Token" htmlFor="mint">
          <div className="flex items-center gap-3 rounded-[12px] bg-surface px-4 ring-1 ring-line transition-shadow focus-within:ring-line-strong">
            <AnimatePresence mode="popLayout">
              {res && (
                <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={spring}>
                  <TokenAvatar icon={res.info?.icon} label={ticker} size={28} />
                </motion.span>
              )}
            </AnimatePresence>
            <input
              id="mint"
              value={mintText}
              onChange={(e) => setMintText(e.target.value)}
              placeholder="Paste the token address"
              spellCheck={false}
              className="num h-14 w-full bg-transparent text-[15px] outline-none placeholder:font-sans placeholder:text-dim"
            />
            {loading && <Dots className="text-muted" />}
          </div>
          <AnimatePresence>
            {res && (
              <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="mt-2 text-sm text-muted">
                {res.info?.name ?? 'Unknown token'} <span className="text-dim">· supply {compact(Number(res.supply) / 10 ** res.decimals)}</span>
              </motion.p>
            )}
          </AnimatePresence>
        </Field>
        )}

        <AnimatePresence mode="popLayout" initial={false}>
          {kind === 'price' && (
            <motion.div key="p" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
              <Field label="YES if SOL's 10-minute average is above" htmlFor="price">
                <div className="flex items-center rounded-[12px] bg-surface px-4 ring-1 ring-line transition-shadow focus-within:ring-line-strong">
                  <span className="num text-xl text-muted">$</span>
                  <input
                    id="price"
                    inputMode="decimal"
                    value={priceText}
                    onChange={(e) => /^\d*\.?\d{0,2}$/.test(e.target.value) && setPriceText(e.target.value)}
                    placeholder="200"
                    className="num h-14 w-full bg-transparent pl-1 text-xl outline-none placeholder:text-dim"
                  />
                </div>
                {spot !== null && (
                  <p className="mt-2 text-sm text-muted">
                    SOL averaged ${spot.toLocaleString('en-US', { maximumFractionDigits: 2 })} over the last 10 minutes.
                    SOL's average over the 10 minutes before the deadline, on Raydium's SOL/USDC pool, decides.
                    {tick !== null && Math.abs(tick) <= MAX_TICK && ` Exact line: $${tickToUsd(tick).toFixed(4)}.`}
                  </p>
                )}
              </Field>
            </motion.div>
          )}
          {kind === 'holds' && (
            <motion.div key="w" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
              <Field label="Wallet" htmlFor="wallet">
                <input
                  id="wallet"
                  value={walletText}
                  onChange={(e) => setWalletText(e.target.value)}
                  placeholder="The wallet that must keep holding"
                  spellCheck={false}
                  className="num h-14 w-full rounded-[12px] bg-surface px-4 text-[15px] outline-none ring-1 ring-line transition-shadow placeholder:font-sans placeholder:text-dim focus:ring-line-strong"
                />
                {res && bal !== null && <p className="mt-2 text-sm text-muted">Holds {compact(Number(bal) / 10 ** res.decimals)} now. Moving tokens anywhere counts as selling.</p>}
              </Field>
            </motion.div>
          )}
          {(kind === 'burn' || kind === 'holds') && (
            <motion.div key="a" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
              <Field label={kind === 'burn' ? 'YES if supply drops below' : 'YES if it still holds at least'} htmlFor="amount">
                <input
                  id="amount"
                  value={amountText}
                  onChange={(e) => setAmountText(e.target.value)}
                  placeholder={kind === 'burn' ? '950M' : '10M'}
                  className="num h-14 w-full rounded-[12px] bg-surface px-4 text-xl outline-none ring-1 ring-line transition-shadow placeholder:text-dim focus:ring-line-strong"
                />
              </Field>
            </motion.div>
          )}
        </AnimatePresence>

        <Field label="Deadline">
          <div className="flex flex-wrap gap-2">
            {SPANS.map((s) => (
              <button key={s.label} onClick={() => setSpan(s.s)} className="relative h-10 rounded-full px-4 text-sm">
                {span === s.s && <motion.span layoutId="span" className="btn-ink absolute inset-0 rounded-full" transition={spring} />}
                <span className={`num relative ${span === s.s ? 'text-on-accent' : 'text-muted hover:text-text'}`}>{s.label}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">
            {when(deadline)}
            <span className="text-dim"> · bets close {when(closes)}</span>
          </p>
        </Field>

        <Field label="Most the market can hold (SOL)" htmlFor="cap">
          <input
            id="cap"
            value={capText}
            onChange={(e) => setCapText(e.target.value)}
            placeholder="25"
            className="num h-14 w-full rounded-[12px] bg-surface px-4 text-xl outline-none ring-1 ring-line transition-shadow placeholder:text-dim focus:ring-line-strong"
          />
          <p className="mt-2 text-sm text-muted">Both sides together. Keep it below what it would cost to force the result.</p>
        </Field>
      </div>

      <div className="lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-[16px] bg-surface p-5 shadow-[var(--shadow)] ring-1 ring-line">
          <p className="text-xs text-muted">Preview</p>
          <div className="mt-4 flex items-center gap-3">
            <TokenAvatar icon={kind === 'price' ? 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png' : res?.info?.icon} label={kind === 'price' ? 'SOL' : ticker} size={36} />
            <span className="text-xs text-muted">{KINDS.find((k) => k.id === kind)!.title}</span>
          </div>
          <motion.p layout className="mt-4 min-h-[3.5rem] text-xl leading-snug tracking-tight text-muted">
            {kind === 'burn' && (
              <>
                Will <b className="font-semibold text-accent">{ticker}</b> supply drop below <span className="text-text">{amountText || '…'}</span>?
              </>
            )}
            {kind === 'holds' && (
              <>
                Will <span className="text-text">{walletKey ? short(walletKey.toBase58()) : 'the wallet'}</span> still hold <span className="text-text">{amountText || '…'}</span>{' '}
                <b className="font-semibold text-accent">{ticker}</b>?
              </>
            )}
            {kind === 'price' && (
              <>
                Will <b className="font-semibold text-accent">SOL</b> average above <span className="text-text">${priceText || '…'}</span>?
              </>
            )}
            {kind === 'grad' && (
              <>
                Will <b className="font-semibold text-accent">{ticker}</b> graduate{res?.venue ? ` on ${res.venue.kind === 'pump' ? 'pump.fun' : 'Meteora'}` : ''}?
              </>
            )}
          </motion.p>
          <p className="mt-1 text-sm text-dim">by {when(deadline)}</p>
          <div className="mt-5">
            <OddsBar yes={side === 'yes' ? stakeL : 0n} no={side === 'no' ? stakeL : 0n} />
          </div>

          <div className="mt-6 border-t border-line pt-5">
            <p className="text-xs text-muted">Your opening bet (optional)</p>
            <div className="mt-3 flex items-center gap-2">
              <div className="grid grid-cols-2 gap-1 rounded-[12px] bg-surface-2 p-1 ring-1 ring-line">
                {(['yes', 'no'] as const).map((s) => (
                  <button key={s} onClick={() => setSide(s)} className="relative h-9 w-14 rounded-[9px] text-sm font-medium">
                    {side === s && <motion.span layoutId="open-side" className={`absolute inset-0 rounded-[9px] ${s === 'yes' ? 'btn-yes' : 'btn-no'}`} transition={spring} />}
                    <span className={`relative ${side === s ? 'text-white' : 'text-muted'}`}>{s.toUpperCase()}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-1 items-center rounded-[12px] bg-surface-2 px-3">
                <input
                  inputMode="decimal"
                  value={stake}
                  onChange={(e) => /^\d*\.?\d{0,9}$/.test(e.target.value) && setStake(e.target.value)}
                  className="num h-11 w-full bg-transparent outline-none"
                  aria-label="Opening bet in SOL"
                />
                <span className="text-sm text-muted">SOL</span>
              </div>
            </div>
          </div>

          <AnimatePresence mode="wait">
            {problem && (res || kind === 'price') && mayCreate && (
              <motion.p key={problem} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-4 flex items-start gap-2 text-sm text-no">
                <WarningCircle size={18} weight="fill" className="mt-px shrink-0" /> {problem}
              </motion.p>
            )}
            {resErr && !res && kind !== 'price' && (
              <motion.p key="err" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4 flex items-start gap-2 text-sm text-no">
                <WarningCircle size={18} weight="fill" className="mt-px shrink-0" /> {resErr}
              </motion.p>
            )}
            {ready && (
              <motion.p key="ok" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 flex items-center gap-2 text-sm text-yes">
                <CheckCircle size={18} weight="fill" /> Ready. The chain will settle it.
              </motion.p>
            )}
          </AnimatePresence>

          {wallet.publicKey && !mayCreate && (
            <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 flex items-start gap-2 text-sm text-muted">
              <LockSimple size={18} weight="fill" className="mt-px shrink-0 text-accent" /> Only the Decide wallet opens markets for now. Token holders are next.
            </motion.p>
          )}
          <Button className="mt-5 w-full" onClick={submit} busy={busy} disabled={wallet.publicKey ? !ready : false}>
            {wallet.publicKey ? 'Open market' : 'Connect to open'}
          </Button>
          <p className="mt-3 text-center text-xs text-dim">About 0.002 SOL goes into the market account as its deposit.</p>
        </div>
      </div>
    </div>
  )
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <label htmlFor={htmlFor} className="text-sm text-muted">
        {label}
      </label>
      {children}
    </div>
  )
}
