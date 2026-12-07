// Building the Parcel a quote is asked for. Pure, no imports beyond types.

import type { Parcel } from './types'

/** The parcel quoted when nothing better is known: a 10×10×10 cm box at 1 kg. */
export const DEFAULT_PARCEL_SIZE = { weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 }

export interface PackageSize { weightKg: number; lengthCm: number; widthCm: number; heightCm: number }

export interface PackageLine {
  quantity: number
  weight?: number | null
  length?: number | null
  width?: number | null
  height?: number | null
}

/**
 * Same rule as aggregateOrderPackage: total weight = Σ(weight × quantity); each
 * side = the longest across the items. A 0 means the products do not say.
 */
export function aggregatePackage(lines: PackageLine[]): PackageSize {
  let weightKg = 0, lengthCm = 0, widthCm = 0, heightCm = 0
  for (const l of lines) {
    if (l.weight) weightKg += l.weight * l.quantity
    if (l.length) lengthCm = Math.max(lengthCm, l.length)
    if (l.width)  widthCm  = Math.max(widthCm,  l.width)
    if (l.height) heightCm = Math.max(heightCm, l.height)
  }
  return { weightKg, lengthCm, widthCm, heightCm }
}

const positive = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

/**
 * Each side and the weight come from the cart package when it knows them, else
 * from sizes the caller gave, else the default.
 */
export function buildParcel(o: {
  cart?: PackageSize | null
  given?: Partial<Record<keyof PackageSize, unknown>>
  quantity?: number
  subtotal: number
  codAmount: number
}): Parcel {
  const pick = (k: keyof PackageSize) => positive(o.cart?.[k]) ?? positive(o.given?.[k]) ?? DEFAULT_PARCEL_SIZE[k]
  return {
    weightKg: pick('weightKg'),
    lengthCm: pick('lengthCm'),
    widthCm:  pick('widthCm'),
    heightCm: pick('heightCm'),
    quantity: positive(o.quantity) ?? 1,
    codAmount: o.codAmount,
    subtotal: o.subtotal,
  }
}
