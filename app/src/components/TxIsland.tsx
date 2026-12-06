import { CheckCircle, WarningCircle, ArrowUpRight, Wallet } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import type { Keypair, TransactionInstruction } from '@solana/web3.js'
import { sendTx } from '../lib/send'
import { explainError } from '../lib/chain'
import { explorer } from '../lib/format'
import { Dots, spring } from './ui'

type State =
  | { phase: 'idle' }
  | { phase: 'build' | 'sign' | 'send'; label: string }
  | { phase: 'done'; label: string; sig: string }
  | { phase: 'error'; message: string }

interface Job {
  label: string
  done: string
  build: () => Promise<{ ixs: TransactionInstruction[]; signers?: Keypair[] }>
}

const Ctx = createContext<{ run: (job: Job) => Promise<string | null>; busy: boolean }>({
  run: async () => null,
  busy: false,
})

export const useTx = () => useContext(Ctx)

/** Runs transactions and shows their progress in one morphing pill at the top of the screen. */
export function TxProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet()
  const [state, setState] = useState<State>({ phase: 'idle' })
  const timer = useRef<number | undefined>(undefined)

  const later = (ms: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState({ phase: 'idle' }), ms)
  }

  const run = useCallback(
    async (job: Job) => {
      window.clearTimeout(timer.current)
      setState({ phase: 'build', label: job.label })
      try {
        const { ixs, signers = [] } = await job.build()
        const sig = await sendTx(wallet, ixs, signers, (p) => {
          if (p === 'sign') setState({ phase: 'sign', label: job.label })
          if (p === 'send') setState({ phase: 'send', label: job.label })
        })
        setState({ phase: 'done', label: job.done, sig })
        later(4200)
        return sig
      } catch (e) {
        setState({ phase: 'error', message: explainError(e) })
        later(5200)
        return null
      }
    },
    [wallet],
  )

  const busy = state.phase === 'build' || state.phase === 'sign' || state.phase === 'send'

  return (
    <Ctx.Provider value={{ run, busy }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4">
        <AnimatePresence>
          {state.phase !== 'idle' && (
            <motion.div
              layout
              initial={{ opacity: 0, y: -16, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.95 }}
              transition={spring}
              className="pointer-events-auto flex h-12 items-center gap-3 overflow-hidden rounded-full bg-[#0f0f11] pl-3 pr-4 text-[14px] text-white shadow-[0_20px_50px_-12px_rgb(0_0_0/0.7)] ring-1 ring-white/10"
              role="status"
              aria-live="polite"
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={state.phase}
                  layout
                  initial={{ opacity: 0, scale: 0.6, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, scale: 0.6, filter: 'blur(4px)' }}
                  transition={spring}
                  className="flex items-center gap-3"
                >
                  {state.phase === 'build' && (
                    <>
                      <Dots className="text-white/60" />
                      <span className="text-white/80">{state.label}</span>
                    </>
                  )}
                  {state.phase === 'sign' && (
                    <>
                      <Wallet size={20} weight="duotone" className="text-[#d6f36b]" />
                      <span>Approve in your wallet</span>
                    </>
                  )}
                  {state.phase === 'send' && (
                    <>
                      <motion.span
                        className="size-4 rounded-full border-2 border-white/20 border-t-[#d6f36b]"
                        animate={{ rotate: 360 }}
                        transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }}
                      />
                      <span>Confirming on Solana</span>
                    </>
                  )}
                  {state.phase === 'done' && (
                    <>
                      <CheckCircle size={22} weight="fill" className="text-[#5ee3a6]" />
                      <span>{state.label}</span>
                      <a
                        href={explorer(state.sig, 'tx')}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-white/50 transition-colors hover:text-white"
                      >
                        View <ArrowUpRight size={13} />
                      </a>
                    </>
                  )}
                  {state.phase === 'error' && (
                    <>
                      <WarningCircle size={22} weight="fill" className="text-[#ff6f7d]" />
                      <span className="max-w-[60vw] truncate">{state.message}</span>
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  )
}
