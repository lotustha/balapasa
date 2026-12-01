// The Sell with us form's own check in the Marketplace layout: which fields are missing, each
// named in words beside it. No imports, so the test runs it directly. The server still checks
// everything (POST /api/auth/register, POST /api/vendor/apply); this only says what is empty
// before anything is sent. The Classic form keeps its own single check (the password length).

export type ApplyField = 'name' | 'pan' | 'contactName' | 'phone' | 'email' | 'password'
export type ApplyValues = Record<ApplyField, string>

/** The fields in the order they stand on the page; the first missing one takes the focus. */
export const APPLY_ORDER: readonly ApplyField[] = ['name', 'pan', 'contactName', 'phone', 'email', 'password']

const MISSING: Record<ApplyField, string> = {
  name: 'Enter your business name',
  pan: 'Enter your PAN number',
  contactName: 'Enter your name',
  phone: 'Enter your phone number',
  email: 'Enter your email address',
  password: 'Choose a password of at least 8 characters',
}

/**
 * → the missing fields and what to say about each, in page order. A signed-in visitor applies
 * with the address they are signed in with and creates no password, so neither is asked for.
 */
export function applyMissing(values: ApplyValues, signedIn: boolean): Partial<Record<ApplyField, string>> {
  const out: Partial<Record<ApplyField, string>> = {}
  for (const field of APPLY_ORDER) {
    if (signedIn && (field === 'email' || field === 'password')) continue
    const value = values[field] ?? ''
    const missing = field === 'password' ? value.length < 8 : value.trim() === ''
    if (missing) out[field] = MISSING[field]
  }
  return out
}
