export interface TokenInfo {
  mint: string
  symbol: string
  name: string
  icon?: string
  decimals?: number
  launchpad?: string
  mcap?: number
}

const cache = new Map<string, Promise<TokenInfo | null>>()

/** Name, ticker and icon from Jupiter's token search. Display only: nothing settles from this. */
export function tokenInfo(mint: string): Promise<TokenInfo | null> {
  let p = cache.get(mint)
  if (!p) {
    p = fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Record<string, unknown>[]) => {
        const t = rows.find((x) => x.id === mint)
        if (!t) return null
        return {
          mint,
          symbol: String(t.symbol ?? ''),
          name: String(t.name ?? ''),
          icon: t.icon ? String(t.icon) : undefined,
          decimals: typeof t.decimals === 'number' ? t.decimals : undefined,
          launchpad: t.launchpad ? String(t.launchpad) : undefined,
          mcap: typeof t.mcap === 'number' ? t.mcap : undefined,
        }
      })
      .catch(() => null)
    cache.set(mint, p)
  }
  return p
}
