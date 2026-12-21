// Cleans a vendor's Daraz description before it is stored. What is kept: text, links (http, https,
// mailto), lists, tables, headings and images with an http(s) address. What goes: scripts, styles,
// frames, forms, every event handler, and javascript: or data: addresses. TrendWave's own stored
// descriptions never pass through here.
import sanitizeHtml from 'sanitize-html'

const OPTIONS = {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
  allowedAttributes: {
    a: ['href', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  // Daraz writes picture addresses as //host/path; they load over the page's own https.
  allowProtocolRelative: true,
  // These go with everything inside them; any other tag that is not allowed loses only its own markup.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'select', 'button'],
  // An image whose address was refused is no image.
  exclusiveFilter: frame => frame.tag === 'img' && !/^(https?:)?\/\/\S+/i.test(frame.attribs.src ?? ''),
}

export function cleanHtml(html) {
  if (html == null) return ''
  return sanitizeHtml(String(html), OPTIONS)
}

/** A picture uploaded here: /uploads/ and nothing that leaves the folder or the site. */
// No % at all: an encoded dot or slash (%2e%2e, %2f) would pass the checks after it and be decoded later.
const OWN_UPLOAD = src => typeof src === 'string' && src.startsWith('/uploads/') && !src.includes('..')
  && !src.includes('\\') && !src.includes('//') && !src.includes('%') && !/[\s\u0000-\u001f\u007f"'<>`]/.test(src)

/** The largest width or height a picture may say it has. A larger or unreadable one is dropped. */
const SIZE_MAX = 2000

/** A picture's width and height, kept only when each is a whole number from 1 to SIZE_MAX. */
function clampSize(tagName, attribs) {
  const out = { ...attribs }
  for (const key of ['width', 'height']) {
    if (!(key in out)) continue
    const n = /^\d{1,4}$/.test(String(out[key]).trim()) ? Number(String(out[key]).trim()) : NaN
    if (n >= 1 && n <= SIZE_MAX) out[key] = String(n)
    else delete out[key]
  }
  return { tagName, attribs: out }
}

// The rich text editor aligns paragraphs and headings with style="text-align: ...". That one
// property is kept, with these four values; any other style goes.
const ALIGNED = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']

// A seller's own description, cleaned before it is stored: the same as a Daraz one, except that a
// picture must be one uploaded here. A picture from another address (http, https or //host) goes.
const SELLER_OPTIONS = {
  ...OPTIONS,
  allowedSchemesByTag: { img: [] },
  allowProtocolRelative: false,
  allowedAttributes: {
    ...OPTIONS.allowedAttributes,
    ...Object.fromEntries(ALIGNED.map(tag => [tag, ['style']])),
  },
  allowedStyles: { '*': { 'text-align': [/^(left|right|center|justify)$/] } },
  transformTags: { img: clampSize },
  exclusiveFilter: frame => frame.tag === 'img' && !OWN_UPLOAD(frame.attribs.src),
}

export function cleanSellerHtml(html) {
  if (html == null) return ''
  return sanitizeHtml(String(html), SELLER_OPTIONS)
}

/**
 * A product's description as its page shows it. The platform's own is passed as written. A product
 * made here (master SITE) was cleaned by cleanSellerHtml when it was saved, and is cleaned by it
 * again: the Daraz rules would drop its /uploads/ pictures. Any other is a Daraz description.
 */
export function pageDescription(html, { platform, master }) {
  if (platform) return html
  return master === 'SITE' ? cleanSellerHtml(html) : cleanHtml(html)
}
