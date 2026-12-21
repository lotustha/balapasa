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
const OWN_UPLOAD = src => typeof src === 'string' && src.startsWith('/uploads/') && !src.includes('..')
  && !src.includes('\\') && !src.includes('//') && !/[\s\u0000-\u001f\u007f"'<>`]/.test(src)

// A seller's own description, cleaned before it is stored: the same as a Daraz one, except that a
// picture must be one uploaded here. A picture from another address (http, https or //host) goes.
const SELLER_OPTIONS = {
  ...OPTIONS,
  allowedSchemesByTag: { img: [] },
  allowProtocolRelative: false,
  exclusiveFilter: frame => frame.tag === 'img' && !OWN_UPLOAD(frame.attribs.src),
}

export function cleanSellerHtml(html) {
  if (html == null) return ''
  return sanitizeHtml(String(html), SELLER_OPTIONS)
}
