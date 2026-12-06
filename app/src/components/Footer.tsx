import { GithubLogo } from '@phosphor-icons/react'
import { PROGRAM_ID } from '../lib/chain'
import { explorer, short } from '../lib/format'

export function Footer() {
  const p = PROGRAM_ID.toBase58()
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-sm text-dim sm:px-6">
        <span>Settled by the chain. Payout rules proven in Lean.</span>
        <a href={explorer(p)} target="_blank" rel="noreferrer" className="num transition-colors hover:text-text">
          {short(p)}
        </a>
        <div className="ml-auto flex items-center gap-4">
          <a href="https://github.com/augustesirois/decide" target="_blank" rel="noreferrer" aria-label="Source on GitHub" className="transition-colors hover:text-text">
            <GithubLogo size={18} />
          </a>
        </div>
      </div>
    </footer>
  )
}
