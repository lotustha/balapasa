// The three pages a print request can answer with, and the headers they are served under.
// Pure text building: no imports, so `node --test` and the middleware can both load it.
//
// Two rules hold for everything here:
//   1. Every value put into our own HTML goes through esc(). The only text that is not escaped
//      is `parts` in darazPage: Daraz's own documents, already through tidy() in
//      scripts/daraz/documents.mjs, and only ever sent under printHeaders().
//   2. The only script on any page is ours, carries the nonce, and does nothing but print.

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text for an HTML text node or a quoted attribute. */
export function esc(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value).replace(/[&<>"']/g, ch => ENTITIES[ch])
}

/** An image address we are willing to load: https with a host, nothing else. */
export function httpsUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!/^https:\/\/[^/\s]/i.test(text)) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && url.hostname ? url.href : null
  } catch {
    return null
  }
}

/** A nonce goes into a header and an attribute; anything but these characters could add to either. */
function checkedNonce(nonce: string): string {
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9+/_=-]{1,200}$/.test(nonce)) throw new Error('Not a usable nonce')
  return nonce
}

/**
 * The headers of every print response. `sandbox` without allow-same-origin gives the page an
 * origin of its own (no session, no opener); script-src lets only our nonce'd script run.
 * These do not stop a <meta http-equiv=refresh> while allow-scripts is on: tidy() removes
 * every <meta> from Daraz's parts before they reach darazPage.
 */
export function printHeaders(nonce: string): Record<string, string> {
  const n = checkedNonce(nonce)
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': [
      'sandbox allow-scripts allow-modals',
      "default-src 'none'",
      `script-src 'nonce-${n}'`,
      "style-src 'unsafe-inline'",
      'img-src data: https:',
      "font-src 'none'",
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
  }
}

/** order: the Daraz order number, or '' for a general line (a stale copy). */
export interface Notice { order: string; text: string }

/** Daraz sends its documents without a doctype. Task 9 decides whether this becomes '<!DOCTYPE html>'. */
export const DARAZ_DOCTYPE = ''

/** What Daraz itself puts between two documents of one answer. The same text as SEPARATOR in documents.mjs. */
const DARAZ_SEPARATOR = "\n<hr style='page-break-after: always;border-top: 3px dashed;'/>\n"

// Wires the Print button and, for data-auto="1" only, opens the print dialog once the page has loaded.
// It sits before any Daraz markup, so the button is found by a click on the document, not by id lookup now.
const PRINT_SCRIPT =
  "(function(){var s=document.currentScript;var auto=!!s&&s.getAttribute('data-auto')==='1';" +
  'function go(){try{window.print()}catch(e){}}' +
  "document.addEventListener('click',function(e){var t=e.target;while(t&&t.nodeType===1){if(t.id==='bp-print'){go();return}t=t.parentNode}});" +
  "if(auto){window.addEventListener('load',function(){setTimeout(go,300)})}})();"

function scriptTag(nonce: string, notices: Notice[]): string {
  return `<script nonce="${esc(checkedNonce(nonce))}" data-auto="${notices.length === 0 ? '1' : '0'}">${PRINT_SCRIPT}</script>`
}

function noticeItems(notices: Notice[]): string {
  return notices.map(n => {
    const order = n.order ? `<strong>${esc(n.order)}</strong> ` : ''
    return `<li>${order}${esc(n.text)}</li>`
  }).join('')
}

function leftOut(notices: Notice[]): string {
  if (notices.length === 0) return ''
  return `\n<div class="bp-leftout"><div class="bp-leftout-title">Not in this print</div><ul>${noticeItems(notices)}</ul></div>`
}

// No "font-size" in the Daraz page's rules: with the seller's own label stock the page must not
// name a size anywhere, and the font shorthand keeps that easy to check.
const BAR_FONT = "'Segoe UI', Arial, sans-serif"

// The bar is the first thing on the page and scrolls away with it. It is never pinned to the
// window: it holds the whole list of orders left out, and a pinned bar taller than the window
// (thirty orders, or five lines on a phone) would cover every document under it. It is positioned
// only so that its z-index holds against anything Daraz's markup positions over it.
function barCss(): string {
  return `
.bp-bar { position: relative; z-index: 2147483647; box-sizing: border-box; margin: 0 0 12px; padding: 12px 16px; background: #f0fdf4; color: #111; border-bottom: 2px solid #16A34A; font: 14px/1.45 ${BAR_FONT}; text-align: left; }
.bp-bar * { box-sizing: border-box; }
.bp-bar-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.bp-bar-title { font: 700 16px/1.3 ${BAR_FONT}; }
.bp-bar-summary { color: #166534; }
#bp-print { margin-left: auto; min-height: 44px; padding: 0 20px; border: 0; border-radius: 8px; background: #16A34A; color: #fff; font: 700 15px/1 ${BAR_FONT}; cursor: pointer; }
.bp-bar-hint, .bp-bar-copy { margin-top: 4px; color: #444; font: 12px/1.45 ${BAR_FONT}; }
.bp-bar-notices { margin: 8px 0 0; padding: 8px 12px 8px 28px; background: #fffbeb; border: 1px solid #f59e0b; border-radius: 6px; color: #111; font: 13px/1.5 ${BAR_FONT}; }
.bp-bar-notices li { margin: 2px 0; }`
}

function leftOutCss(): string {
  return `
.bp-leftout { display: none; }
@media print {
  .bp-leftout { display: block; break-before: page; page-break-before: always; padding: 5mm; color: #000; background: #fff; font: 11px/1.5 ${BAR_FONT}; text-align: left; }
  .bp-leftout-title { margin-bottom: 3mm; font: 700 14px/1.3 ${BAR_FONT}; }
  .bp-leftout ul { margin: 0; padding-left: 5mm; }
  .bp-leftout li { margin-bottom: 1.5mm; break-inside: avoid; page-break-inside: avoid; }
}`
}

type DarazPaper = 'printer' | '115x160' | 'a4' | 'a4x2'

// Two labels a sheet. Each Daraz label is one .cn-html-body box of 115 by 160 mm with a separator
// after it. Side by side, and with the separator after every odd label taken out, the second
// label stays on the sheet and the separator after it starts the next one.
function twoUpCss(): string {
  return `
  .cn-html-body { display: inline-block; vertical-align: top; margin: 0 5mm 0 0; }
  hr:nth-of-type(odd) { display: none; }`
}

function pageRule(kind: 'label' | 'invoice', paper: DarazPaper): string {
  if (kind === 'invoice' || paper === 'a4') return '@page { size: A4; margin: 8mm; }'
  // Two 115 by 160 mm labels side by side need 235 by 160 mm; A4 on its side leaves 281 by 194.
  if (paper === 'a4x2') return '@page { size: A4 landscape; margin: 8mm; }'
  if (paper === '115x160') return '@page { size: 115mm 160mm; margin: 0; }'
  // The seller's own label stock: no size, so the browser's print dialog keeps its paper picker.
  return '@page { margin: 0; }'
}

function paperLine(kind: 'label' | 'invoice', paper: DarazPaper): string {
  if (kind === 'invoice' || paper === 'a4') return 'Prints on A4.'
  if (paper === 'a4x2') return 'Prints two labels on each A4 sheet, turned on its side.'
  if (paper === '115x160') return 'Page size is set to 115 by 160 mm.'
  return 'Choose your label size in the print dialog.'
}

function bar(title: string, summary: string, lines: string[], copyLines: string[], notices: Notice[]): string {
  return `<div class="bp-bar"><div class="bp-bar-head"><span class="bp-bar-title">${esc(title)}</span>` +
    (summary ? `<span class="bp-bar-summary">${esc(summary)}</span>` : '') +
    `<button type="button" id="bp-print">Print</button></div>` +
    lines.map(line => `<div class="bp-bar-hint">${esc(line)}</div>`).join('') +
    copyLines.map(line => `<div class="bp-bar-copy">${esc(line)}</div>`).join('') +
    (notices.length ? `<ul class="bp-bar-notices">${noticeItems(notices)}</ul>` : '') +
    `</div>`
}

/**
 * Daraz's labels or invoices under our bar. `parts` must each have been through tidy(); they are
 * inserted as given. Send only with printHeaders(nonce).
 */
export function darazPage(input: {
  kind: 'label' | 'invoice'; paper: DarazPaper; nonce: string
  title: string; summary: string; copyLines: string[]; parts: string[]; notices: Notice[]
}): string {
  const { kind, paper, notices } = input
  const style = `${pageRule(kind, paper)}${barCss()}${notices.length ? leftOutCss() : ''}
@media print {
  body { margin: 0; }
  .bp-bar { display: none; }
  hr { visibility: hidden; height: 0; margin: 0; padding: 0; border: 0 !important; page-break-after: always; break-after: page; }${kind === 'label' && paper === 'a4x2' ? twoUpCss() : ''}
}`
  // Two meta tags, both ours: the charset, and the viewport, without which a phone lays the page
  // out some 980px wide and shrinks the bar past reading. Neither is http-equiv; every <meta> of
  // Daraz's own is gone before its parts get here (tidy()).
  return DARAZ_DOCTYPE +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${esc(input.title)}</title>` +
    `<style>${style}\n</style>` +
    scriptTag(input.nonce, notices) + '\n' +
    bar(input.title, input.summary, ['If nothing happens, press Ctrl+P.', paperLine(kind, paper)], input.copyLines, notices) + '\n' +
    input.parts.join(DARAZ_SEPARATOR) +
    leftOut(notices)
}

const PICK_CSS = `
@page { size: A4; margin: 10mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; color: #111; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.bp-sheet { max-width: 190mm; margin: 0 auto; padding: 4mm; }
.bp-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 2mm 6mm; border-bottom: 2px solid #111; padding-bottom: 3mm; }
.bp-brand { font-size: 18px; font-weight: 900; color: #16A34A; overflow-wrap: anywhere; }
.bp-doc { text-align: right; margin-left: auto; }
.bp-doc-title { font-size: 20px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; }
.bp-muted { font-size: 11px; color: #555; }
.bp-copy { margin-top: 2mm; font-size: 11px; color: #444; }
.bp-section { margin: 5mm 0 2mm; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; color: #16A34A; break-after: avoid; page-break-after: avoid; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th { background: #16A34A; color: #fff; font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; text-align: left; padding: 1.5mm 2mm; }
td { border-bottom: 1px solid #ccc; padding: 1.5mm 2mm; vertical-align: middle; overflow-wrap: anywhere; }
.bp-thumb { width: 16mm; }
.bp-thumb-box { width: 12mm; height: 12mm; border: 1px solid #ddd; border-radius: 1mm; overflow: hidden; background: #f4f4f4; }
.bp-thumb-box img { display: block; width: 12mm; height: 12mm; object-fit: cover; }
.bp-item-name { font-weight: 700; }
.bp-sku { width: 36mm; font-family: monospace; font-size: 11px; }
.bp-qty { width: 14mm; text-align: center; font-size: 15px; font-weight: 900; }
th.bp-qty { font-size: 10px; }
.bp-tick { width: 12mm; text-align: center; }
.bp-box { display: inline-block; width: 4mm; height: 4mm; border: 1.5px solid #111; border-radius: 0.6mm; vertical-align: middle; background: #fff; }
.bp-order { padding: 2.5mm 0; border-bottom: 1px dashed #999; break-inside: avoid; page-break-inside: avoid; }
.bp-order-head { display: flex; gap: 3mm; align-items: flex-start; }
.bp-idx { width: 8mm; height: 8mm; border: 1.5px solid #111; border-radius: 4px; display: flex; align-items: center; justify-content: center; font-weight: 900; flex-shrink: 0; }
.bp-order-main { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.bp-order-no { font-family: monospace; font-weight: 800; font-size: 12px; }
.bp-order-who { font-size: 11px; color: #444; line-height: 1.4; }
.bp-track { font-family: monospace; font-size: 10px; color: #16A34A; font-weight: 700; }
.bp-packed { flex-shrink: 0; font-size: 11px; font-weight: 700; white-space: nowrap; }
.bp-order-items { margin: 1.5mm 0 0; padding: 0 0 0 11mm; list-style: none; font-size: 11px; line-height: 1.8; }
.bp-order-items .bp-box { margin-right: 2mm; width: 3.4mm; height: 3.4mm; }
.bp-totals { margin-top: 4mm; padding-top: 3mm; border-top: 2px solid #111; text-align: right; font-size: 13px; }
@media print {
  .bp-bar { display: none; }
  .bp-sheet { max-width: none; padding: 0; }
}`

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`
}

function withVariation(name: string, variation: string): string {
  return variation ? `${name} · ${variation}` : name
}

/** Our own batch pick list, A4. Every value is escaped; only https thumbnails are loaded. Send only with printHeaders(nonce). */
export function pickListPage(input: {
  nonce: string; vendorName: string; shopNames: string[]; printedAt: string; copyLines: string[]
  lines: { sku: string; name: string; variation: string; image: string | null; quantity: number }[]
  orders: { externalId: string; shopName: string; customerName: string; city: string; trackingCodes: string[]; items: { name: string; variation: string; quantity: number }[] }[]
  notices: Notice[]
}): string {
  const { notices, lines, orders } = input
  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0)
  const brand = [input.vendorName, ...input.shopNames].filter(Boolean).join(' · ')
  const counts = `${plural(orders.length, 'order')} · ${plural(itemCount, 'item')}`

  const lineRows = lines.map(line => {
    const src = httpsUrl(line.image)
    const img = src ? `<img src="${esc(src)}" alt="">` : ''
    return `<tr><td class="bp-thumb"><div class="bp-thumb-box">${img}</div></td>` +
      `<td><span class="bp-item-name">${esc(line.name)}</span>${line.variation ? ` · ${esc(line.variation)}` : ''}</td>` +
      `<td class="bp-sku">${esc(line.sku)}</td>` +
      `<td class="bp-qty">${esc(line.quantity)}</td>` +
      `<td class="bp-tick"><span class="bp-box"></span></td></tr>`
  }).join('\n')

  const orderBlocks = orders.map((order, idx) => {
    const who = [order.shopName, [order.customerName, order.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')
    const codes = order.trackingCodes.filter(Boolean)
    return `<div class="bp-order"><div class="bp-order-head"><div class="bp-idx">${idx + 1}</div>` +
      `<div class="bp-order-main"><div class="bp-order-no">#${esc(order.externalId)}</div>` +
      `<div class="bp-order-who">${esc(who)}</div>` +
      (codes.length ? `<div class="bp-track">${esc(codes.join(', '))}</div>` : '') +
      `</div><div class="bp-packed">Packed <span class="bp-box"></span></div></div>` +
      `<ul class="bp-order-items">` +
      order.items.map(it => `<li><span class="bp-box"></span><strong>${esc(it.quantity)} ×</strong> ${esc(withVariation(it.name, it.variation))}</li>`).join('') +
      `</ul></div>`
  }).join('\n')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pick list</title>
<style>${PICK_CSS}${barCss()}${notices.length ? leftOutCss() : ''}
</style>
${scriptTag(input.nonce, notices)}
</head>
<body>
${bar('Pick list', counts, ['If nothing happens, press Ctrl+P.', 'Prints on A4.'], input.copyLines, notices)}
<div class="bp-sheet">
<div class="bp-header"><div><div class="bp-brand">${esc(brand)}</div></div>
<div class="bp-doc"><div class="bp-doc-title">Pick list</div><div class="bp-muted">${esc(input.printedAt)} · ${esc(counts)}</div></div></div>
${input.copyLines.map(line => `<div class="bp-copy">${esc(line)}</div>`).join('\n')}
<div class="bp-section">Items to pick</div>
<table><thead><tr><th class="bp-thumb"></th><th>Item and variation</th><th class="bp-sku">SKU</th><th class="bp-qty">Qty</th><th class="bp-tick"></th></tr></thead>
<tbody>
${lineRows}
</tbody></table>
<div class="bp-section">Orders</div>
${orderBlocks}
<div class="bp-totals"><strong>Total orders:</strong> ${orders.length} &nbsp;·&nbsp; <strong>Total items:</strong> ${itemCount}</div>
</div>${leftOut(notices)}
</body>
</html>`
}

/** A page that is just a sentence (and, when given, the orders left out and why). No script at all. */
export function messagePage(input: { title: string; text: string; notices?: Notice[] }): string {
  const notices = input.notices ?? []
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(input.title)}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; background: #f8fafc; color: #111; font: 15px/1.5 'Segoe UI', Arial, sans-serif; }
.bp-message { max-width: 560px; margin: 0 auto; padding: 20px; background: #fff; border: 1px solid #e2e8f0; border-top: 4px solid #16A34A; border-radius: 10px; }
.bp-message-title { margin: 0 0 8px; font-size: 18px; font-weight: 800; }
.bp-message-text { margin: 0; overflow-wrap: anywhere; }
.bp-message-list { margin: 14px 0 0; padding: 10px 12px 10px 28px; background: #fffbeb; border: 1px solid #f59e0b; border-radius: 6px; font-size: 14px; overflow-wrap: anywhere; }
.bp-message-list li { margin: 3px 0; }
.bp-message-close { margin: 14px 0 0; color: #555; font-size: 13px; }
</style>
</head>
<body>
<div class="bp-message"><div class="bp-message-title">${esc(input.title)}</div>
<div class="bp-message-text">${esc(input.text)}</div>
${notices.length ? `<ul class="bp-message-list">${noticeItems(notices)}</ul>` : ''}
<div class="bp-message-close">You can close this tab.</div></div>
</body>
</html>`
}
