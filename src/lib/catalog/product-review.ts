// The staff review queue's rules and words: what a decision must carry, whether it is still about
// what the reviewer saw, and how the queue names things. Pure and import-free, so node:test reads
// it and the client component shares it with the routes.

export const REVIEW_NOTE = { min: 3, max: 500 } as const

/** A product resubmitted (or decided by somebody else) since the reviewer opened it. */
export const STALE_REVIEW = 'This product changed. Load it again.'

const NOTE_NEEDED = `Write a note for the seller, ${REVIEW_NOTE.min} to ${REVIEW_NOTE.max} characters.`
const NO_CHOICE = 'Choose Approve or Not approved.'
const NO_SUBMISSION = 'Load this product again before deciding.'

export type ReviewKind = 'new' | 'edit'

/** The reviewed fields in the order the queue shows them (the seller form's order). */
export const REVIEW_FIELDS = ['name', 'description', 'images', 'videoUrl', 'categoryId'] as const
export type ReviewField = typeof REVIEW_FIELDS[number]

export const REVIEW_FIELD_LABELS: Record<ReviewField, string> = {
  name: 'Name', description: 'Description', images: 'Pictures', videoUrl: 'Video', categoryId: 'Category',
}

export type ReviewDecision = { approve: boolean; note: string | null; submittedAt: string | null }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * A decision as staff sent it: `approve`, the `submittedAt` of the version they were shown (null
 * when the product had none), and for Not approved a note of 3 to 500 characters. An approval
 * keeps no note.
 */
export function readReviewDecision(body: unknown): { ok: true; decision: ReviewDecision } | { ok: false; error: string } {
  if (!isRecord(body) || typeof body.approve !== 'boolean') return { ok: false, error: NO_CHOICE }
  if (!('submittedAt' in body)) return { ok: false, error: NO_SUBMISSION }
  let submittedAt: string | null = null
  if (body.submittedAt !== null) {
    const when = typeof body.submittedAt === 'string' ? new Date(body.submittedAt) : null
    if (!when || Number.isNaN(when.getTime())) return { ok: false, error: NO_SUBMISSION }
    submittedAt = when.toISOString()
  }
  if (body.approve) return { ok: true, decision: { approve: true, note: null, submittedAt } }
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  if (note.length < REVIEW_NOTE.min || note.length > REVIEW_NOTE.max) return { ok: false, error: NOTE_NEEDED }
  return { ok: true, decision: { approve: false, note, submittedAt } }
}

/** True when the saved submittedAt is the one the reviewer was shown, to the millisecond. */
export function sameSubmission(saved: Date | null, sent: string | null): boolean {
  if (saved === null || sent === null) return saved === null && sent === null
  return saved.getTime() === new Date(sent).getTime()
}

export function reviewKindLabel(kind: ReviewKind): string {
  return kind === 'new' ? 'New product' : 'Change'
}

/** The reviewed fields a set of values holds, in the queue's order. */
export function changedFields(values: unknown): ReviewField[] {
  if (!isRecord(values)) return []
  return REVIEW_FIELDS.filter(f => f in values)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e: string) => ENTITIES[e])

/**
 * Every picture and link address a description holds, in order and once each. plainText drops
 * them, and the page shows them, so the queue lists them beside the text: approving shows the
 * reviewer everything that goes live.
 */
export function descriptionAddresses(html: string | null | undefined): { pictures: string[]; links: string[] } {
  const text = String(html ?? '')
  const found = (tag: string, attr: string) => {
    const out: string[] = []
    for (const m of text.matchAll(new RegExp(`<${tag}\\b[^>]*?\\s${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'gi'))) {
      const address = decode((m[1] ?? m[2] ?? m[3] ?? '').trim())
      if (address && !out.includes(address)) out.push(address)
    }
    return out
  }
  return { pictures: found('img', 'src'), links: found('a', 'href') }
}

/**
 * What the queue draws under a description's text: a labelled list of the picture addresses and
 * one of the link addresses, each only when it has any.
 */
export function descriptionLists(html: string | null | undefined): { label: string; addresses: string[] }[] {
  const { pictures, links } = descriptionAddresses(html)
  return [
    { label: 'Pictures in the description', addresses: pictures },
    { label: 'Links in the description', addresses: links },
  ].filter(list => list.addresses.length > 0)
}

/** One active product block of a shop, as the queue shows it beside the shop's waiting products. */
export type ShopBlockLine = { name: string; reason: string }

/**
 * The active product blocks read for the queue, grouped by shop: each shop's lines in the order
 * read. A shop with none gets an empty list.
 */
export function shopBlocksByShop(
  rows: { shopId: string | null; productName: string; reason: string }[],
): (shopId: string) => ShopBlockLine[] {
  const by = new Map<string, ShopBlockLine[]>()
  for (const row of rows) {
    if (!row.shopId) continue
    const list = by.get(row.shopId) ?? []
    list.push({ name: row.productName, reason: row.reason })
    by.set(row.shopId, list)
  }
  return shopId => [...(by.get(shopId) ?? [])]
}

/** The heading over a waiting product's shop blocks, or null when the shop has none. */
export function shopBlocksHeading(blocks: readonly ShopBlockLine[]): string | null {
  if (blocks.length === 0) return null
  return blocks.length === 1
    ? 'This shop has 1 blocked product. Check this is not the same item listed again.'
    : `This shop has ${blocks.length} blocked products. Check this is not one of them listed again.`
}

/** A seller's description (HTML from the rich text editor) as plain text, for staff to read safely. */
export function plainText(html: string | null | undefined): string {
  return String(html ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e: string) => ENTITIES[e])
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
}
