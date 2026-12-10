// Which delivery partner a printed label names, and the tracking number it shows.
// Pure: no imports, so node --test can check it. order-documents.ts draws the block.
//
// The partner comes from the order's shippingProvider (written at checkout for the partner the
// customer chose, and again when staff book), then from the words of shippingOption (orders
// booked through the old routes have no provider), then from a Pick & Drop tracking column.
// A courier typed in by hand ("Elites — BHANDARA") is named as typed, without a logo, and only
// once it has a tracking number. Store pickup and the flat courier price name nobody.

export type LabelPartnerKey = 'PATHAO' | 'PICKNDROP' | 'HELLOSERVICE' | 'OTHER'

export interface LabelPartner {
  key: LabelPartnerKey
  name: string
  /** Path under /public, or null when the partner has no logo file. */
  logo: string | null
  /** The Pick & Drop branch the parcel goes to, when the order says. */
  detail: string | null
}

export interface LabelOrder {
  shippingProvider?: string | null
  shippingOption?: string | null
  carrierTrackingId?: string | null
  pathaoOrderId?: string | null
  pndOrderId?: string | null
}

const KNOWN: Record<Exclude<LabelPartnerKey, 'OTHER'>, { name: string; logo: string }> = {
  PATHAO:       { name: 'Pathao',              logo: 'pathao.webp' },
  PICKNDROP:    { name: 'Pick & Drop',         logo: 'pick_n_drop.webp' },
  HELLOSERVICE: { name: 'Hello Service Nepal', logo: 'hello_service.png' },
}

/** The logo files a label can need, for the renderer to load once. */
export const LABEL_LOGO_FILES: string[] = Object.values(KNOWN).map(k => k.logo)

const NAME_MAX = 40
/** Words that say how the parcel leaves, not who carries it. */
const NOT_A_PARTNER = /^(manual delivery|standard courier( delivery)?|store pickup|self pickup.*)$/i

function keyFromWords(text: string): Exclude<LabelPartnerKey, 'OTHER'> | null {
  if (/^pathao\b/i.test(text)) return 'PATHAO'
  if (/^pick\s*(&|and|n)\s*drop\b/i.test(text)) return 'PICKNDROP'
  if (/^hello\s*service\b/i.test(text)) return 'HELLOSERVICE'
  return null
}

/**
 * The number on the label and in its barcode: Pathao's display id or the Pick & Drop order id
 * as before, then the partner's own id (Hello Service has no other column).
 */
export function labelTrackingId(o: LabelOrder): string | null {
  return o.pathaoOrderId || o.pndOrderId || o.carrierTrackingId || null
}

export function labelPartner(o: LabelOrder): LabelPartner | null {
  const text = (o.shippingOption ?? '').trim()
  const provider = (o.shippingProvider ?? '').trim().toUpperCase()
  const key = (provider in KNOWN ? (provider as keyof typeof KNOWN) : null)
    ?? keyFromWords(text)
    ?? (o.pndOrderId ? 'PICKNDROP' : null)

  if (key) {
    // "Pick & Drop — POKHARA": the branch. Not the Express name, which is no place.
    const after = key === 'PICKNDROP' && keyFromWords(text) === 'PICKNDROP' ? text.split(/\s+[—–-]\s+/)[1]?.trim() : undefined
    const detail = after && !/express|same-day/i.test(after) ? after.slice(0, NAME_MAX) : null
    return { key, ...KNOWN[key], detail }
  }

  if (!text || NOT_A_PARTNER.test(text) || !labelTrackingId(o)) return null
  return { key: 'OTHER', name: text.slice(0, NAME_MAX), logo: null, detail: null }
}

/**
 * The delivery partner's bare name for a customer message ("shipped via Pick & Drop"), or null
 * when the order names none of the three partners. Same reading as the label, without the
 * branch. A hand-typed courier is not named: without a tracking number the label cannot tell it
 * from words like "Express", and a message should rather say nothing than something wrong.
 */
export function partnerName(shippingProvider?: string | null, shippingOption?: string | null): string | null {
  const p = labelPartner({ shippingProvider, shippingOption })
  return p && p.key !== 'OTHER' ? p.name : null
}

// ── Logos the admin uploaded (Settings → Delivery) ───────────────────────────

/** app_settings key: `{"PATHAO":"<url>","PICKNDROP":"<url>","HELLOSERVICE":"<url>"}`, a partner left out keeps the built-in logo. */
export const DELIVERY_LOGOS_KEY = 'DELIVERY_LOGOS_JSON'

export type KnownPartnerKey = Exclude<LabelPartnerKey, 'OTHER'>

/** The partners with a logo, in the order the settings page lists them; `logo` is the built-in file under /public. */
export const LABEL_PARTNERS: { key: KnownPartnerKey; name: string; logo: string }[] =
  (Object.keys(KNOWN) as KnownPartnerKey[]).map(key => ({ key, ...KNOWN[key] }))

/** The uploaded logos from the stored JSON. Anything that is not a known partner with an http(s) or site-relative address is dropped. */
export function parseDeliveryLogos(raw: string | null | undefined): Partial<Record<KnownPartnerKey, string>> {
  const out: Partial<Record<KnownPartnerKey, string>> = {}
  if (!raw) return out
  let v: unknown
  try { v = JSON.parse(raw) } catch { return out }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const { key } of LABEL_PARTNERS) {
    const u = (v as Record<string, unknown>)[key]
    if (typeof u === 'string' && /^(https?:\/\/|\/(?!\/))[^\s"'<>]+$/i.test(u.trim())) out[key] = u.trim()
  }
  return out
}
