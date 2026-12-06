import { animate, motion, useMotionValue, useReducedMotion, useTransform, type HTMLMotionProps } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'

export const spring = { type: 'spring', stiffness: 380, damping: 32, mass: 0.8 } as const
export const soft = { type: 'spring', stiffness: 120, damping: 20 } as const
export const ease = [0.16, 1, 0.3, 1] as const

type Variant = 'accent' | 'ghost' | 'yes' | 'no' | 'plain'

const VARIANTS: Record<Variant, string> = {
  accent: 'bg-accent text-on-accent hover:brightness-105',
  ghost: 'bg-surface-2 text-text hover:bg-line-strong',
  yes: 'bg-yes text-[#06140d] hover:brightness-105',
  no: 'bg-no text-[#1a0609] hover:brightness-105',
  plain: 'text-muted hover:text-text',
}

export function Button({
  variant = 'accent',
  className = '',
  busy,
  children,
  ...rest
}: HTMLMotionProps<'button'> & { variant?: Variant; busy?: boolean; children: ReactNode }) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      transition={spring}
      disabled={busy || rest.disabled}
      className={`relative inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[15px] font-medium transition-[filter,background-color,color,opacity] duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      <span className={`inline-flex items-center gap-2 transition-opacity ${busy ? 'opacity-0' : ''}`}>{children}</span>
      {busy && <Dots className="absolute" />}
    </motion.button>
  )
}

export function Dots({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex gap-1 ${className}`} aria-label="Working">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-1.5 rounded-full bg-current"
          animate={{ opacity: [0.25, 1, 0.25] }}
          transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }}
        />
      ))}
    </span>
  )
}

/** The mark: a ring, half filled. YES or NO. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <circle cx="16" cy="16" r="12" fill="none" stroke="var(--accent)" strokeWidth="3" />
      <motion.path
        d="M16 4a12 12 0 0 1 0 24z"
        fill="var(--accent)"
        initial={{ rotate: -90, opacity: 0 }}
        animate={{ rotate: 0, opacity: 1 }}
        transition={{ ...soft, delay: 0.1 }}
        style={{ originX: '50%', originY: '50%' }}
      />
    </svg>
  )
}

/** A number that rolls to its new value. */
export function Ticker({ value, format, className = '', mono = true }: { value: number; format: (n: number) => string; className?: string; mono?: boolean }) {
  const reduce = useReducedMotion()
  const mv = useMotionValue(value)
  const text = useTransform(mv, (v) => format(v))
  useEffect(() => {
    if (reduce) {
      mv.set(value)
      return
    }
    const c = animate(mv, value, { duration: 0.9, ease })
    return () => c.stop()
  }, [value, reduce, mv])
  return <motion.span className={`${mono ? 'num' : 'tabular-nums tracking-[-0.04em]'} ${className}`}>{text}</motion.span>
}

/** YES share of the pot, as a bar. Animates with transform only. */
export function OddsBar({ yes, no, height = 6 }: { yes: bigint; no: bigint; height?: number }) {
  const total = yes + no
  const p = total === 0n ? 0.5 : Number((yes * 10000n) / total) / 10000
  return (
    <div className="relative w-full overflow-hidden rounded-full" style={{ height, background: total === 0n ? 'var(--line-strong)' : 'var(--no)' }}>
      <motion.div
        className="absolute inset-0 origin-left rounded-full"
        style={{ background: total === 0n ? 'transparent' : 'var(--yes)' }}
        initial={{ scaleX: 0.5 }}
        animate={{ scaleX: p }}
        transition={soft}
      />
    </div>
  )
}

export function TokenAvatar({ icon, label, size = 40 }: { icon?: string; label: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  const hue = [...label].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-line-strong"
      style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${hue} 50% 45%), hsl(${(hue + 60) % 360} 55% 30%))` }}
    >
      {icon && !broken ? (
        <img src={icon} alt="" className="size-full object-cover" onError={() => setBroken(true)} loading="lazy" />
      ) : (
        <span className="text-[11px] font-semibold uppercase text-white/90">{label.replace('$', '').slice(0, 2)}</span>
      )}
    </span>
  )
}

export function Pill({ tone = 'muted', children }: { tone?: 'muted' | 'yes' | 'no' | 'accent'; children: ReactNode }) {
  const cls = {
    muted: 'bg-surface-2 text-muted',
    yes: 'bg-yes-soft text-yes',
    no: 'bg-no-soft text-no',
    accent: 'bg-accent text-on-accent',
  }[tone]
  return <span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${cls}`}>{children}</span>
}

export function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 14, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.7, ease, delay }}
    >
      {children}
    </motion.div>
  )
}
