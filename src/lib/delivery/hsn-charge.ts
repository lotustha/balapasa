// What the customer pays for Hello Service: the way Hello Service bills the merchant.
// Pure: no imports.

export const HSN_MAX_WEIGHT_KG = 25

/**
 * The charge for a parcel of `weightKg` at base price `base` (75 in the valley, 150 outside by
 * default). Weight is rounded up to a whole kg, minimum 1. Up to 2 kg: the base. Above 2 kg:
 * base x kg / 2, rounded up. Above 25 kg Hello Service is not offered: null.
 */
export function hsnCharge(base: number, weightKg: number): number | null {
  if (!Number.isFinite(weightKg) || weightKg > HSN_MAX_WEIGHT_KG) return null
  const kg = Math.max(1, Math.ceil(weightKg))
  if (kg <= 2) return base
  return Math.ceil((base * kg) / 2)
}
