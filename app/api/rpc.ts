// Vercel function: forwards JSON-RPC to RPC_URL (kept server-side, so a provider key never reaches the browser).
//
// Only what the site itself sends gets through: the methods it uses, program-account scans of Decide (and of
// Meteora DBC by mint), transactions that call Decide, small batches and bodies, browser requests from this site,
// and a per-address rate limit. Anything else is refused before it reaches the provider.
export const config = { runtime: 'edge' }

const RPC = process.env.RPC_URL ?? 'https://api.mainnet-beta.solana.com'

const DECIDE = 'Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER'
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'

const ALLOWED = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getProgramAccounts', 'getLatestBlockhash', 'getSignatureStatuses',
  'getMinimumBalanceForRentExemption', 'getBalance', 'sendTransaction', 'simulateTransaction',
  'getTokenAccountsByOwner', 'getSlot', 'getBlockHeight', 'getFeeForMessage', 'getRecentPrioritizationFees',
  'getEpochInfo', 'getGenesisHash', 'getVersion', 'isBlockhashValid', 'getSignaturesForAddress', 'getTransaction',
])

const MAX_BODY = 64 * 1024
const MAX_BATCH = 20
/** Requests per address per minute, per running instance (best effort: instances don't share counts). */
const PER_MINUTE = 240

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function b58decode(s: string): Uint8Array {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) throw new Error('bad base58')
    n = n * 58n + BigInt(i)
  }
  const out: number[] = []
  while (n > 0n) {
    out.unshift(Number(n % 256n))
    n /= 256n
  }
  for (const c of s) {
    if (c !== '1') break
    out.unshift(0)
  }
  return Uint8Array.from(out)
}
const DECIDE_BYTES = b58decode(DECIDE)

function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

function decodeTx(raw: unknown, encoding: unknown): Uint8Array | null {
  if (typeof raw !== 'string') return null
  try {
    if (encoding === 'base64') return Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
    return b58decode(raw)
  } catch {
    return null
  }
}

interface Call {
  method?: string
  params?: unknown[]
}

/** Why a call is refused, or null when it may go through. */
function refuse(c: Call): string | null {
  if (!c.method || !ALLOWED.has(c.method)) return 'method not allowed'
  const p = Array.isArray(c.params) ? c.params : []
  if (c.method === 'getProgramAccounts') {
    const cfg = (p[1] ?? {}) as { filters?: { memcmp?: unknown }[] }
    if (p[0] === DECIDE) return null
    if (p[0] === DBC && cfg.filters?.some((f) => f.memcmp)) return null
    return 'program not allowed'
  }
  if (c.method === 'sendTransaction' || c.method === 'simulateTransaction') {
    const tx = decodeTx(p[0], (p[1] as { encoding?: string } | undefined)?.encoding)
    if (!tx || !contains(tx, DECIDE_BYTES)) return 'only Decide transactions'
  }
  if (c.method === 'getMultipleAccounts' && Array.isArray(p[0]) && p[0].length > 100) return 'too many accounts'
  if (c.method === 'getSignaturesForAddress') {
    const lim = (p[1] as { limit?: number } | undefined)?.limit ?? 1000
    if (lim > 1000) return 'limit too high'
  }
  return null
}

const hits = new Map<string, { n: number; reset: number }>()
function limited(ip: string): boolean {
  const now = Date.now()
  const h = hits.get(ip)
  if (!h || h.reset < now) {
    if (hits.size > 10_000) hits.clear()
    hits.set(ip, { n: 1, reset: now + 60_000 })
    return false
  }
  h.n++
  return h.n > PER_MINUTE
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  // Browsers send Origin; only this site's pages may use the proxy.
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  let sameSite = false
  try {
    sameSite = !!origin && !!host && new URL(origin).host === host
  } catch {
    sameSite = false
  }
  if (!sameSite) return new Response('forbidden', { status: 403 })
  const ip = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (limited(ip)) return new Response('slow down', { status: 429 })
  const body = await req.text()
  if (body.length > MAX_BODY) return new Response('too large', { status: 413 })
  let calls: Call[]
  try {
    const parsed = JSON.parse(body)
    calls = Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return new Response('bad json', { status: 400 })
  }
  if (calls.length > MAX_BATCH) return new Response('batch too large', { status: 403 })
  for (const c of calls) {
    const why = refuse(c)
    if (why) return new Response(why, { status: 403 })
  }
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json' } })
}
