// One email address, trimmed and lower-cased, or null when it does not look like one.
// Plain checks only (one @, something before it, a dot inside the domain, at most 254
// characters). Pure, no imports: unit tests load it directly.

export const MAX_EMAIL_LENGTH = 254

export function normaliseEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const v = input.trim().toLowerCase()
  if (!v || v.length > MAX_EMAIL_LENGTH || /\s/.test(v)) return null
  const at = v.indexOf('@')
  if (at <= 0 || at !== v.lastIndexOf('@')) return null
  const domain = v.slice(at + 1)
  const dot = domain.indexOf('.')
  if (dot <= 0 || domain.endsWith('.')) return null
  return v
}
