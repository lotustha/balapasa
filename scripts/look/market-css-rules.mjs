// A small reader for the layout's stylesheet, enough to check where its rules apply. No CSS
// parser package: comments and strings are skipped, blocks are split on braces at depth 0, and
// the insides of @media, @supports and @container are read as rules of their own.

/**
 * Comments become spaces and the inside of strings becomes underscores, keeping every offset,
 * so braces in them do not count and a prelude can be cut from the original text.
 */
function blank(css) {
  let out = ''
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const stop = end === -1 ? css.length : end + 2
      out += ' '.repeat(stop - i)
      i = stop - 1
    } else if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < css.length && css[j] !== ch) j += css[j] === '\\' ? 2 : 1
      out += ch + '_'.repeat(Math.max(0, j - i - 1)) + ch
      i = j
    } else out += ch
  }
  return out
}

/**
 * The rules of a stylesheet, flattened: `{ type: 'style', prelude }` for each style rule
 * (including those inside grouping at-rules) and `{ type: 'at', name, prelude }` for each
 * at-rule. Statement at-rules (`@import x;`) come out as at-rules too.
 */
export function cssRules(css) {
  const out = []
  read(blank(css), css.replace(/\/\*[\s\S]*?(\*\/|$)/g, m => ' '.repeat(m.length)), out)
  return out
}

const GROUPING = new Set(['media', 'supports', 'container'])

function read(src, orig, out) {
  let i = 0
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) break
    // The prelude runs to the first `{` or, for a statement at-rule, `;`.
    let j = i
    while (j < src.length && src[j] !== '{' && src[j] !== ';' && src[j] !== '}') j++
    const prelude = orig.slice(i, j).trim()
    if (src[j] === ';' || src[j] === '}' || j >= src.length) {
      if (prelude.startsWith('@')) out.push({ type: 'at', name: atName(prelude), prelude })
      i = j + 1
      continue
    }
    // Find the matching close brace.
    let depth = 0, k = j
    for (; k < src.length; k++) {
      if (src[k] === '{') depth++
      else if (src[k] === '}' && --depth === 0) break
    }
    const body = src.slice(j + 1, k)
    if (prelude.startsWith('@')) {
      const name = atName(prelude)
      out.push({ type: 'at', name, prelude })
      if (GROUPING.has(name)) read(body, orig.slice(j + 1, k), out)
    } else {
      out.push({ type: 'style', prelude })
    }
    i = k + 1
  }
}

const atName = prelude => (prelude.match(/^@([\w-]+)/)?.[1] ?? '').toLowerCase()

/** A selector list split on its top-level commas (not those inside :is(), :where() or [..]). */
export function selectorsOf(prelude) {
  const out = []
  let depth = 0, start = 0
  for (let i = 0; i < prelude.length; i++) {
    const ch = prelude[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    else if (ch === ',' && depth === 0) { out.push(prelude.slice(start, i)); start = i + 1 }
  }
  out.push(prelude.slice(start))
  return out.map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
}
