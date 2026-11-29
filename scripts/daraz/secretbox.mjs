// Seals Daraz tokens before they are stored, so a copy of the database alone cannot act on a
// seller's shop. AES-256-GCM with the key in DARAZ_TOKEN_KEY (32 random bytes, base64). Losing
// that key means every shop has to connect again; it is never written to the database.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'

function keyFrom(keyB64) {
  const key = Buffer.from(String(keyB64 ?? ''), 'base64')
  if (key.length !== 32) throw new Error('DARAZ_TOKEN_KEY is missing or not 32 bytes')
  return key
}

export function seal(plainText, keyB64 = process.env.DARAZ_TOKEN_KEY) {
  const key = keyFrom(keyB64)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()])
  return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.')
}

export function open(sealed, keyB64 = process.env.DARAZ_TOKEN_KEY) {
  const key = keyFrom(keyB64)
  try {
    const [version, iv, tag, body] = String(sealed).split('.')
    if (version !== VERSION || !iv || !tag || !body) throw new Error('not a sealed value')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('Daraz tokens could not be decrypted')
  }
}
