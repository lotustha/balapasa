/* global document, getComputedStyle, Node, CSS */
/**
 * The page check of the Marketplace look, evaluated inside a page by the browse tool
 * (`browse eval scripts/look/page-audit.js`, or by shoot.mjs). It returns, as a JSON string,
 * a list of findings, each { rule, where, detail }:
 *
 *   page-wider       the document is wider than the window (the page scrolls sideways)
 *   sticks-out       an element reaches past the window's edge outside a scroller that holds it
 *   small-target     a control under 44 by 44 px that is not a link inside running text
 *   small-text       visible text under 12px
 *   no-label         an input, select or textarea with no label
 *   no-name          a button or link with no text and no accessible name
 *   no-alt           an img with no alt attribute (alt="" is a decorative picture and is fine)
 *   contrast         visible text under 4.5:1 against the solid colour behind it
 *   contrast-unknown text over a picture or gradient: the ratio cannot be measured, a person must look
 *   emoji            an emoji character in visible text (not inside [data-admin-text]: words an admin typed)
 *
 * It reports and changes nothing. With no document (a test evaluating this file in Node) it
 * hands back its copy of the rules instead; audit-rules.test.mjs holds that copy to
 * audit-rules.mjs, the version with tests.
 */
;(function () {
  // ── The rules: a copy of audit-rules.mjs ─────────────────────────────────────────────────
  function parseColor(css) {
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
  function relativeLuminance({ r, g, b }) {
    const [lr, lg, lb] = [r, g, b].map(v => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
  }
  function composite(top, under) {
    const a = top.a
    return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 }
  }
  const asColor = c => (typeof c === 'string' ? parseColor(c) : c)
  function contrastOf(fg, bg) {
    const back = asColor(bg)
    const solidBack = back.a < 1 ? composite(back, { r: 255, g: 255, b: 255, a: 1 }) : back
    const front = asColor(fg)
    const seen = front.a < 1 ? composite(front, solidBack) : front
    const la = relativeLuminance(seen)
    const lb = relativeLuminance(solidBack)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }
  function tooSmall({ width, height, inText }) {
    if (inText) return false
    return width < 44 || height < 44
  }
  const NO_LABEL_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image'])
  const said = v => typeof v === 'string' && v.trim() !== ''
  function needsLabel(el) {
    if (el.tag === 'input' && NO_LABEL_TYPES.has(String(el.type ?? 'text').toLowerCase())) return false
    if (el.labelFor || el.wrapped || el.ariaLabelledby) return false
    if (said(el.ariaLabel) || said(el.title)) return false
    return true
  }
  function needsName(el) {
    if (said(el.text) || said(el.ariaLabel) || said(el.title) || said(el.imgAlt)) return false
    if (el.ariaLabelledby) return false
    return true
  }
  const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️/u
  function hasEmoji(text) {
    return EMOJI.test(String(text ?? ''))
  }

  const rules = { parseColor, relativeLuminance, composite, contrastOf, tooSmall, needsLabel, needsName, hasEmoji }
  if (typeof document === 'undefined') return rules

  // ── The walk ─────────────────────────────────────────────────────────────────────────────
  const MAX_PER_RULE = 25
  const findings = []
  const counts = {}
  const add = (rule, el, detail) => {
    counts[rule] = (counts[rule] ?? 0) + 1
    if (counts[rule] <= MAX_PER_RULE) findings.push({ rule, where: where(el), detail })
  }
  function where(el) {
    if (!el || el === document) return 'document'
    const parts = []
    for (let node = el; node && node.nodeType === 1 && parts.length < 3; node = node.parentElement) {
      let part = node.tagName.toLowerCase()
      if (node.id) { parts.unshift(`${part}#${node.id}`); break }
      const classes = [...node.classList].filter(c => !c.includes(':')).slice(0, 2)
      if (classes.length) part += '.' + classes.join('.')
      parts.unshift(part)
    }
    return parts.join(' > ')
  }
  const snippet = el => (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)

  // Not part of the store: the dev overlay, the pictures' own masks.
  const ignored = el => !!el.closest('nextjs-portal, [data-shoot-mask], script, style, noscript, template, head')
  const style = el => getComputedStyle(el)
  function visible(el) {
    const s = style(el)
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1) return false
    // The sr-only pattern: clipped to nothing.
    if (s.position === 'absolute' && (s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clipPath === 'inset(50%)')) return false
    // A panel slid out of the window (a closed drawer): under a tenth of it is inside.
    const inside = Math.min(r.right, vw) - Math.max(r.left, 0)
    if (inside < r.width * 0.1) return false
    for (let node = el; node; node = node.parentElement) {
      const ns = style(node)
      if (ns.display === 'none' || ns.visibility === 'hidden' || Number(ns.opacity) === 0) return false
    }
    // Inside a closed <details> only its summary is drawn; the rest is not rendered (a folded
    // footer group), although the browser still reports a box for it.
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) {
      const summary = [...d.children].find(c => c.tagName === 'SUMMARY')
      if (!summary || !summary.contains(el)) return false
    }
    return true
  }
  const ownText = el => [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim()

  const vw = document.documentElement.clientWidth
  const docWidth = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0)
  if (docWidth > vw + 1) add('page-wider', document, `the page is ${docWidth}px wide in a ${vw}px window`)

  // A scroller holds what is inside it: a shelf, a chip row, anything clipped or scrolling sideways.
  function heldByScroller(el) {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const ox = style(node).overflowX
      if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true
      if (node.classList.contains('mk-shelf')) return true
    }
    return false
  }
  // A link inside running text: inline, and its block has words besides the link's.
  function inText(el) {
    if (el.tagName !== 'A') return false
    if (!style(el).display.startsWith('inline') || style(el).display === 'inline-flex' || style(el).display === 'inline-block') return false
    let block = el.parentElement
    while (block && style(block).display.startsWith('inline')) block = block.parentElement
    if (!block) return false
    return (block.innerText || '').trim().length > (el.innerText || '').trim().length + 1
  }
  function labelledBy(el) {
    if (el.id) {
      try { if (document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true } catch { /* odd id */ }
    }
    return false
  }
  // The solid colour behind an element, laying see-through backgrounds on each other; null when a picture or gradient is in the way.
  function background(el) {
    const layers = []
    for (let node = el; node; node = node.parentElement) {
      const s = style(node)
      if (s.backgroundImage && s.backgroundImage !== 'none') return null
      const c = parseColor(s.backgroundColor)
      if (c && c.a > 0) {
        layers.push(c)
        if (c.a >= 1) break
      }
    }
    let seen = { r: 255, g: 255, b: 255, a: 1 }
    for (const layer of layers.reverse()) seen = layer.a >= 1 ? layer : composite(layer, seen)
    return seen
  }

  const stuck = new Set()
  const all = document.body ? document.body.querySelectorAll('*') : []
  for (const el of all) {
    if (ignored(el) || !visible(el)) continue
    const tag = el.tagName.toLowerCase()
    const r = el.getBoundingClientRect()
    const s = style(el)

    if ((r.right > vw + 1 || r.left < -1) && s.position !== 'fixed' && !heldByScroller(el)) {
      if (![...stuck].some(parent => parent.contains(el))) {
        stuck.add(el)
        add('sticks-out', el, `from ${Math.round(r.left)} to ${Math.round(r.right)} in a ${vw}px window`)
      }
    }

    const isControl = tag === 'button' || (tag === 'a' && el.hasAttribute('href')) || tag === 'select' || tag === 'textarea' || tag === 'summary' ||
      (tag === 'input' && el.type !== 'hidden') || el.getAttribute('role') === 'button'
    if (isControl) {
      let box = r
      if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
        const label = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null)
        if (label) box = label.getBoundingClientRect()
      }
      if (tooSmall({ width: box.width, height: box.height, inText: inText(el) })) {
        add('small-target', el, `${Math.round(box.width)} by ${Math.round(box.height)} px: ${snippet(el) || el.getAttribute('aria-label') || tag}`)
      }
    }

    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const described = {
        tag, type: el.getAttribute('type') ?? 'text', labelFor: labelledBy(el), wrapped: !!el.closest('label'),
        ariaLabel: el.getAttribute('aria-label'), ariaLabelledby: !!el.getAttribute('aria-labelledby'), title: el.getAttribute('title'),
      }
      if (needsLabel(described)) add('no-label', el, `${tag}${el.name ? ` name=${el.name}` : ''}${el.placeholder ? ` placeholder "${el.placeholder}"` : ''}`)
    }

    if (tag === 'button' || (tag === 'a' && el.hasAttribute('href')) || el.getAttribute('role') === 'button') {
      const img = el.querySelector('img[alt]')
      const svgTitle = el.querySelector('svg title, svg[aria-label]')
      const named = {
        text: el.innerText, ariaLabel: el.getAttribute('aria-label'), ariaLabelledby: !!el.getAttribute('aria-labelledby'), title: el.getAttribute('title'),
        imgAlt: img ? img.getAttribute('alt') : svgTitle ? (svgTitle.textContent || svgTitle.getAttribute('aria-label')) : null,
      }
      if (needsName(named)) add('no-name', el, `${tag} with no name${el.getAttribute('href') ? ` (${el.getAttribute('href')})` : ''}`)
    }

    if (tag === 'img' && !el.hasAttribute('alt')) add('no-alt', el, el.getAttribute('src')?.slice(0, 80) ?? 'img')

    const text = ownText(el)
    if (text) {
      const size = parseFloat(s.fontSize)
      if (size < 12) add('small-text', el, `${size}px: "${text.slice(0, 40)}"`)
      // Words an admin typed (the announcement strip, marked data-admin-text in Marketplace) are
      // content, kept as written; the rule is about icons the layout draws.
      if (hasEmoji(text) && !el.closest('[data-admin-text]')) add('emoji', el, `"${text.slice(0, 40)}"`)
      const fg = parseColor(s.color)
      const bg = background(el)
      if (!fg) continue
      if (bg === null) add('contrast-unknown', el, `"${text.slice(0, 40)}" over a picture or gradient`)
      else {
        const ratio = contrastOf(fg, bg)
        if (ratio < 4.5) add('contrast', el, `${ratio.toFixed(2)}:1, ${s.color} on rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)}): "${text.slice(0, 40)}"`)
      }
    }
  }
  for (const [rule, n] of Object.entries(counts)) {
    if (n > MAX_PER_RULE) findings.push({ rule, where: 'page', detail: `and ${n - MAX_PER_RULE} more` })
  }
  return JSON.stringify(findings)
})()
