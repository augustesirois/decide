export const LAMPORTS = 1_000_000_000n

export function sol(l: bigint | number, digits = 2): string {
  const n = Number(l) / 1e9
  if (n === 0) return '0'
  if (n < 0.01) return n.toFixed(4).replace(/0+$/, '')
  return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits })
}

export function parseSol(s: string): bigint | null {
  const t = s.trim()
  if (!/^\d*\.?\d{0,9}$/.test(t) || t === '' || t === '.') return null
  const [i, f = ''] = t.split('.')
  return BigInt(i || '0') * LAMPORTS + BigInt((f + '000000000').slice(0, 9))
}

export function units(raw: bigint, decimals = 0): string {
  const n = Number(raw) / 10 ** decimals
  return compact(n)
}

export function compact(n: number): string {
  if (n >= 1e9) return trim(n / 1e9) + 'B'
  if (n >= 1e6) return trim(n / 1e6) + 'M'
  if (n >= 1e4) return trim(n / 1e3) + 'K'
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}
const trim = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 3 : n < 1000 ? 2 : 0 })

export const short = (a: string) => a.slice(0, 4) + '…' + a.slice(-4)

export function timeLeft(t: number, now: number): string {
  let s = Math.max(0, t - now)
  const d = Math.floor(s / 86400)
  s -= d * 86400
  const h = Math.floor(s / 3600)
  s -= h * 3600
  const m = Math.floor(s / 60)
  s -= m * 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`
  return `${s}s`
}

export function when(t: number): string {
  const d = new Date(t * 1000)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  })
}

export const explorer = (a: string, kind: 'address' | 'tx' = 'address') =>
  `https://solscan.io/${kind === 'tx' ? 'tx' : 'account'}/${a}`
