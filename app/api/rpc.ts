// Vercel function: forwards JSON-RPC to RPC_URL (kept server-side, so a provider key never reaches the browser).
export const config = { runtime: 'edge' }

const RPC = process.env.RPC_URL ?? 'https://api.mainnet-beta.solana.com'
const ALLOWED = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getProgramAccounts', 'getLatestBlockhash', 'getSignatureStatuses',
  'getMinimumBalanceForRentExemption', 'getBalance', 'sendTransaction', 'simulateTransaction',
  'getTokenAccountsByOwner', 'getSlot', 'getBlockHeight', 'getFeeForMessage', 'getRecentPrioritizationFees',
  'getEpochInfo', 'getGenesisHash', 'getVersion', 'isBlockhashValid', 'getSignaturesForAddress', 'getTransaction',
])

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  const body = await req.text()
  let calls: { method?: string }[]
  try {
    const parsed = JSON.parse(body)
    calls = Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return new Response('bad json', { status: 400 })
  }
  if (calls.length > 20 || calls.some((c) => !c.method || !ALLOWED.has(c.method))) {
    return new Response('method not allowed', { status: 403 })
  }
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json' } })
}
