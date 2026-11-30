/**
 * The HTML pin's rules: what is left of a page after removing the differences nobody can see,
 * and where two such pages first differ. Pure: no imports.
 *
 * normalizeHtml removes exactly this, and nothing else:
 *   - executable <script> elements and Next's flight data. Every <script type="application/ld+json">
 *     is KEPT, its JSON parsed and written back with sorted keys, so a dropped, moved or changed
 *     structured-data block is a difference and a reordered key is not;
 *   - HTML comments (React's markers);
 *   - <link> elements whose address is under /_next/ (stylesheets and chunk preloads), and every
 *     <link rel="preload">: a hint, which the stream leaves in a different place from run to run;
 *   - the order in which the parts of a streamed answer arrived: a part React sent later is read
 *     where the browser puts it, in place of the loading placeholder it replaces (completeStream);
 *   - the hashed parts of /_next/static addresses, and the `v` and `dpl` stamps of /_next/ addresses;
 *   - nonce values;
 *   - class tokens that start with `mk:`, and the class token `shop-main`;
 *   - the attributes data-shell and data-mk-*.
 * Every other element, attribute, class, and all text stay, in their order: <title>, every <meta>,
 * <link rel="canonical">, inline styles, the theme's <style>.
 *
 * A RULE FOR THE WHOLE PLAN. This may be widened only for a difference a page shows against
 * itself on two immediate runs, each with its own test. It may never be widened to ignore `id`,
 * `for`, `autocomplete`, `role`, any `aria-*` attribute, a class that is not `mk:`, or text. If a
 * later task's pin fails on one of those, the task is wrong, not the pin.
 */

// A tag's attributes, with quoted values taken whole (a value may hold '>').
const ATTRS = `((?:[^>"']|"[^"]*"|'[^']*')*)`
const SCRIPT = new RegExp(`<script\\b${ATTRS}>([\\s\\S]*?)</script\\s*>`, 'gi')
const COMMENT = /<!--[\s\S]*?-->/g
const START_TAG = new RegExp(`<([a-zA-Z][a-zA-Z0-9:-]*)${ATTRS}>`, 'g')
const ATTR = /(\s+)([^\s=>"'/]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+))?/g
const JSON_LD = /\btype\s*=\s*["']?application\/ld\+json/i

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]))
}

/** JSON-LD is kept, with its keys in one order; any other script is removed. */
function script(whole, attrs, body) {
  if (!JSON_LD.test(attrs)) return ''
  let text = body
  // '<' is written as an escape so that nothing below mistakes a string in the data for a tag.
  try { text = JSON.stringify(sortKeys(JSON.parse(body))).replace(/</g, '\\u003c') } catch { /* kept as written */ }
  return `<script${attrs}>${text}</script>`
}

const unquote = value => (/^["']/.test(value) ? value.slice(1, -1) : value)

/** → the class value without `mk:` tokens and `shop-main`, or null when nothing was removed. */
function withoutMarketClasses(value) {
  const parts = value.split(/(\s+)/) // tokens at even positions, the spaces between them at odd ones
  const out = []
  let removed = false
  let skipSpace = false
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (i % 2 === 1) { if (skipSpace) skipSpace = false; else out.push(part); continue }
    if (part.startsWith('mk:') || part === 'shop-main') {
      removed = true
      // The token goes with one of the spaces beside it: the one before, or the one after when it is first.
      if (out.length) out.pop(); else skipSpace = true
      continue
    }
    out.push(part)
  }
  return removed ? out.join('') : null
}

function attributes(attrs) {
  return attrs.replace(ATTR, (whole, space, name, equals, value) => {
    const lower = name.toLowerCase()
    if (lower === 'data-shell' || lower.startsWith('data-mk-')) return ''
    if (lower === 'nonce') return `${space}${name}=""`
    if (lower === 'class' && value !== undefined) {
      const quote = /^["']/.test(value) ? value[0] : ''
      const cleaned = withoutMarketClasses(unquote(value))
      if (cleaned === null) return whole
      // An element that had no class before may carry only market classes after.
      return cleaned === '' ? '' : `${space}${name}${equals}${quote}${cleaned}${quote}`
    }
    return whole
  })
}

function startTag(whole, name, attrs) {
  if (name.toLowerCase() === 'link') {
    const href = /\shref\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/i.exec(attrs)
    if (href && unquote(href[1]).startsWith('/_next/')) return ''
    const rel = /\srel\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/i.exec(attrs)
    if (rel && unquote(rel[1]).toLowerCase() === 'preload') return ''
  }
  return `<${name}${attributes(attrs)}>`
}

// A file under /_next/static, written plainly or inside the `url` of a /_next/image address.
const STATIC_FILE = /(?:\/_next\/static\/|%2F_next%2Fstatic%2F)[^\s"'<>,)&]*/g
const HASH = /(^|[.\-_/]|%2F)[0-9a-f]{8,}(?=$|[.\-_/?%])/gi
const NEXT_ADDRESS = /\/_next\/[^\s"'<>,)]*/g

function buildNoise(html) {
  return html
    .replace(STATIC_FILE, file => file.replace(HASH, '$1HASH'))
    .replace(NEXT_ADDRESS, address => address
      .replace(/(&amp;|&)(?:v|dpl)=[^&\s]*/g, '')
      .replace(/\?(?:v|dpl)=[^&\s]*(?:&amp;|&)?/g, (m) => (/(&amp;|&)$/.test(m) ? '?' : '')))
}

// ── A streamed answer, put together as the browser does ─────────────────────
//
// React sends a part that is not ready yet as a placeholder and its content later in the same
// answer, in a hidden <div id="S:n">, with a one-line script that moves it into place:
//   $RC("B:b","S:n")  the content of Suspense boundary B:b; it replaces the boundary's fallback,
//                     which runs from <template id="B:b"></template> to the boundary's <!--/$-->
//   $RS("S:n","P:p")  a piece of a part; it replaces <template id="P:p"></template>
// Whether a part is ready when the first bytes leave is a matter of milliseconds, so the same
// page arrives cut differently on two immediate runs (Task 1 Step 6). The page the browser ends
// with is the same, and that page is what is pinned. A fallback that was replaced is not kept.

const BOUNDARY_DONE = /\$R[CR]\("(B:[0-9a-f]+)","(S:[0-9a-f]+)"/g
const PIECE_DONE = /\$RS\("(S:[0-9a-f]+)","(P:[0-9a-f]+)"\)/g
const SUSPENSE_MARK = /<!--(\/)?\$[?!~]?-->/g

/** Where the <div> that was opened before `from` closes: → { index, length } | null. */
function closingDiv(text, from) {
  const tag = /<div\b|<\/div\s*>/gi
  tag.lastIndex = from
  let depth = 1
  for (let m; (m = tag.exec(text));) {
    if (m[0][1] !== '/') depth++
    else if (--depth === 0) return { index: m.index, length: m[0].length }
  }
  return null
}

/** Where the fallback that starts at `from` ends: the index of its boundary's closing mark, or -1. */
function fallbackEnd(text, from) {
  SUSPENSE_MARK.lastIndex = from
  let depth = 1
  for (let m; (m = SUSPENSE_MARK.exec(text));) {
    if (!m[1]) depth++
    else if (--depth === 0) return m.index
  }
  return -1
}

/** `html` has its scripts removed already; `raw` is the answer as sent, for its instructions. */
function completeStream(html, raw) {
  const target = new Map() // S:n → the placeholder (P:p) or boundary (B:b) it completes
  for (const m of raw.matchAll(PIECE_DONE)) target.set(m[1], m[2])
  for (const m of raw.matchAll(BOUNDARY_DONE)) if (!target.has(m[2])) target.set(m[2], m[1])
  if (!target.size) return html

  // Take each claimed part out of the place it was sent in.
  let page = html
  const parts = new Map()
  for (const id of target.keys()) {
    const open = `<div hidden id="${id}">`
    const at = page.indexOf(open)
    if (at < 0) continue
    const close = closingDiv(page, at + open.length)
    if (!close) continue
    parts.set(id, page.slice(at + open.length, close.index))
    page = page.slice(0, at) + page.slice(close.index + close.length)
  }

  // Put each where the browser does. A part may belong inside another that is still waiting.
  const place = (text, id, inner) => {
    const mark = `<template id="${target.get(id)}"></template>`
    const at = text.indexOf(mark)
    if (at < 0) return null
    if (target.get(id).startsWith('P:')) return text.slice(0, at) + inner + text.slice(at + mark.length)
    const end = fallbackEnd(text, at + mark.length)
    return end < 0 ? null : text.slice(0, at) + inner + text.slice(end)
  }
  for (let moved = true; moved && parts.size;) {
    moved = false
    for (const id of [...parts.keys()]) {
      const inner = parts.get(id)
      const inPage = place(page, id, inner)
      if (inPage !== null) { page = inPage; parts.delete(id); moved = true; continue }
      for (const other of parts.keys()) {
        if (other === id) continue
        const inOther = place(parts.get(other), id, inner)
        if (inOther === null) continue
        parts.set(other, inOther); parts.delete(id); moved = true
        break
      }
    }
  }
  // Anything that found no place is kept as it was sent, so it is never dropped silently.
  for (const [id, inner] of parts) page += `<div hidden id="${id}">${inner}</div>`
  return page
}

/** What is left after removing differences nobody can see. */
export function normalizeHtml(html) {
  const raw = String(html)
  return buildNoise(completeStream(raw.replace(SCRIPT, script), raw)
    .replace(COMMENT, '')
    .replace(START_TAG, startTag))
}

const chunks = text => (text === '' ? [] : text.split(/(?=<)/))

/**
 * Where two normalized pages first differ: → null | { line, before, after }.
 * A "line" is one tag with the text that follows it, counted from 1; `before` or `after` is null
 * where that page has ended.
 */
export function firstDifference(a, b) {
  if (a === b) return null
  const x = chunks(a)
  const y = chunks(b)
  const length = Math.max(x.length, y.length)
  for (let i = 0; i < length; i++) {
    if (x[i] !== y[i]) return { line: i + 1, before: x[i] ?? null, after: y[i] ?? null }
  }
  return null
}
