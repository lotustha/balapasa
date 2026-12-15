// Nepal mobile numbers as Hello Service accepts them: 10 digits starting 98 or 97. Pure: no imports.

/**
 * The 10-digit mobile number in `input`, or null. Spaces, dashes and other non-digits are
 * dropped; a country code (977, with or without +) is removed only from a 13-digit number and
 * a leading 0 only from an 11-digit one, so a number that itself starts 977 is kept.
 */
export function normaliseNepalMobile(input: string): string | null {
  let d = String(input ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('977')) d = d.slice(3)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return /^9[78]\d{8}$/.test(d) ? d : null
}

/**
 * Whether two stored phone values are the same number: Nepal mobiles compared normalised (so
 * "+977 98..." equals "98..."), anything else compared trimmed; empty means no number.
 */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (x: string | null | undefined) => {
    const t = (x ?? '').trim()
    return t ? normaliseNepalMobile(t) ?? t : null
  }
  return key(a) === key(b)
}
