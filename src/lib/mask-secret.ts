// Secrets leave the server masked as '••••' + last 4 characters, and a value that still
// starts with the mask on the way back in means "unchanged". Pure: no imports.
export const SECRET_MASK = '••••'

export function maskSecret(v: string | null | undefined): string | null | undefined {
  if (!v) return v
  return v.length > 4 ? SECRET_MASK + v.slice(-4) : SECRET_MASK
}

export function isMaskedSecret(v: unknown): boolean {
  return typeof v === 'string' && v.startsWith(SECRET_MASK)
}

export const LOGISTICS_SECRET_FIELDS = ['apiSecret', 'clientSecret', 'webhookSecret'] as const

/** Copy of a settings row with its secret fields masked. */
export function maskLogisticsRow<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row }
  for (const f of LOGISTICS_SECRET_FIELDS) {
    if (typeof out[f] === 'string') out[f] = maskSecret(out[f] as string)
  }
  return out as T
}

/** Drop any secret field that still carries the mask, so a save never overwrites a real secret. */
export function stripMaskedSecrets(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data }
  for (const f of LOGISTICS_SECRET_FIELDS) {
    if (isMaskedSecret(out[f])) delete out[f]
  }
  return out
}
