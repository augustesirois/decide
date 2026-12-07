import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ease } from './ui'

export interface Pt {
  /** unix seconds */
  t: number
  v: number
}

interface Props {
  data: Pt[]
  /** y range; auto (padded, and always including the reference line) when left out */
  domain?: [number, number]
  /** fixed y ticks, e.g. [0, 50, 100] */
  ticks?: number[]
  /** hold each value until the next point (odds change only when someone bets) */
  step?: boolean
  format: (v: number) => string
  /** the value in the hover readout (default: format) */
  tip?: (v: number) => string
  /** a solid line at a value, labelled (the target price) */
  refLine?: { v: number; label: string }
  /** extra text in the hover readout */
  detail?: (i: number) => ReactNode
  height?: number
  label: string
  /** changes when the data set changes (range switch), to redraw the line */
  drawKey?: string
}

const PAD = { top: 12, right: 52, bottom: 26, left: 0 }

/** One series, one axis. A 2px line with a faint fill, solid hairline grid, a crosshair that snaps to the nearest
 * point, and a readout of the value and time. Arrow keys move the crosshair. */
export function LineChart({ data, domain, ticks, step, format, tip, refLine, detail, height = 220, label, drawKey }: Props) {
  const reduce = useReducedMotion()
  const gid = useId().replace(/:/g, '')
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const g = useMemo(() => {
    if (data.length < 2 || w === 0) return null
    const t0 = data[0].t
    const t1 = data[data.length - 1].t
    let [lo, hi] = domain ?? [Math.min(...data.map((d) => d.v)), Math.max(...data.map((d) => d.v))]
    if (!domain) {
      if (refLine) {
        lo = Math.min(lo, refLine.v)
        hi = Math.max(hi, refLine.v)
      }
      const pad = (hi - lo || Math.abs(hi) || 1) * 0.12
      lo -= pad
      hi += pad
    }
    const iw = w - PAD.left - PAD.right
    const ih = height - PAD.top - PAD.bottom
    const x = (t: number) => PAD.left + (t1 === t0 ? iw : ((t - t0) / (t1 - t0)) * iw)
    const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * ih
    let d = `M${x(data[0].t)},${y(data[0].v)}`
    for (let i = 1; i < data.length; i++) d += step ? `H${x(data[i].t)}V${y(data[i].v)}` : `L${x(data[i].t)},${y(data[i].v)}`
    const base = PAD.top + ih
    const area = `${d}V${base}H${x(t0)}Z`
    const yt = ticks ?? niceTicks(lo, hi)
    const span = t1 - t0
    const xt = [0, 1 / 3, 2 / 3, 1].map((f) => t0 + f * span)
    return { x, y, d, area, yt: yt.filter((v) => v >= lo && v <= hi), xt, span, base, iw }
  }, [data, w, height, domain, ticks, step, refLine])

  const pick = (px: number) => {
    if (!g) return
    let best = 0
    let bd = Infinity
    for (let i = 0; i < data.length; i++) {
      const dd = Math.abs(g.x(data[i].t) - px)
      if (dd < bd) {
        bd = dd
        best = i
      }
    }
    setHover(best)
  }

  const fmtT = (t: number, axis = false) => {
    const d = new Date(t * 1000)
    if (g && g.span <= 2 * 86400) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: axis ? undefined : '2-digit' })
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(axis ? {} : { hour: 'numeric', minute: '2-digit' }) })
  }

  const h = hover !== null && g ? { i: hover, x: g.x(data[hover].t), y: g.y(data[hover].v) } : null

  return (
    <div ref={box} className="relative w-full select-none" style={{ height }}>
      {g && (
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={label}
          tabIndex={0}
          className="block overflow-visible outline-none focus-visible:rounded-[8px] focus-visible:ring-2 focus-visible:ring-black/20"
          onPointerMove={(e) => pick(e.clientX - e.currentTarget.getBoundingClientRect().left)}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              setHover((i) => Math.max(0, Math.min(data.length - 1, (i ?? data.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1))))
            }
          }}
          onBlur={() => setHover(null)}
        >
          <defs>
            <linearGradient id={`f${gid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--text)" stopOpacity="0.08" />
              <stop offset="100%" stopColor="var(--text)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {g.yt.map((v) => (
            <g key={v}>
              <line x1={0} x2={g.iw} y1={g.y(v)} y2={g.y(v)} stroke="var(--line)" strokeWidth={1} />
              <text x={g.iw + 10} y={g.y(v)} dy="0.32em" className="num fill-[var(--dim)] text-[11px]">
                {format(v)}
              </text>
            </g>
          ))}
          {g.xt.map((t, i) => (
            <text
              key={i}
              x={g.x(t)}
              y={height - 6}
              textAnchor={i === 0 ? 'start' : i === g.xt.length - 1 ? 'end' : 'middle'}
              className="num fill-[var(--dim)] text-[11px]"
            >
              {fmtT(t, true)}
            </text>
          ))}

          {refLine && (
            <g>
              <line x1={0} x2={g.iw} y1={g.y(refLine.v)} y2={g.y(refLine.v)} stroke="var(--text)" strokeOpacity={0.45} strokeWidth={1} />
              <text x={8} y={g.y(refLine.v) - 7} className="fill-[var(--muted)] text-[11px] font-medium">
                {refLine.label}
              </text>
            </g>
          )}

          <motion.path
            key={`a${drawKey}`}
            d={g.area}
            fill={`url(#f${gid})`}
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8, ease, delay: 0.3 }}
          />
          <motion.path
            key={`l${drawKey}`}
            d={g.d}
            fill="none"
            stroke="var(--text)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1, ease }}
          />

          {h && (
            <g pointerEvents="none">
              <line x1={h.x} x2={h.x} y1={PAD.top} y2={g.base} stroke="var(--text)" strokeOpacity={0.2} strokeWidth={1} />
              <circle cx={h.x} cy={h.y} r={4.5} fill="var(--text)" stroke="var(--surface)" strokeWidth={2} />
            </g>
          )}
          {!h && (
            <circle cx={g.x(data[data.length - 1].t)} cy={g.y(data[data.length - 1].v)} r={4.5} fill="var(--text)" stroke="var(--surface)" strokeWidth={2} />
          )}
          <rect x={0} y={0} width={g.iw} height={height} fill="transparent" />
        </svg>
      )}

      <AnimatePresence>
        {h && g && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-none absolute top-0 z-10 rounded-[10px] bg-surface px-3 py-2 text-xs shadow-[var(--shadow)] ring-1 ring-line"
            style={{ left: Math.min(Math.max(h.x - 70, 0), Math.max(0, g.iw - 140)), minWidth: 140 }}
          >
            <div className="num text-sm font-medium text-text">{(tip ?? format)(data[h.i].v)}</div>
            {detail && <div className="num mt-0.5 text-muted">{detail(h.i)}</div>}
            <div className="mt-0.5 text-dim">{fmtT(data[h.i].t)}</div>
          </motion.div>
        )}
      </AnimatePresence>

      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {sample(data, 24).map((d) => (
            <tr key={d.t}>
              <td>{new Date(d.t * 1000).toISOString()}</td>
              <td>{format(d.v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function niceTicks(lo: number, hi: number, n = 3): number[] {
  const raw = (hi - lo) / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(10)))
  return out
}

function sample<T>(a: T[], n: number): T[] {
  if (a.length <= n) return a
  return Array.from({ length: n }, (_, i) => a[Math.round((i * (a.length - 1)) / (n - 1))])
}
