// The two rules that keep a test run from sending mail. Import-free, so node --test reads it as is.
//
// Capture comes first: outside production, with EMAIL_CAPTURE_DIR set, every message is written to
// a file there and nothing is sent, .invalid recipients included (every test customer has such an
// address, so a capture that dropped them would record nothing). Only when the mailer is not
// capturing does it drop the addresses that can never be delivered.

/** True for an address ending .invalid or .test (RFC 2606), which can never be delivered. */
export function undeliverable(address: string): boolean {
  return /\.(invalid|test)$/i.test(String(address ?? '').trim())
}

/** The folder every mail is written to instead of being sent, or null: never in production. */
export function captureDir(env: { NODE_ENV?: string; EMAIL_CAPTURE_DIR?: string }): string | null {
  if (env.NODE_ENV === 'production') return null
  const dir = (env.EMAIL_CAPTURE_DIR ?? '').trim()
  return dir === '' ? null : dir
}

/** A capture file's name: the time with its colons and dots made dashes, then a counter. */
export function captureName(at: Date, n: number): string {
  return `${at.toISOString().replace(/[:.]/g, '-')}-${n}.json`
}
