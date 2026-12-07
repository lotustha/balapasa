// A signed checkout prefill link (?prefill=<token>): mobile, and optionally name, address and pin.
// Made by the WhatsApp assistant project; the checkout page only reads it.
//
// Same format as the quote token: base64url(JSON payload) + '.' + base64url(HMAC-SHA256(secret,
// first part)), compared as text. Valid 7 days. Pure apart from node:crypto, no project imports.

import { createHmac, timingSafeEqual } from 'node:crypto'

export const PREFILL_TTL_MS = 7 * 24 * 60 * 60 * 1000

export interface PrefillValues {
  phone: string
  name?: string
  address?: string
  lat?: number
  lng?: number
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64url')
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function signPrefill(v: PrefillValues, secret: string, now: Date): string {
  if (!secret) throw new Error('signPrefill: no secret')
  const payload: Record<string, unknown> = { phone: v.phone }
  if (v.name) payload.name = v.name
  if (v.address) payload.address = v.address
  if (finite(v.lat) && finite(v.lng)) { payload.lat = v.lat; payload.lng = v.lng }
  payload.exp = now.getTime() + PREFILL_TTL_MS
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${sign(body, secret)}`
}

/** The values, or null for anything tampered, signed with another key, expired or malformed. */
export function verifyPrefill(token: string, secret: string, now: Date): PrefillValues | null {
  if (typeof token !== 'string' || !secret) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [body, given] = parts
  const a = Buffer.from(given, 'utf8')
  const b = Buffer.from(sign(body, secret), 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  let p: Record<string, unknown>
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!p || typeof p !== 'object' || typeof p.exp !== 'number' || now.getTime() > p.exp) return null
  if (typeof p.phone !== 'string' || !p.phone) return null
  const out: PrefillValues = { phone: p.phone }
  if (typeof p.name === 'string' && p.name) out.name = p.name
  if (typeof p.address === 'string' && p.address) out.address = p.address
  if (finite(p.lat) && finite(p.lng)) { out.lat = p.lat; out.lng = p.lng }
  return out
}
