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
