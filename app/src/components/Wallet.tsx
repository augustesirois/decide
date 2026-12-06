import { useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { Copy, SignOut, X, ArrowUpRight, Check } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { connection } from '../lib/chain'
import { explorer, short, sol } from '../lib/format'
import { usePoll } from '../lib/data'
import { Button, spring } from './ui'

export function useBalance() {
  const { publicKey } = useWallet()
  return usePoll(async () => (publicKey ? BigInt(await connection.getBalance(publicKey)) : 0n), [publicKey?.toBase58()], 15_000)
}

const modalOpen = { set: (_: boolean) => {} }
export const openWalletModal = () => modalOpen.set(true)

export function WalletButton() {
  const { publicKey, disconnect } = useWallet()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [copied, setCopied] = useState(false)
  const bal = useBalance()
  modalOpen.set = setOpen

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(false)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])

  if (!publicKey)
    return (
      <>
        <Button variant="ghost" className="h-10 px-4" onClick={() => setOpen(true)}>
          Connect
        </Button>
        <WalletModal open={open} onClose={() => setOpen(false)} />
      </>
    )

  const a = publicKey.toBase58()
  return (
    <div className="relative">
      <motion.button
        whileTap={{ scale: 0.97 }}
        onClick={(e) => {
          e.stopPropagation()
          setMenu((m) => !m)
        }}
        className="flex h-10 items-center gap-2.5 rounded-full bg-surface-2 pl-1.5 pr-4 text-sm transition-colors hover:bg-line-strong"
      >
        <span className="size-7 rounded-full" style={{ background: gradientFor(a) }} />
        <span className="num hidden text-muted sm:inline">{bal.data !== undefined ? sol(bal.data) + ' SOL' : ''}</span>
        <span className="num">{short(a)}</span>
      </motion.button>
      <AnimatePresence>
        {menu && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={spring}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-12 z-40 w-56 origin-top-right rounded-[20px] bg-surface p-1.5 shadow-[var(--shadow)] ring-1 ring-line"
          >
            <MenuItem
              onClick={() => {
                navigator.clipboard.writeText(a)
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              }}
            >
              {copied ? <Check size={16} className="text-yes" /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy address'}
            </MenuItem>
            <MenuItem href={explorer(a)}>
              <ArrowUpRight size={16} /> View on Solscan
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMenu(false)
                disconnect()
              }}
            >
              <SignOut size={16} /> Disconnect
            </MenuItem>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function MenuItem({ children, onClick, href }: { children: React.ReactNode; onClick?: () => void; href?: string }) {
  const cls = 'flex w-full items-center gap-2.5 rounded-full px-3.5 py-2.5 text-left text-sm text-muted transition-colors hover:bg-surface-2 hover:text-text'
  return href ? (
    <a className={cls} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <button className={cls} onClick={onClick}>
      {children}
    </button>
  )
}

export function WalletModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { wallets, select, connect, wallet, publicKey } = useWallet()
  const [picked, setPicked] = useState<string | null>(null)
  const list = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable)

  useEffect(() => {
    if (publicKey) onClose()
  }, [publicKey, onClose])

  useEffect(() => {
    if (picked && wallet?.adapter.name === picked) {
      connect().catch(() => setPicked(null))
    }
  }, [picked, wallet, connect])

  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            initial={{ y: 24, scale: 0.96, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 24, scale: 0.96, opacity: 0 }}
            transition={spring}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-[20px] bg-surface p-5 shadow-[var(--shadow)] ring-1 ring-line"
            role="dialog"
            aria-label="Connect a wallet"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-medium tracking-tight">Connect a wallet</h2>
              <button onClick={onClose} className="rounded-full p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-text" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            {list.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                No Solana wallet found. Install{' '}
                <a className="text-text underline underline-offset-4" href="https://phantom.com" target="_blank" rel="noreferrer">
                  Phantom
                </a>{' '}
                or{' '}
                <a className="text-text underline underline-offset-4" href="https://solflare.com" target="_blank" rel="noreferrer">
                  Solflare
                </a>
                .
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {list.map((w, i) => (
                  <motion.button
                    key={w.adapter.name}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...spring, delay: 0.04 * i }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      setPicked(w.adapter.name)
                      select(w.adapter.name)
                    }}
                    className="flex items-center gap-3 rounded-full bg-surface-2 p-2 pr-4 text-left transition-colors hover:bg-line-strong"
                  >
                    <img src={w.adapter.icon} alt="" className="size-9 rounded-full" />
                    <span className="flex-1 font-medium">{w.adapter.name}</span>
                    {picked === w.adapter.name && <span className="text-xs text-muted">Opening…</span>}
                  </motion.button>
                ))}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function gradientFor(a: string) {
  const h = [...a].reduce((x, c) => (x * 33 + c.charCodeAt(0)) % 360, 11)
  return `conic-gradient(from ${h}deg, hsl(${h} 70% 60%), hsl(${(h + 90) % 360} 70% 55%), hsl(${(h + 200) % 360} 60% 50%), hsl(${h} 70% 60%))`
}
