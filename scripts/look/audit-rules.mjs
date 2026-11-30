/**
 * The rules of the page check (page-audit.js), as plain functions a test can hold. The colour
 * maths is the same as src/lib/theme/color.ts (WCAG relative luminance and contrast), restated
 * for colours as a browser reports them: rgb(), rgba(), hex, with transparency.
 *
 * page-audit.js runs inside the page and cannot import anything, so it carries a copy of these
 * functions; audit-rules.test.mjs evaluates that file and holds its copy to this one.
 *
 * Pure, no imports.
 */

/** A CSS colour as computed styles give it → { r, g, b, a } (0-255, alpha 0-1), or null for anything else. */
export function parseColor(css) {
  const text = String(css ?? '').trim().toLowerCase()
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  let m = /^#([0-9a-f]{3,8})$/.exec(text)
  if (m) {
    let hex = m[1]
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map(ch => ch + ch).join('')
    if (hex.length !== 6 && hex.length !== 8) return null
    const n = i => parseInt(hex.slice(i, i + 2), 16)
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(text)
  if (m) {
    let a = 1
    if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a }
  }
  return null
}

/** WCAG relative luminance of { r, g, b }, 0 (black) to 1 (white). */
export function relativeLuminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

/** `top` laid over `under` (which is taken as solid): the colour a person sees. */
export function composite(top, under) {
  const a = top.a
  return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 }
}

const asColor = c => (typeof c === 'string' ? parseColor(c) : c)

/** WCAG contrast of text colour `fg` on background `bg` (strings or { r, g, b, a }); a see-through text colour is laid on the background first. */
export function contrastOf(fg, bg) {
  const back = asColor(bg)
  const solidBack = back.a < 1 ? composite(back, { r: 255, g: 255, b: 255, a: 1 }) : back
  const front = asColor(fg)
  const seen = front.a < 1 ? composite(front, solidBack) : front
  const la = relativeLuminance(seen)
  const lb = relativeLuminance(solidBack)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** A control a finger cannot reliably hit: under 44 by 44 px, unless it is a link inside running text. */
export function tooSmall({ width, height, inText }) {
  if (inText) return false
  return width < 44 || height < 44
}

const NO_LABEL_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image'])
const said = v => typeof v === 'string' && v.trim() !== ''

/**
 * Whether a form field is missing its label. `el` describes it:
 * { tag, type, labelFor (a <label for> names it), wrapped (inside a <label>), ariaLabel, ariaLabelledby, title }.
 * A placeholder is not a label.
 */
export function needsLabel(el) {
  if (el.tag === 'input' && NO_LABEL_TYPES.has(String(el.type ?? 'text').toLowerCase())) return false
  if (el.labelFor || el.wrapped || el.ariaLabelledby) return false
  if (said(el.ariaLabel) || said(el.title)) return false
  return true
}

/** Whether a button or link has no name a screen reader can say: { text, ariaLabel, ariaLabelledby, title, imgAlt }. */
export function needsName(el) {
  if (said(el.text) || said(el.ariaLabel) || said(el.title) || said(el.imgAlt)) return false
  if (el.ariaLabelledby) return false
  return true
}

// Pictures drawn as emoji by default, or any pictograph asked to be drawn as one (U+FE0F).
// Not \p{Extended_Pictographic} alone: that also matches the copyright and trade mark signs.
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️/u

/** Whether visible text holds an emoji character (used as an icon, which the look forbids). */
export function hasEmoji(text) {
  return EMOJI.test(String(text ?? ''))
}
