// Whether a Meta (WhatsApp Cloud API) webhook post really came from Meta: the X-Hub-Signature-256
// header is `sha256=` + the hex HMAC-SHA256 of the raw body, keyed with the Meta app secret.
// Pure apart from node:crypto, so node --test can load it.

import crypto from 'node:crypto'

/** False when the secret or the header is missing, or the signature does not match. */
export function metaSignatureValid(raw: string, header: string | null | undefined, secret: string | null | undefined): boolean {
  const key = secret?.trim()
  if (!key || !header) return false
  const sent = header.trim().replace(/^sha256=/i, '').toLowerCase()
  const expected = crypto.createHmac('sha256', key).update(raw, 'utf8').digest('hex')
  if (sent.length !== expected.length || !/^[0-9a-f]+$/.test(sent)) return false
  return crypto.timingSafeEqual(Buffer.from(sent, 'hex'), Buffer.from(expected, 'hex'))
}
