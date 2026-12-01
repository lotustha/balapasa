/**
 * State attributes that only the Marketplace form of a shared control carries. The Classic
 * pages are pinned byte for byte (an aria-* attribute there would be a Classic change the spec
 * rules out), so in Classic these give nothing; React leaves an absent attribute out.
 */

/** A toggle button: whether it is on. */
export const pressedAttrs = (mk: boolean, on: boolean): { 'aria-pressed'?: boolean } =>
  (mk ? { 'aria-pressed': on } : {})

/** A button that is one choice of a role="radiogroup": a radio, and whether it is checked. */
export const radioAttrs = (mk: boolean, on: boolean): { role?: 'radio'; 'aria-checked'?: boolean } =>
  (mk ? { role: 'radio', 'aria-checked': on } : {})
