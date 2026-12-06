import { Plus } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useWallet } from '@solana/wallet-adapter-react'
import { Link, useLocation } from 'wouter'
import { canCreate } from '../lib/data'
import { Mark, spring } from './ui'
import { WalletButton } from './Wallet'

const LINKS = [
  { href: '/', label: 'Markets' },
  { href: '/me', label: 'Portfolio' },
]

export function Nav() {
  const [loc] = useLocation()
  const { publicKey } = useWallet()
  const active = loc === '/' || loc.startsWith('/m/') ? '/' : loc
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/75 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-6 sm:px-6">
        <Link href="/" className="flex items-center gap-2 pr-2">
          <Mark />
          <span className="hidden text-[17px] font-semibold tracking-tight sm:inline">decide</span>
        </Link>
        <nav className="flex items-center gap-1">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="relative rounded-full px-3 py-2 text-sm sm:px-3.5">
              {active === l.href && (
                <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-surface-2" transition={spring} />
              )}
              <span className={`relative transition-colors ${active === l.href ? 'text-text' : 'text-muted hover:text-text'}`}>{l.label}</span>
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {canCreate(publicKey) && (
          <Link href="/new">
            <motion.span
              whileTap={{ scale: 0.96 }}
              className="hidden h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-on-accent transition-[filter] hover:brightness-105 sm:inline-flex"
            >
              <Plus size={16} weight="bold" /> New market
            </motion.span>
            <span className="inline-flex size-10 items-center justify-center rounded-full bg-accent text-on-accent sm:hidden" aria-label="New market">
              <Plus size={18} weight="bold" />
            </span>
          </Link>
          )}
          <WalletButton />
        </div>
      </div>
    </header>
  )
}
