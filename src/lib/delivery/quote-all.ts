// Pure fan-out over a list of providers. Kept free of server imports so
// node --test can load it (registry.ts re-exports it).

import type { Destination, DeliveryOption, DeliveryProvider, Parcel, ProviderKey } from './types'

export interface QuoteAllOptions {
  only?: ProviderKey[]
  exclude?: ProviderKey[]
  timeoutMs?: number
}

export const DEFAULT_QUOTE_TIMEOUT_MS = 8000

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Asks every active provider in parallel, each bounded by a timeout. One
 * provider failing or being slow never loses the others' options; its
 * problem is reported as "<LABEL>: <message>" in `errors`.
 */
export async function quoteAllWith(
  providers: DeliveryProvider[],
  dest: Destination,
  parcel: Parcel,
  opts: QuoteAllOptions = {},
): Promise<{ options: DeliveryOption[]; errors: string[] }> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_QUOTE_TIMEOUT_MS
  // Each partner says whether it is on for the parcel's shop: a vendor shop with its own active
  // account is quoted even while the house account is off.
  const ctx = { shopId: parcel.shopId ?? null }
  const chosen = providers.filter(p =>
    (!opts.only || opts.only.includes(p.key)) && !(opts.exclude && opts.exclude.includes(p.key)),
  )

  const results = await Promise.all(chosen.map(async (p): Promise<{ options: DeliveryOption[]; error?: string }> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const run = (async () => {
        if (!(await p.isActive(ctx))) return { options: [] as DeliveryOption[], error: undefined as string | undefined }
        return p.quote(dest, parcel)
      })()
      run.catch(() => {}) // a late rejection after the timeout must not go unhandled
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), timeoutMs)
      })
      const r = await Promise.race([run, timeout])
      return { options: r.options, error: r.error ? `${p.label}: ${r.error}` : undefined }
    } catch (e) {
      return { options: [], error: `${p.label}: ${message(e)}` }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }))

  const options = results.flatMap(r => r.options).sort((a, b) => a.charge - b.charge)
  const errors = results.flatMap(r => (r.error ? [r.error] : []))
  return { options, errors }
}
