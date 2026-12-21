import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source. The blacklist is one predicate: a blocked product (products.blocked_at) and a
// banned shop or seller (shops.banned_at, vendors.banned_at) leave the storefront through the
// scope's own filters, so every reader that already takes them gets the blacklist for free.
// This file pins that the filters carry it. The readers outside the scope are pinned below it.

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Source with `//` lines and `/* *\/` blocks removed, so a comment never satisfies a check. */
function stripComments(text) {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}
const src = path => stripComments(readFileSync(root + path, 'utf8'))

/** The text of a top-level function, from its `export ... function name` to its closing brace. */
function body(text, name) {
  const start = text.search(new RegExp(`export (async )?function ${name}\\b`))
  assert.ok(start >= 0, `no function ${name}`)
  const end = text.indexOf('\n}', start)
  return text.slice(start, end + 2)
}

/** Every .ts, .tsx and .mjs file under these folders, tests and build output left out. */
function walk(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue
    const path = `${dir}/${name}`
    if (statSync(root + path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx|mjs)$/.test(name) && !name.endsWith('.test.mjs')) out.push(path)
  }
  return out
}

const SCOPE = 'src/lib/catalog/scope.ts'

test('every scope filter excludes blocked products', () => {
  const text = src(SCOPE)
  // A product waiting for review (products.review_state) leaves through the same constant.
  assert.match(text, /export const NOT_BLOCKED: Prisma\.ProductWhereInput = \{ blockedAt: null, reviewState: null \}/)
  for (const name of ['listWhere', 'listShopWhere', 'visibleWhere', 'pageWhere', 'orderableWhere']) {
    assert.match(body(text, name), /\.\.\.NOT_BLOCKED\b/, `${name} does not carry NOT_BLOCKED`)
  }
})

test('the raw list and visible twins exclude blocked products, the staff twins do not', () => {
  const text = src(SCOPE)
  for (const name of ['listSql', 'visibleSql']) {
    assert.match(body(text, name), /notBlockedSql\(alias\)/, `${name} does not call notBlockedSql`)
  }
  // Staff tools must still see a blocked house product; houseSql also runs on price_history.
  for (const name of ['platformSql', 'houseSql', 'platformProductWhere']) {
    assert.doesNotMatch(body(text, name), /notBlockedSql|NOT_BLOCKED|blocked|review/i, `${name} must not change`)
  }
  // The alias is checked the same way as shopSql's, so nothing but a plain name reaches the SQL.
  assert.match(body(text, 'notBlockedSql'), /\/\^\[A-Za-z_\]\[A-Za-z0-9_\]\*\$\/\.test\(alias\)/)
  assert.match(body(text, 'notBlockedSql'), /\(\$\{Prisma\.raw\(alias \? `\$\{alias\}\.blocked_at` : 'blocked_at'\)\} IS NULL AND \$\{Prisma\.raw\(alias \? `\$\{alias\}\.review_state` : 'review_state'\)\} IS NULL\)`/)
})

test('every caller of listSql and visibleSql reads products', () => {
  // listSql and visibleSql now name blocked_at, a column only products has. Each call must give
  // the alias of a products table in its own file, so the condition can never land on another table.
  let calls = 0
  for (const file of [...walk('src'), ...walk('scripts')]) {
    if (file === SCOPE) continue
    const text = src(file)
    for (const m of text.matchAll(/\b(listSql|visibleSql)\(([^)]*)\)/g)) {
      calls++
      const alias = /,\s*'([A-Za-z_][A-Za-z0-9_]*)'\s*$/.exec(m[2])?.[1]
      assert.ok(alias, `${file}: ${m[0]} names no table alias`)
      assert.match(text, new RegExp(`\\b(FROM|JOIN) products ${alias}\\b`), `${file}: ${m[0]} has no products table called ${alias}`)
    }
  }
  assert.ok(calls >= 3, 'the walk found the known callers')
})

// The readers of one product by id or slug (public-scope.test.mjs's BY_ID, plus the layout).
const CAN_OPEN_CALLERS = [
  'src/app/api/products/[id]/route.ts',
  'src/app/api/products/slug/[slug]/route.ts',
  'src/app/api/products/cart-flags/route.ts',
  'src/app/api/products/[id]/view/route.ts',
  'src/app/api/products/[id]/questions/route.ts',
  'src/app/api/products/[id]/notify-restock/route.ts',
  'src/app/api/reviews/route.ts',
  'src/app/(shop)/products/[slug]/page.tsx',
  'src/components/shop/ProductView.tsx',
  'src/app/(shop)/products/[slug]/opengraph-image.tsx',
  'src/app/(shop)/products/[slug]/layout.tsx',
]

test('every canOpen caller selects blockedAt and reviewState', () => {
  for (const file of CAN_OPEN_CALLERS) {
    const text = src(file)
    assert.match(text, /\b(canOpen|callerCanOpen)\(/, `${file} no longer calls canOpen`)
    // The product page's metadata reads through ProductView's readProduct, which selects it.
    const viaReader = file === 'src/app/(shop)/products/[slug]/page.tsx'
    assert.match(text, viaReader ? /await readProduct\(slug\)/ : /blockedAt: true/, `${file} does not select blockedAt`)
    assert.match(text, viaReader ? /await readProduct\(slug\)/ : /reviewState: true/, `${file} does not select reviewState`)
    // Every select that feeds the gate carries both columns: one without the other fails here.
    assert.equal([...text.matchAll(/blockedAt: true/g)].length, [...text.matchAll(/blockedAt: true, reviewState: true/g)].length, `${file}: a select carries blockedAt without reviewState beside it`)
  }
  const reader = body(src('src/components/shop/ProductView.tsx').replace('export const readProduct = cache(async', 'export function readProduct'), 'readProduct')
  assert.match(reader, /blockedAt: true/)
  assert.match(reader, /reviewState: true/)
  // No other file calls them: a new caller must be added to the list above.
  const callers = [...walk('src')].filter(f => f !== SCOPE && f !== 'src/lib/catalog/shop-state.ts' && /\b(canOpen|callerCanOpen)\(/.test(src(f)))
  assert.deepEqual(callers.sort(), [...CAN_OPEN_CALLERS].sort())
})

test('canOpen refuses a blocked product before any other rule', () => {
  const fn = body(src('src/lib/catalog/shop-state.ts'), 'canOpen')
  assert.match(fn, /blockedAt: Date \| null/)
  assert.match(fn, /reviewState: string \| null/)
  assert.match(fn, /\{\n\s*if \(product\.blockedAt\) return false\n\s*if \(product\.reviewState\) return false\n/)
  assert.match(body(src(SCOPE), 'callerCanOpen'), /blockedAt: Date \| null/)
  assert.match(body(src(SCOPE), 'callerCanOpen'), /reviewState: string \| null/)
})

test('the scope reads the ban', () => {
  const scope = body(src(SCOPE), 'loadShopScope')
  assert.match(scope, /s\.banned_at IS NOT NULL OR v\.banned_at IS NOT NULL\) AS banned/)
  assert.match(scope, /banned: r\.banned/)
  const stamp = body(src('src/lib/catalog/admin.ts'), 'stampPublicSince')
  assert.match(stamp, /s\.banned_at IS NOT NULL OR v\.banned_at IS NOT NULL\) AS banned/)
  assert.match(stamp, /banned: r\.banned/)
  const state = src('src/lib/catalog/shop-state.ts')
  assert.match(body(state, 'shopState'), /\{\n\s*if \(shop\.banned\) return \{ state: 'hidden', reason: null \}\n/)
  assert.match(body(state, 'buildScope'), /!facts\[id\]\.banned/)
})

test('no public select carries blockedAt or reviewState', () => {
  const text = src('src/lib/catalog/public-product.ts')
  const starts = [...text.matchAll(/export const (PUBLIC_\w+) = /g)]
  assert.ok(starts.length >= 6, 'the public selects were found')
  for (const m of starts) {
    // Each constant runs to the next export.
    const next = text.indexOf('\nexport ', m.index + 1)
    assert.doesNotMatch(text.slice(m.index, next < 0 ? undefined : next), /blockedAt|reviewState/, `${m[1]} carries blockedAt or reviewState`)
  }
  // A reader whose row goes into a response or the page's props strips it right after the
  // gate. The metadata and the share card build their answers field by field, so need not.
  for (const file of [
    'src/app/api/products/[id]/route.ts',
    'src/app/api/products/slug/[slug]/route.ts',
    'src/components/shop/ProductView.tsx',
  ]) {
    // ProductView also takes off master, which only picks the description's cleaner.
    assert.match(src(file), /const \{ blockedAt: _blocked, reviewState: _review, (?:master, )?\.\.\.shown \} = /, `${file} does not strip blockedAt and reviewState`)
  }
})

// ── The readers outside the scope ────────────────────────────────────────────
// Per query, not per file: a new unfiltered findMany beside a filtered one must fail.

/**
 * A small lexer: the source with comments blanked (same length, so indexes hold), and the span
 * of every string and template literal. `top` is false for a literal inside a template's ${}.
 * Regex literals are skipped when they follow an operator, so a quote inside one is not a string.
 */
function lex(text) {
  text = text.replace(/\r\n/g, '\n')
  const n = text.length
  const code = text.split('')
  const literals = []
  let exprDepth = 0
  const blank = (a, b) => { for (let k = a; k < b; k++) if (code[k] !== '\n') code[k] = ' ' }
  const scanString = (i, q) => {
    let j = i + 1
    while (j < n && text[j] !== q && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
    return Math.min(j + 1, n)
  }
  const scanRegex = i => {
    let j = i + 1, inClass = false
    while (j < n && text[j] !== '\n') {
      const c = text[j]
      if (c === '\\') { j += 2; continue }
      if (c === '[') inClass = true
      else if (c === ']') inClass = false
      else if (c === '/' && !inClass) return j + 1
      j++
    }
    return j
  }
  const scanTemplate = i => {
    let j = i + 1
    while (j < n) {
      const c = text[j]
      if (c === '\\') { j += 2; continue }
      if (c === '`') return j + 1
      if (c === '$' && text[j + 1] === '{') { j = scanCode(j + 2, true); continue }
      j++
    }
    return n
  }
  function scanCode(i, inExpr) {
    if (inExpr) exprDepth++
    let depth = 0, last = '', j = i
    while (j < n) {
      const c = text[j]
      if (c === '/' && text[j + 1] === '/') { const e = text.indexOf('\n', j); const end = e < 0 ? n : e; blank(j, end); j = end; continue }
      if (c === '/' && text[j + 1] === '*') { const e = text.indexOf('*/', j + 2); const end = e < 0 ? n : e + 2; blank(j, end); j = end; continue }
      if (c === '"' || c === "'" || c === '`') {
        const top = exprDepth === 0
        const end = c === '`' ? scanTemplate(j) : scanString(j, c)
        literals.push({ start: j, end, top })
        last = 'a'; j = end; continue
      }
      if (c === '/' && (last === '' || '(,=:[!&|?{};+-*%<>~^'.includes(last))) { j = scanRegex(j); last = 'a'; continue }
      if (inExpr) {
        if (c === '{') depth++
        else if (c === '}') { if (depth === 0) { exprDepth--; return j + 1 } depth-- }
      }
      if (!/\s/.test(c)) last = c
      j++
    }
    if (inExpr) exprDepth--
    return n
  }
  scanCode(0, false)
  return { text, code: code.join(''), bare: bareOf(text, code, literals), literals }
}

const SQLISH = /\b(SELECT|FROM|WHERE|JOIN|UPDATE|IS (?:NOT )?NULL)\b/

/**
 * `code` with the words of every string blanked too, so neither a comment nor a message can carry a
 * filter. A literal that reads as SQL is kept: its text is the query, and the SQL readers check it.
 * A template keeps its ${...} parts, which are code.
 */
function bareOf(text, codeChars, literals) {
  const out = codeChars.slice()
  const ends = new Map(literals.map(l => [l.start, l.end]))
  const blank = k => { if (out[k] !== '\n') out[k] = ' ' }
  // The index just after the } that closes a ${ whose body starts at i.
  const exprEnd = i => {
    let depth = 0, j = i
    while (j < text.length) {
      if (ends.has(j)) { j = ends.get(j); continue }
      const c = codeChars[j]
      if (c === '{') depth++
      else if (c === '}') { if (depth === 0) return j + 1; depth-- }
      j++
    }
    return j
  }
  for (const l of literals) {
    if (SQLISH.test(text.slice(l.start, l.end))) continue
    if (text[l.start] !== '`') { for (let k = l.start + 1; k < l.end - 1; k++) blank(k); continue }
    let j = l.start + 1
    while (j < l.end - 1) {
      if (text[j] === '\\') { blank(j); blank(j + 1); j += 2; continue }
      if (text[j] === '$' && text[j + 1] === '{') { j = exprEnd(j + 2); continue }
      blank(j)
      j++
    }
  }
  return out.join('')
}

/** The index just after the bracket that closes the one at `open`, skipping literals. */
function closeOf(lexed, open) {
  const ends = new Map(lexed.literals.map(l => [l.start, l.end]))
  const pairs = { '(': ')', '{': '}', '[': ']' }
  const want = [pairs[lexed.code[open]]]
  let j = open + 1
  while (j < lexed.code.length && want.length) {
    if (ends.has(j)) { j = ends.get(j); continue }
    const c = lexed.code[j]
    if (pairs[c]) want.push(pairs[c])
    else if (c === want[want.length - 1]) want.pop()
    j++
  }
  return j
}

const inLiteral = (lexed, at) => lexed.literals.some(l => at > l.start && at < l.end)

// A filter function carries both conditions (the tests above pin that). A literal counts only when
// the same statement names both: the block alone would show a product still waiting for review.
const FILTER_NAME = /\b(listWhere|listShopWhere|visibleWhere|pageWhere|orderableWhere|listSql|visibleSql|NOT_BLOCKED|notBlockedSql)\b/
const FILTER = {
  test: text => FILTER_NAME.test(text)
    || (/blocked_at IS NULL/.test(text) && /review_state IS NULL/.test(text))
    || (/blockedAt: null/.test(text) && /reviewState: null/.test(text)),
}

/** Every call of a Prisma model method in the file: its model, method, span and text. */
function modelCalls(lexed) {
  const out = []
  for (const m of lexed.code.matchAll(/\b(prisma|tx|db)\.(\w+)\.(\w+)\(/g)) {
    if (inLiteral(lexed, m.index)) continue
    const open = m.index + m[0].length - 1
    const end = closeOf(lexed, open)
    out.push({ model: m[2], method: m[3], start: m.index, end, text: lexed.text.slice(m.index, end), bare: lexed.bare.slice(m.index, end) })
  }
  return out
}

/** A gate lookup: it selects blockedAt and reviewState and its result goes to canOpen or callerCanOpen. */
function isGateLookup(lexed, call) {
  if (!/blockedAt: true/.test(call.bare) || !/reviewState: true/.test(call.bare)) return false
  const before = lexed.code.slice(Math.max(0, call.start - 120), call.start)
  let name = /(?:const|let)\s+(\w+)(?::[^=]+)?\s*=\s*(?:await\s+)?$/.exec(before)?.[1]
  let after = lexed.code.slice(call.end)
  if (!name && /\breturn\s+(?:await\s+)?$/.test(before)) {
    // `return prisma.product.findUnique(...)` inside a reader: follow the reader's result.
    const reader = [...lexed.code.slice(0, call.start).matchAll(/\b(?:const|function)\s+(\w+)\s*(?:=\s*cache\(\s*async\b|\()/g)].pop()?.[1]
    const use = reader && new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*await\\s+${reader}\\(`).exec(after)
    if (use) { name = use[1]; after = after.slice(use.index) }
  }
  if (!name) return false
  // Passed straight in (`canOpen(scope, product)`) or through a filter (`found.filter(r => canOpen(scope, r))`).
  return new RegExp(`\\b(canOpen|callerCanOpen)\\([^;\\n]*\\b${name}\\b|\\b${name}\\.\\w+\\(\\s*\\w+\\s*=>\\s*!?(canOpen|callerCanOpen)\\(`).test(after)
}

/**
 * The text of every definition of `name` in the file: `const|let name ... = <statement>` up to
 * the end of its statement, or `function name(...) { <body> }`.
 */
function definitionsOf(lexed, name) {
  const out = []
  const code = lexed.code
  const forms = [
    `\\b(?:const|let|var)\\s+${name}\\b[^=\\n;]*=(?!=)`,                 // const where = ...
    `(?<![.\\w])${name}(?:\\.\\w+|\\[[^\\]\\n]*\\])+\\s*=(?!=)`,         // where.AND = ...
    `(?<![.\\w])${name}\\.(?:push|unshift)\\(`,                           // and.push(...)
    `\\bObject\\.assign\\(${name}\\b`,                                    // Object.assign(where, ...)
    `\\bfunction\\s+${name}\\s*\\(`,                                      // function shopProducts(...)
  ]
  for (const m of code.matchAll(new RegExp(forms.join('|'), 'g'))) {
    if (inLiteral(lexed, m.index)) continue
    if (/\($/.test(m[0]) && !m[0].startsWith('function')) {
      out.push(lexed.bare.slice(m.index, closeOf(lexed, m.index + m[0].length - 1)))
      continue
    }
    if (m[0].startsWith('Object.assign')) {
      out.push(lexed.bare.slice(m.index, closeOf(lexed, m.index + 'Object.assign'.length)))
      continue
    }
    if (m[0].startsWith('function')) {
      const params = closeOf(lexed, m.index + m[0].length - 1)
      const open = code.indexOf('{', params)
      out.push(lexed.bare.slice(m.index, closeOf(lexed, open)))
      continue
    }
    // A statement ends at a newline outside brackets whose next line does not continue it.
    const ends = new Map(lexed.literals.map(l => [l.start, l.end]))
    let j = m.index + m[0].length
    while (j < code.length) {
      if (ends.has(j)) { j = ends.get(j); continue }
      const c = code[j]
      if ('({['.includes(c)) { j = closeOf(lexed, j); continue }
      if (c === ';') break
      if (c === '\n') {
        const prev = code.slice(m.index, j).trimEnd().slice(-1)
        const next = code.slice(j).trimStart()[0]
        if (!'=,(?:|&+'.includes(prev) && !'.?:|&+)}]'.includes(next)) break
      }
      j++
    }
    out.push(lexed.bare.slice(m.index, j))
  }
  return out
}

/**
 * A query is filtered when its own text carries a filter, or a name it uses is defined in the
 * same file by text that does (`const where = { ...listWhere(scope), ... }`, a helper function
 * returning listShopWhere), followed two levels deep.
 */
function carriesFilter(lexed, text, depth = 2) {
  if (FILTER.test(text)) return true
  if (depth === 0) return false
  for (const name of valueNames(text)) {
    if (/^(prisma|tx|db|product|select|orderBy|take|skip|include|true|false|null|await|const|let|in|AND|OR|NOT)$/.test(name)) continue
    for (const def of definitionsOf(lexed, name)) {
      if (carriesFilter(lexed, def, depth - 1)) return true
    }
  }
  return false
}

/**
 * The names a piece of code uses as values: a shorthand property, `AND: x`, `...x`, a call's argument.
 * Never an object key (`where:` in `{ where: { id } }`) nor a property after a dot (`scope.id`), so a
 * key that shares a filtered variable's name lends the query nothing.
 */
function valueNames(text) {
  const names = new Set()
  for (const m of text.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
    const before = text.slice(0, m.index)
    if (/(^|[^.])\.\s*$/.test(before)) continue                                                    // scope.id, not ...spread
    if (/^\s*:/.test(text.slice(m.index + m[0].length)) && /(^|[{,(])\s*$/.test(before)) continue   // { key: ...
    names.add(m[0])
  }
  return names
}

/** The unfiltered product queries of one file, each as its first line. */
function unfilteredProductQueries(file) {
  return unfilteredProductQueriesIn(readFileSync(root + file, 'utf8'))
}

function unfilteredProductQueriesIn(source) {
  const lexed = lex(source)
  const found = []
  for (const call of modelCalls(lexed)) {
    if (call.model !== 'product' || !/^(find\w*|count|aggregate|groupBy)$/.test(call.method)) continue
    // The line the call starts on counts too: `listScope.then(list => prisma.product.findMany(...))`.
    const line = lexed.bare.slice(lexed.code.lastIndexOf('\n', call.start) + 1, call.start)
    if (carriesFilter(lexed, line + call.bare) || isGateLookup(lexed, call)) continue
    found.push(call.text.split('\n')[0])
  }
  for (const l of lexed.literals) {
    if (!l.top) continue
    const sql = lexed.text.slice(l.start, l.end)
    // Only the ${...} parts of a statement are code. Its SQL words (products, rows, p) are not looked up as
    // names, or a table called products would borrow the filter of some unrelated `const products`.
    const code = [...lexed.bare.slice(l.start, l.end).matchAll(/\$\{([^}]*)\}/g)].map(m => m[1]).join('\n')
    if (!/\b(FROM|JOIN)\s+products\b/.test(sql) || FILTER.test(sql) || carriesFilter(lexed, code)) continue
    found.push(sql.split('\n').find(s => /\b(FROM|JOIN)\s+products\b/.test(s)).trim())
  }
  return found
}

/** The unfiltered reads of product data through another model's relation in one file. */
function unfilteredRelationReads(file) {
  const lexed = lex(readFileSync(root + file, 'utf8'))
  const calls = modelCalls(lexed)
  const seen = new Set()
  const found = []
  for (const m of lexed.code.matchAll(/\bproducts?: \{\s*(some|every|none|select|include|where)\b|include: \{[^}]*\bproducts?\b/g)) {
    if (inLiteral(lexed, m.index)) continue
    // The smallest model call around the match is the query; a product call is the first test's.
    const around = calls.filter(c => c.start < m.index && c.end > m.index).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0]
    if (around?.model === 'product') continue
    const key = around ? around.start : m.index
    if (seen.has(key)) continue
    seen.add(key)
    const span = around ? [around.start, around.end] : [m.index, closeOf(lexed, lexed.code.indexOf('{', m.index))]
    if (carriesFilter(lexed, lexed.bare.slice(...span))) continue
    found.push(lexed.text.slice(...span).split('\n')[0])
  }
  return found
}

const ALLOWED_PREFIXES = {
  'src/app/api/admin/': 'staff tools see blocked products',
  'src/app/(admin)/': 'staff tools see blocked products',
  'scripts/vendor/': 'admin command-line tools',
}
const prefixed = file => Object.keys(ALLOWED_PREFIXES).some(p => file.startsWith(p))
const READERS = () => [...walk('src'), ...walk('scripts')].filter(f => !prefixed(f))

function checkCounts(report, allowed, what) {
  const problems = []
  for (const [file, queries] of Object.entries(report)) {
    const entry = allowed[file]
    if (!entry) problems.push(`${file}: ${queries.length} unfiltered ${what} and no entry\n    ${queries.join('\n    ')}`)
    else if (entry.unfiltered !== queries.length) problems.push(`${file}: ${queries.length} unfiltered ${what}, the entry says ${entry.unfiltered}\n    ${queries.join('\n    ')}`)
  }
  for (const [file, entry] of Object.entries(allowed)) {
    assert.ok(statSync(root + file, { throwIfNoEntry: false }), `${file} is in the allow map but no longer exists`)
    assert.ok(entry.reason && entry.reason.length > 10, `${file} has no reason`)
    if (!report[file]) problems.push(`${file}: the entry says ${entry.unfiltered} unfiltered ${what}, the walk found none`)
  }
  assert.deepEqual(problems, [], problems.join('\n'))
}

// Each file here reads products without the blacklist on purpose. The count is exact.
// The same holds for the review gate: a reader here sees a product waiting for review too.
const ALLOWED = {
  'src/lib/admin-analytics.ts': { unfiltered: 3, reason: 'staff analytics (page and app route) count and rank every product, blocked or not' },
  'src/lib/admin-suppliers.ts': { unfiltered: 1, reason: 'staff supplier board lists low stock of every product' },
  // Orders already placed, or lines the order gate (priceOrderLines) has already passed.
  'src/lib/coupons.ts': { unfiltered: 1, reason: 'reads only the category of each cart line for a coupon; priceOrderLines refuses a blocked line' },
  'src/lib/order-code.ts': { unfiltered: 1, reason: 'reads a product of an order already placed' },
  'src/lib/order-package.ts': { unfiltered: 1, reason: 'parcel sizes of an order already placed' },
  'src/lib/restore-stock.ts': { unfiltered: 1, reason: 'gives stock back for an order already placed, blocked or not' },
  'src/lib/print/order-documents.ts': { unfiltered: 1, reason: 'prints an order already placed' },
  'src/lib/catalog/shop-day.ts': { unfiltered: 1, reason: 'counts the shops of an order already placed' },
  'src/lib/order-pricing.ts': { unfiltered: 1, reason: 'the order gate itself: it selects blockedAt and reviewState and refuses the line' },
  'src/lib/vendor-orders/place.ts': { unfiltered: 1, reason: "the stock sentence after a seller's stock UPDATE (which carries blocked_at IS NULL and review_state IS NULL) found no row; it selects blockedAt and reviewState and says taken off sale" },
  'src/app/api/orders/route.ts': { unfiltered: 5, reason: 'free delivery, caps, bundle kinds, the stock message and the supplier note, all after priceOrderLines; the stock UPDATE carries blocked_at IS NULL and review_state IS NULL' },
  // Staff and admin readers.
  'src/lib/bot-commands.ts': { unfiltered: 2, reason: 'the staff bot: reads by id after searchProductIds (which hides blocked products) and the most-viewed report' },
  'src/lib/daraz-admin.ts': { unfiltered: 1, reason: 'admin held prices on the house Daraz shop' },
  'src/lib/daraz-price.ts': { unfiltered: 5, reason: "admin Daraz price card and default margin (the fifth reads the SKUs of the default's followers, to take their held prices out of the queue when the default changes): a blocked house product still follows Daraz's price and stays hidden" },
  'src/lib/vendor/queries.ts': { unfiltered: 4, reason: 'the vendor panel counts its own products (all, and blocked apart), and reads the block of each blocked row; listProducts shows blocked rows on purpose and leaves them, and rows waiting for review or not approved, out of visible and hidden. Its count and its page name both conditions under those two filters; with no filter they still list every row of the shop: a seller must still see their products that wait for review' },
  'src/lib/vendor/product-edit-store.ts': { unfiltered: 5, reason: "the seller's own product editor: the shop's product count against its limit, and the product read by id within the shop the gates checked, to change, delete or open it. A product waiting for review, not approved or blocked is still the seller's to work on, and stays hidden from customers" },
  'src/lib/catalog/product-review-store.ts': { unfiltered: 4, reason: "the staff review queue: the seller-made products that wait for review (listed and counted), and the one product a decision reads by id, before and inside its transaction. A waiting product is hidden from customers; staff review it whether or not it is blocked, and an approval runs applyBlocks" },
  'src/lib/vendor/product-video.ts': { unfiltered: 1, reason: "the seller's own video tool finds the seller's product by blockedAt alone: it finds only DARAZ rows for a seller (a SITE row's video goes through the editor's review), and a row it finds stays hidden from customers while it waits" },
  'src/lib/vendor/product-price.ts': { unfiltered: 4, reason: "a seller's own prices against Daraz (the shop's followers, one product read twice around its save) and the admin's count of products with their own rule: a blocked row keeps its rule, still follows Daraz and stays hidden" },
  'src/lib/vendor/site-orders.ts': { unfiltered: 1, reason: 'the SKUs of the lines of a website order already placed, blocked or not' },
  'src/lib/vendor/site-print.ts': { unfiltered: 1, reason: 'the SKUs printed on the pick list of website orders already placed, blocked or not' },
  'src/lib/vendor-orders/admin.ts': { unfiltered: 1, reason: 'the vendors to tell of a category rate change: the rate applies to the orders of their blocked products too' },
  'src/lib/vendor/credit.ts': { unfiltered: 1, reason: "whether a vendor sells in a category whose rate changed: the rate applies to its blocked products' orders too" },
  'src/lib/catalog/admin.ts': { unfiltered: 4, reason: 'admin catalog deletes of a whole shop' },
  'src/lib/catalog/blacklist-store.ts': { unfiltered: 4, reason: 'admin blacklist writes read products to build and clear blocks' },
  'src/app/api/products/route.ts': { unfiltered: 1, reason: "the staff POST's bundle-part check, platform products only, like the PATCH's; the order gate and the stock UPDATE refuse a blocked part" },
  'src/app/api/products/[id]/route.ts': { unfiltered: 7, reason: 'the public GET by id-or-slug selects blockedAt and refuses through callerCanOpen; the staff-only select and the staff PATCH (its video columns too) and DELETE lookups; the bundle part list is filtered by listShopWhere' },
  'src/app/(preview)/preview/products/[slug]/page.tsx': { unfiltered: 1, reason: 'the admin preview, behind mayPreview; it reads only the shop id, and canOpen then refuses a blocked product' },
  // The Daraz and catalog jobs.
  'scripts/daraz/store.mjs': { unfiltered: 1, reason: "the sync's own rows; Task 5 pins the creation skip" },
  'scripts/daraz/connections.mjs': { unfiltered: 1, reason: 'refuseOnOtherShops, a single-shop safety check' },
  'scripts/daraz/catalog-lib.mjs': { unfiltered: 7, reason: "the sync's own reads (existing rows, SKU owners, and each shop's product price rules and stored Daraz prices): a blocked row still follows Daraz and stays hidden. The seventh is refreshFlags, which reads by blocked_at alone: its scope is master = 'DARAZ', and the copy's rows never wait for review" },
  'scripts/daraz/stock-plan.mjs': { unfiltered: 2, reason: "a vendor shop's two stock statements over the sync's own rows: a blocked row still follows Daraz and stays hidden" },
  // One-off import, seed or check tools run by staff, never serving customers.
  'scripts/check_variants.mjs': { unfiltered: 1, reason: 'one-off check tool run by staff' },
  'scripts/seed-products.mjs': { unfiltered: 1, reason: 'seed script for an empty development database' },
  'scripts/import-sastogadgets.mjs': { unfiltered: 1, reason: 'one-off import tool run by staff' },
  'scripts/look/seed-look.mjs': { unfiltered: 10, reason: "the look plan's invented seed rows and their removal" },
  'scripts/look/quiet.mjs': { unfiltered: 1, reason: 'parks and restores stock around a test order' },
  'scripts/daraz/import-website.mjs': { unfiltered: 1, reason: 'one-off replace-everything import run by staff; it inserts through store.mjs' },
  'scripts/daraz/localize-images.mjs': { unfiltered: 2, reason: 'staff maintenance tool that copies image files; changes no visibility' },
  'scripts/daraz/video-copy-lib.mjs': { unfiltered: 4, reason: 'counts and claims the videos the catalog run queued, finds a copy another product already has, and asks whether a file is still used; changes no visibility' },
  'src/lib/video/store.ts': { unfiltered: 3, reason: 'the video worker finds the products waiting for a converted file (to point them at it, and to settle rows a crash left), and asks whether a file is still used; changes no visibility' },
  'scripts/daraz/regroup-categories.mjs': { unfiltered: 2, reason: 'one-off category regrouping run by staff' },
}

test('every product query in src and scripts is filtered or counted', () => {
  const report = {}
  for (const file of READERS()) {
    const found = unfilteredProductQueries(file)
    if (found.length) report[file] = found
  }
  checkCounts(report, ALLOWED, 'product queries')
})

// Reads of product data reached from another model. The count is exact.
const ALLOWED_RELATIONS = {
  'src/lib/admin-suppliers.ts': { unfiltered: 1, reason: 'staff supplier board counts every product of a supplier' },
  'src/lib/catalog/blacklist-store.ts': { unfiltered: 2, reason: 'admin blacklist reads: review requests and the list page read the blocked product on purpose' },
}

test('every read of products through a relation is filtered or counted', () => {
  const report = {}
  for (const file of READERS()) {
    const found = unfilteredRelationReads(file)
    if (found.length) report[file] = found
  }
  checkCounts(report, ALLOWED_RELATIONS, 'relation reads')
})

// Files that insert products without applyBlocks, each with its reason.
const INSERT_ALLOWED = {
  'scripts/import-daraz-products.mjs': 'one-off import tool run by staff before the catalog sync existed; never serves customers',
  'scripts/import-sastogadgets.mjs': 'one-off import tool run by staff; never serves customers',
  'scripts/seed-products.mjs': 'seed script for an empty development database',
  'scripts/look/seed-look.mjs': 'the look plan\'s invented SEED products, removed by its own --remove',
  'scripts/vendor/isolation-check.mjs': 'an admin command-line check that creates and removes its own seed rows',
  'scripts/vendor/isolation-selling.mjs': "the isolation check's selling sections: one invented sized product, removed with the check's other seed rows",
  'scripts/vendor/seed-catalog.mjs': 'invented seed rows for the vendor catalog checks, removed by its own --remove',
}

test('every product insert applies the blocks', () => {
  const inserting = [...walk('src'), ...walk('scripts')].filter(f => /\bproduct\.(create|createMany|upsert)\(|INSERT INTO products\b/.test(src(f)))
  assert.ok(inserting.length >= 3, 'the walk found the known inserts')
  for (const file of inserting) {
    if (INSERT_ALLOWED[file]) continue
    assert.match(src(file), /\b(applyBlocks|reconcileBlocked)\(/, `${file} inserts products and does not apply the blocks`)
  }
  for (const file of Object.keys(INSERT_ALLOWED)) {
    assert.ok(statSync(root + file, { throwIfNoEntry: false }), `${file} is in INSERT_ALLOWED but no longer exists`)
  }
  // The two staff inserts run the insert and applyBlocks in one transaction.
  const post = src('src/app/api/products/route.ts')
  assert.match(post.slice(post.indexOf('export async function POST')), /\$transaction\(async tx => \{\s*const created = await tx\.product\.create\([\s\S]*?await applyBlocks\(tx, \[created\.id\]\)/)
  const csv = src('src/app/api/admin/products/import/route.ts')
  assert.equal([...csv.matchAll(/await prisma\.product\.create\(/g)].length, 0, 'the CSV import creates outside a transaction')
  assert.equal([...csv.matchAll(/await applyBlocks\(tx, \[created\.id\]\)/g)].length, 2)
})

test('the order gate refuses a blocked line', () => {
  const text = src('src/lib/order-pricing.ts')
  assert.match(text, /isActive: true, images: true, shopId: true, blockedAt: true, reviewState: true,/)
  assert.match(text, /if \(!p \|\| !p\.isActive \|\| p\.blockedAt \|\| p\.reviewState\) return fail\(409, ITEM_UNAVAILABLE\)/)
})

test('stock is never taken from a blocked product', () => {
  const text = src('src/app/api/orders/route.ts')
  const fn = text.slice(text.indexOf('const deductStock = async'), text.indexOf('for (const item of itemList)'))
  // One statement serves both branches: a product line and each part of a bundle.
  const updates = [...fn.matchAll(/UPDATE products[\s\S]*?RETURNING/g)]
  assert.equal(updates.length, 1)
  assert.match(updates[0][0], /AND blocked_at IS NULL\n\s+AND review_state IS NULL/)
  assert.match(fn, /select: \{ name: true, stock: true, trackInventory: true, isActive: true, shopId: true, blockedAt: true, reviewState: true \}/)
  assert.match(fn, /if \(!present\.isActive \|\| present\.blockedAt \|\| present\.reviewState\)/)
  const loop = text.slice(text.indexOf('for (const item of itemList)'))
  assert.match(loop, /await deductStock\(comp\.componentProductId, comp\.quantity \* item\.quantity, item\.name, true\)/)
  assert.match(loop, /await deductStock\(item\.id, item\.quantity, item\.name, false\)/)
})

test('search excludes blocked products in both branches', () => {
  const text = src('src/lib/product-search.ts')
  assert.match(text, /WHERE is_active\n\s+AND \$\{shopSql\}\n\s+AND blocked_at IS NULL\n\s+AND review_state IS NULL\n/)
  assert.match(text, /isActive: true,\n\s+\.\.\.shopWhere,\n\s+blockedAt: null,\n\s+reviewState: null,\n/)
})

test('the till and add-item refuse a blocked product with a product check, not a mode check', () => {
  for (const file of ['src/app/api/admin/pos/route.ts', 'src/app/api/admin/orders/[id]/items/route.ts']) {
    const text = src(file)
    assert.match(text, /import \{[^}]*\bTILL_BLOCKED\b[^}]*\} from '@\/lib\/catalog\/blacklist'/, file)
    assert.match(text, /Response\.json\(\{ error: TILL_BLOCKED \}, \{ status: 409 \}\)/, file)
    assert.match(text, /blockedAt: true/, file)
    assert.doesNotMatch(text, /shop-modes|maintenance|holiday/i, file)
  }
})

test('the abandoned-cart reminder keeps only visible products', () => {
  const text = src('src/lib/abandoned-cart.ts')
  assert.match(text, /visibleWhere\(scope\)/)
  assert.match(text, /where: \{ id: \{ in: ids \}, AND: visibleWhere\(scope\) \}, select: \{ id: true, shopId: true \}/)
  // Which lines survive is behaviour, tested on the checkout's real JSON in abandoned-cart.test.mjs.
  assert.match(text, /remindableLines\(/)
})

test('the lexer and the walk see what they must', () => {
  // A quote in a comment or a regex does not start a string; a query in a comment is not a query.
  const sample = "// don't\nconst r = /['`]/\nconst a = prisma.product.findMany({ where: { isActive: true } })\n/* prisma.product.count() */\nconst s = `SELECT id FROM products p WHERE ${listSql(scope, 'p')}`\n"
  const lexed = lex(sample)
  const calls = modelCalls(lexed)
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /^prisma\.product\.findMany\(\{ where: \{ isActive: true \} \}\)$/)
  assert.equal(lexed.literals.filter(l => l.top && /FROM products/.test(sample.slice(l.start, l.end))).length, 1)
})

test('a key that shares a filtered name does not filter the query', () => {
  // `where:` is a key here: the file's filtered `const where` lends the second query nothing.
  const sample = [
    'const where = { ...listWhere(scope) }',
    'export const ok = prisma.product.findMany({ where, take: 5 })',
    'export const leak = prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } })',
    'export const andKey = prisma.product.findMany({ where: { id: { in: ids }, AND: where } })',
  ].join('\n')
  assert.deepEqual(unfilteredProductQueriesIn(sample), ['prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } })'])
})

test('a comment or a string inside a query does not filter it', () => {
  const sample = [
    'export const a = prisma.product.findMany({ // no listWhere here: ids from the cart',
    '  select: { id: true, name: true } })',
    "export const b = prisma.product.findMany({ where: { name: 'visibleWhere' } })",
    'export const c = prisma.product.findMany({ /* blockedAt: null */ where: { isActive: true } })',
    // A SQL statement is read as SQL: its own filter counts.
    'export const d = db.query(`SELECT id FROM products WHERE blocked_at IS NULL AND review_state IS NULL`)',
  ].join('\n')
  assert.deepEqual(unfilteredProductQueriesIn(sample).length, 3)
})

test('a literal that names the block alone does not filter the query', () => {
  // A product waiting for review is hidden like a blocked one: half the pair is no filter.
  const sample = [
    'export const a = prisma.product.findMany({ where: { isActive: true, blockedAt: null } })',
    'export const b = prisma.product.findMany({ where: { isActive: true, reviewState: null } })',
    'export const c = prisma.product.findMany({ where: { isActive: true, blockedAt: null, reviewState: null } })',
    'export const d = db.query(`SELECT id FROM products WHERE blocked_at IS NULL`)',
    'export const e = db.query(`SELECT id FROM products p WHERE p.blocked_at IS NULL AND p.review_state IS NULL`)',
    // The other half in a second statement of the file lends nothing.
    'export const f = db.query(`SELECT id FROM products WHERE review_state IS NULL`)',
    'export const g = prisma.product.count({ where: { ...NOT_BLOCKED } })',
  ].join('\n')
  assert.deepEqual(unfilteredProductQueriesIn(sample), [
    'prisma.product.findMany({ where: { isActive: true, blockedAt: null } })',
    'prisma.product.findMany({ where: { isActive: true, reviewState: null } })',
    '`SELECT id FROM products WHERE blocked_at IS NULL`',
    '`SELECT id FROM products WHERE review_state IS NULL`',
  ])
})

// ── The Daraz jobs (Task 5) ──────────────────────────────────────────────────

/** The text of a non-exported function, from `function name` to its closing brace. */
function inner(text, name) {
  const start = text.search(new RegExp(`\\n(async )?function ${name}\\b`))
  assert.ok(start >= 0, `no function ${name}`)
  return text.slice(start, text.indexOf('\n}', start + 1) + 2)
}

test('refreshFlags, the rank job, the reviews job and category art leave out blocked products', () => {
  assert.match(inner(src('scripts/daraz/catalog-lib.mjs'), 'refreshFlags'), /FROM products WHERE \$\{scope\.sql\('', 1\)\} AND is_active AND blocked_at IS NULL`/)
  const rank = src('scripts/catalog/rank-refresh-lib.mjs')
  assert.match(rank, /LEFT JOIN vendors vn ON vn\.id = s\.vendor_id\n\s+WHERE p\.is_active AND p\.blocked_at IS NULL AND p\.review_state IS NULL`/, 'the score input counts blocked or waiting products')
  assert.match(rank, /LEFT JOIN products p ON p\.is_active AND p\.blocked_at IS NULL AND p\.review_state IS NULL AND COALESCE\(p\.shop_id, \$1::text\) = s\.id/, 'the shop counts count blocked or waiting products')
  assert.match(src('scripts/daraz/reviews-sync.mjs'), /WHERE p\.sku ~ '\^DZ-\[0-9\]\+\$' AND p\.is_active AND p\.blocked_at IS NULL AND p\.review_state IS NULL AND \$\{LISTED_SHOP_SQL\}/)
  const art = src('scripts/daraz/category-art.mjs')
  const visible = /const VISIBLE_PRODUCT_SQL = `([^`]*)`/.exec(art)?.[1] ?? ''
  assert.ok(visible.includes('AND p.blocked_at IS NULL AND p.review_state IS NULL AND (p.shop_id IS NULL OR (s.banned_at IS NULL AND v.banned_at IS NULL))'), 'category art can take a blocked, waiting or banned picture')
})

test('the catalog run reconciles and never adds blocked skus to skip', () => {
  const lib = src('scripts/daraz/catalog-lib.mjs')
  const run = lib.slice(lib.indexOf('export async function syncShopCatalog'))
  const skipLine = run.split('\n').find(l => /const skip = new Set\(/.test(l))
  assert.ok(skipLine, 'no skip set')
  assert.doesNotMatch(skipLine, /blocked|lookalike/i)
  assert.equal([...run.matchAll(/await loadActiveBlocks\(db\)/g)].length, 1, 'the blocks are read once')
  assert.match(run, /blockedSkus\(all, blocks, itemOfSku, sellerSkusOfRaw\(raw\), shop\.vendorId \?\? null\)/)
  // itemOfSku is built once, above the skip line, and the write branch uses that one.
  assert.equal([...run.matchAll(/const itemOfSku = /g)].length, 1)
  assert.ok(run.indexOf('const itemOfSku = ') < run.indexOf('const skip = new Set('))
  // Outside a dry run: the fills and the mirror item ids, then the reconcile, after the write transaction and before the stock.
  const after = run.slice(run.lastIndexOf("await db.query('COMMIT')"))
  assert.match(after, /if \(!dryRun\) \{\n\s+await fillSellerSkus\(db, match\.fills\)\n\s+await addMirrorItemIds\(db, match\.mirrors\)\n\s+await reconcileBlocked\(db, \{ sql: scope\.sql\('p\.', 1\), params: scope\.params \}\)\n\s+const stockChanges = await syncStock\(/)
  // planShop is given the skip set unchanged; the blocked are dropped from create only.
  // (margin: the house shop's margin over Daraz or a seller shop's price rule, reprice and noHold; it touches no SKU set.)
  assert.match(run, /planShop\(raw, existing, shop, controls, \{ applyHeld, now, skip, reprice: margin\.reprice, noHold: margin\.noHold \}\)/)
  assert.match(run, /withoutBlocked\(plan\.create, match\)/)
  // The owners lookup reads the ban, so splitConflicts can refuse to move out of a banned shop.
  assert.match(inner(lib, 'loadOwners'), /s\.banned_at IS NOT NULL AS shop_banned/)
  assert.match(inner(lib, 'loadOwners'), /shopBanned: Boolean\(r\.shop_banned\)/)
  assert.match(src('scripts/daraz/catalog-rules.mjs'), /&& !from\.shopBanned\b/)
})

test('the Daraz copy applies the blocks to every product it inserts', () => {
  const store = src('scripts/daraz/store.mjs')
  const fn = body(store, 'insertProduct')
  // After the variants, so a block that matches through a variant's item id is applied too.
  assert.ok(fn.lastIndexOf('await insertVariant(') < fn.indexOf('await applyBlocks(db, [productId])'))
  assert.match(store, /import \{ applyBlocks \} from '\.\/blocks\.mjs'/)
  // The admin routes use the same statement.
  assert.match(src('src/lib/catalog/blacklist-store.ts'), /\$executeRawUnsafe\(APPLY_BLOCKS_SQL, productIds\)/)
})

// ── The admin API (Task 6) ───────────────────────────────────────────────────

const API_DIR = 'src/app/api/admin/blacklist'
const apiRoutes = () => walk(API_DIR).filter(p => p.endsWith('/route.ts'))

test('every blacklist route is for admins only', async () => {
  const routes = apiRoutes()
  for (const f of ['route.ts', 'products/route.ts', 'products/lift/route.ts', 'keep/route.ts', 'open-orders/route.ts']) {
    assert.ok(routes.includes(`${API_DIR}/${f}`), `missing ${API_DIR}/${f}`)
  }
  for (const path of routes) {
    const text = src(path)
    const handlers = [...text.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].length
    assert.ok(handlers > 0, `${path} has no handler`)
    assert.equal([...text.matchAll(/await requireRole\('ADMIN'\)/g)].length, handlers, `${path}: every handler starts with requireRole('ADMIN')`)
  }
  const { apiMinRole, pageMinRole } = await import('../admin-access.ts')
  assert.equal(apiMinRole('/api/admin/blacklist'), 'ADMIN')
  assert.equal(apiMinRole('/api/admin/blacklist/products'), 'ADMIN')
  assert.equal(apiMinRole('/api/admin/blacklist/products/lift'), 'ADMIN')
  assert.equal(pageMinRole('/admin/blacklist'), 'ADMIN')
  assert.equal(pageMinRole('/admin/blacklist/x'), 'ADMIN')
})

test('every blacklist write revalidates the storefront', () => {
  for (const path of apiRoutes()) {
    const text = src(path)
    if (!/export async function POST\b/.test(text)) continue
    const post = body(text, 'POST')
    assert.match(post, /revalidatePath\('\/', 'layout'\)/, `${path} does not revalidate`)
  }
})

test('no blacklist file talks to Daraz', () => {
  for (const path of [...apiRoutes(), 'src/lib/catalog/blacklist-store.ts', 'src/lib/catalog/blacklist.ts']) {
    const text = src(path)
    assert.doesNotMatch(text, /darazPost|\/product\/|mirror-/, `${path} names a Daraz write`)
  }
})

test('the blacklist email cannot carry the private note', () => {
  const emails = src('src/lib/vendor/emails.ts')
  for (const name of ['sendBlacklistEmail', 'sendReviewAnswerEmail']) {
    const sig = new RegExp(`export async function ${name}\\(([^)]*)\\)`).exec(emails)?.[1]
    assert.ok(sig, `no ${name}`)
    assert.doesNotMatch(sig, /\bnote\b/, `${name} takes a note`)
    assert.doesNotMatch(body(emails, name), /\.note\b/, `${name} reads a note`)
  }
  // The routes hand the emails the vendor note only.
  for (const path of apiRoutes()) assert.doesNotMatch(src(path), /note: (input|v)\.note\b/, `${path} passes the private note on`)
})

test('keep the block answers the request and lifting answers it too', () => {
  const store = src('src/lib/catalog/blacklist-store.ts')
  assert.match(body(store, 'keepBlock'), /SET review_answered_at = \$1, review_answered_by = \$2, review_answer = \$3/)
  assert.match(inner(store, 'liftRows'), /review_answered_at = CASE WHEN review_requested_at > coalesce\(review_answered_at, 'epoch'::timestamp\) THEN \$1/)
  for (const [fn, table] of [['liftProductBlocks', 'product_blocks'], ['liftShopBan', 'shop_bans'], ['liftSellerBan', 'vendor_bans']]) {
    assert.match(body(store, fn), new RegExp(`liftRows\\(tx, '${table}'`), `${fn} does not lift through liftRows`)
  }
  // House products email no one: the vendor's email is never the platform's.
  assert.match(inner(store, 'vendorEmailOf'), /if \(!v \|\| v\.isPlatform\) return null/)
  // The keep route answers 409 when nothing is open, and emails the answer through sendReviewAnswerEmail.
  const keep = src(`${API_DIR}/keep/route.ts`)
  assert.match(keep, /keepBlock\(/)
  assert.match(keep, /sendReviewAnswerEmail\(/)
  assert.match(keep, /There is no open review request\./)
})

// ── Shop bans, seller bans and the writes that respect them (Task 7) ─────────

const ADMIN_VENDOR = 'src/app/api/admin/vendors/[id]/route.ts'
const QUERIES = 'src/lib/vendor/queries.ts'
const BAN_ROUTES = ['shops/route.ts', 'shops/[banId]/lift/route.ts', 'sellers/route.ts', 'sellers/[banId]/lift/route.ts'].map(f => `${API_DIR}/${f}`)

test('the ban routes exist, and each write stamps, revalidates and emails', () => {
  const routes = apiRoutes()
  for (const path of BAN_ROUTES) {
    assert.ok(routes.includes(path), `missing ${path}`)
    const post = body(src(path), 'POST')
    assert.match(post, /await requireRole\('ADMIN'\)/, path)
    assert.match(post, /stampPublicSinceQuietly\(\)/, `${path} does not stamp public_since`)
    assert.match(post, /revalidatePath\('\/', 'layout'\)/, path)
    assert.match(post, /sendBlacklistEmail\(/, `${path} does not email the vendor`)
  }
  // The seller dialog's read is a second handler in the same file, for admins too.
  assert.match(body(src(`${API_DIR}/sellers/route.ts`), 'GET'), /await requireRole\('ADMIN'\)[\s\S]*matchingVendors\(/)
})

test('the admin vendor route checks the seller ban before nextStatus', () => {
  const text = src(ADMIN_VENDOR)
  const refusal = text.indexOf('banActionRefusal(vendor, input.action)')
  const next = text.indexOf('nextStatus(vendor, input.action)')
  assert.ok(refusal > 0, 'the action branch does not call banActionRefusal')
  assert.ok(next > refusal, 'banActionRefusal must come before nextStatus')
  assert.match(text, /select: \{[^}]*bannedAt: true[^}]*\}/, 'the vendor read does not select bannedAt')
})

test('approve checks blocked identities', () => {
  const text = src(ADMIN_VENDOR)
  const at = text.indexOf("input.action === 'approve'")
  assert.ok(at > 0)
  const approve = text.slice(at, text.indexOf('nextStatus(vendor, input.action)'))
  assert.match(approve, /matchesBlacklist\(vendor\)/)
  assert.match(inner(text, 'matchesBlacklist'), /isIdentityBlocked\(identitiesOf\(\{[\s\S]*phones:[\s\S]*emails:[\s\S]*pans: \[vendor\.pan\]/)
  assert.match(approve, /IDENTITY_MATCH_ADMIN/)
  assert.match(approve, /status: 409/)
})

test('requireVendor lets a banned suspended vendor in', () => {
  const context = src('src/lib/vendor/context.ts')
  assert.match(body(context, 'requireVendor'), /!vendorMayEnter\(\{ status: access\.vendorStatus, bannedAt: access\.vendorBanned \? /)
  assert.doesNotMatch(context, /vendorStatus !== 'ACTIVE'/)
  assert.match(context, /bannedAt: true/, 'accessForProfile does not read banned_at')
  assert.match(src('src/lib/vendor/access.ts'), /const active = vendorMayEnter\(vendor\)/)
  const shell = src('src/components/vendor/VendorShell.tsx')
  // Vendor selling (Task 13): a suspended seller's owner keeps the Credit page alone; the ban rule is unchanged.
  assert.match(shell, /if \(!creditOnly && \(\(vendor\.status === 'SUSPENDED' && !me\.vendorBanned\) \|\| !me\.can\)\)/)
  assert.match(shell, /const creditOnly = vendor\.status === 'SUSPENDED' && !me\.vendorBanned && Boolean\(me\.isOwner\) && me\.can\?\.credit === true/)
  assert.match(src('src/app/api/vendor/me/route.ts'), /vendorBanned: access\.vendorBanned/)
})

const BAN_WHERE = /bannedAt: null|banned_at IS NULL/

test('every vendor write to a shop carries the ban in its where', () => {
  const q = src(QUERIES)
  for (const fn of ['updateShop', 'setShopStatus', 'removeShop', 'saveAppearance', 'shopForAppearance', 'setPriceRule']) {
    const b = body(q, fn)
    assert.match(b, BAN_WHERE, `${fn} has no ban condition`)
  }
  for (const fn of ['updateShop', 'setShopStatus', 'removeShop', 'saveAppearance', 'setPriceRule']) {
    assert.match(body(q, fn), /access\.bannedShopIds\.includes\(shopId\)/, `${fn} does not answer the ban sentence`)
  }
  // Each updateMany on shops in these functions names bannedAt: null.
  for (const fn of ['updateShop', 'setShopStatus', 'saveAppearance', 'setPriceRule']) {
    // setPriceRule writes inside a transaction (the rule, then the prices that follow it): tx.shop.updateMany.
    const writes = [...body(q, fn).matchAll(/(?:prisma|tx)\.shop\.updateMany\(\{ where: (\{.*?\}), data/g)]
    assert.ok(writes.length >= 1, `${fn} writes no shop`)
    for (const m of writes) assert.match(m[1], /bannedAt: null/, `${fn}: ${m[1]}`)
  }
  const remove = body(q, 'removeShop')
  assert.match(remove, /prisma\.\$transaction\(async tx =>/)
  assert.match(remove, /UPDATE shops SET status = 'ARCHIVED'[^`]*WHERE id = \$\{shopId\} AND vendor_id = \$\{access\.vendorId\} AND banned_at IS NULL/)
  assert.match(remove, /deleteMany\(\{ where: \{ id: shopId, vendorId: access\.vendorId, bannedAt: null \} \}\)/)
  // The archive is checked before the connection is touched.
  assert.ok(remove.indexOf("SET status = 'ARCHIVED'") < remove.indexOf('daraz_connections'), 'the connection is written before the archive')
  assert.match(remove, /if \(archived === 0\)/)
  const create = body(q, 'createShop')
  assert.match(create, /SELECT 1 AS ok FROM vendors WHERE id = \$\{access\.vendorId\} AND banned_at IS NULL FOR UPDATE/)
  assert.match(create, /access\.vendorBanned/)
  // The upload route answers the sentence before reading the file.
  assert.match(src('src/app/api/vendor/shops/[shopId]/image/route.ts'), /bannedShopIds\.includes\(shopId\)/)
})

test('no connection is disconnected while its shop is banned', () => {
  let seen = 0
  for (const path of walk('src')) {
    const text = src(path)
    for (const m of text.matchAll(/status: 'DISCONNECTED'|status = 'DISCONNECTED'/g)) {
      seen++
      // The statement around the assignment, up to the end of its template literal.
      const from = Math.max(text.lastIndexOf(';', m.index), text.lastIndexOf('\n\n', m.index))
      const to = text.indexOf('`', m.index + m[0].length)
      const stmt = text.slice(from, to > 0 ? to : m.index + 400)
      assert.match(stmt, /AND EXISTS \(SELECT 1 FROM shops WHERE id = \$\{shopId\} AND banned_at IS NULL\)/, `${path}: ${stmt.trim().slice(0, 160)}`)
    }
  }
  assert.ok(seen >= 1, 'removeShop no longer disconnects anything: update this test')
})

test('the admin vendor route refuses shop changes on a banned shop', () => {
  const text = src(ADMIN_VENDOR)
  const check = text.indexOf('LIFT_BAN_FIRST }, { status: 409 }')
  assert.ok(check > 0, 'no LIFT_BAN_FIRST refusal')
  for (const call of ['updateShopCatalog(', 'resetShopAppearance(', 'deleteArchivedCatalog(', 'data: { status: input.shopStatus }']) {
    assert.ok(text.indexOf(call) > check, `${call} comes before the ban check`)
  }
  assert.match(text, /where: \{ id: input\.shopId, vendorId: id, status: \{ not: 'ARCHIVED' \}, bannedAt: null \}/)
  // deleteArchivedCatalog itself refuses a banned shop, and re-checks inside its transaction.
  const admin = body(src('src/lib/catalog/admin.ts'), 'deleteArchivedCatalog')
  assert.match(admin, /banned: shop\.bannedAt !== null/)
  assert.match(admin, /status: 'ARCHIVED', bannedAt: null/)
})

test('no ban code disconnects a Daraz connection', () => {
  for (const path of ['src/lib/catalog/blacklist-store.ts', ...BAN_ROUTES]) {
    const text = src(path)
    assert.doesNotMatch(text, /DISCONNECTED/, path)
    assert.doesNotMatch(text, /tokensEnc|tokens_enc|refreshExpiresAt|darazConnection\.(update|delete)/, path)
  }
})

test('the seller ban never writes vendor status', () => {
  const store = src('src/lib/catalog/blacklist-store.ts')
  assert.doesNotMatch(store, /SUSPENDED/)
  let writes = 0
  for (const m of store.matchAll(/\.vendor\.update(Many)?\(\{[^]*?data: \{([^}]*)\}/g)) {
    writes++
    assert.doesNotMatch(m[2], /\bstatus\b/, m[0])
  }
  assert.ok(writes >= 2, 'banSeller and liftSellerBan write vendors.banned_at')
  assert.doesNotMatch(store, /UPDATE vendors SET[^`]*status/)
})

// -- Identity checks and Ask for a review (Task 8) ----------------------------

const APPLY = 'src/lib/vendor/apply.ts'
const TEAM = 'src/lib/vendor/team.ts'
const REVIEW_ROUTE = 'src/app/api/vendor/blacklist/review/route.ts'

test('apply, verify, invite accept and account update check blocked identities', () => {
  const apply = src(APPLY)
  const submit = body(apply, 'submitApplication')
  assert.match(submit, /isIdentityBlocked\(identitiesOf\(\{[\s\S]*?phones: \[checked\.data\.phone, profile\.phone\][\s\S]*?emails: \[checked\.data\.email, profile\.email\][\s\S]*?pans: \[checked\.data\.pan\]/)
  assert.match(submit, /error: IDENTITY_REFUSAL_APPLY, status: 403/)
  assert.ok(submit.indexOf('isIdentityBlocked(') < submit.indexOf('prisma.vendor.create('), 'the check comes after the write')

  const verify = body(apply, 'markSubmittedIfVerified')
  assert.match(verify, /isIdentityBlocked\(identitiesOf\(\{[\s\S]*?phones: \[vendor\.phone, profile\.phone\][\s\S]*?emails: \[vendor\.email, profile\.email\][\s\S]*?pans: \[vendor\.pan\]/)
  const check = verify.indexOf('isIdentityBlocked(')
  assert.ok(check > 0 && check < verify.indexOf('submittedAt: new Date()') && check < verify.indexOf('notifyAdminsOfApplication('), 'the check comes after the release')
  assert.match(verify.slice(check, verify.indexOf('submittedAt: new Date()')), /continue/, 'a hit must skip the release')

  const accept = body(src(TEAM), 'acceptInvite')
  assert.match(accept, /select: \{ email: true, phone: true \}/)
  assert.match(accept, /isIdentityBlocked\(identitiesOf\(\{ phones: \[profile\.phone\], emails: \[profile\.email\] \}\)\)/)
  assert.match(accept, /fail\(IDENTITY_REFUSAL_INVITE, 403\)/)
  assert.ok(accept.indexOf('isIdentityBlocked(') < accept.indexOf('$transaction('), 'the check comes after the join')

  const update = body(src(QUERIES), 'updateAccount')
  assert.match(update, /isIdentityBlocked\(identitiesOf\(\{ phones: \[data\.phone \?\? null\], emails: \[data\.email \?\? null\] \}\)\)/)
  assert.match(update, /error: IDENTITY_REFUSAL_ACCOUNT, status: 403/)
  assert.ok(update.indexOf('isIdentityBlocked(') < update.indexOf('prisma.vendor.update('), 'the check comes after the write')
  // The account route answers the refusal's own status.
  assert.match(src('src/app/api/vendor/account/route.ts'), /status: account\.status \?\? 400/)
})

test('listProducts finds a block with the shared match', () => {
  const q = src(QUERIES)
  assert.match(q, /import \{[^}]*\bBLOCK_MATCH_SQL\b[^}]*\} from '@\/lib\/catalog\/blacklist'/)
  const list = body(q, 'listProducts')
  assert.match(list, /filters\.state === 'blocked' \? \{ blockedAt: \{ not: null \} \}/)
  assert.match(list, /filters\.state === 'visible' \? \{ isActive: true, blockedAt: null, reviewState: null \}/)
  assert.match(list, /filters\.state === 'hidden' \? \{ isActive: false, blockedAt: null, reviewState: null \}/)
  // One raw query over the page's ids, never one per row.
  const raws = [...list.matchAll(/\$queryRaw(Unsafe)?\b/g)]
  assert.equal(raws.length, 1, 'listProducts must read the blocks in one query')
  assert.match(list, /\$\{BLOCK_MATCH_SQL\}/)
  assert.match(list, /p\.id = ANY\(\$1::text\[\]\)/)
  assert.match(list, /b\.lifted_at IS NULL/)
  assert.match(src('src/app/api/vendor/products/route.ts'), /'blocked'/)
})

const BLOCK_TABLES = /\b(FROM|JOIN)\s+(product_blocks|shop_bans|vendor_bans)\b/
// A bare note column: `note`, `b.note`; vendor_note, lift_note and review_* are not it.
const BARE_NOTE = /(^|[\s,(.])note\b/
const STAR = /SELECT\s+(\w+\.)?\*|,\s*\w+\.\*/

test('the vendor side never reads the private note', () => {
  const files = [...walk('src/lib/vendor'), ...walk('src/app/api/vendor'), ...walk('src/components/vendor')]
  for (const f of [QUERIES, REVIEW_ROUTE, 'src/app/api/vendor/me/route.ts', 'src/lib/vendor/context.ts']) {
    assert.ok(files.includes(f), `${f} is not walked`)
  }
  let reads = 0
  for (const file of files) {
    const lexed = lex(readFileSync(root + file, 'utf8'))
    for (const call of modelCalls(lexed)) {
      if (!/^(productBlock|shopBan|vendorBan)$/.test(call.model) || !/^find/.test(call.method)) continue
      reads++
      assert.match(call.text, /select: \{/, `${file}: ${call.text.split('\n')[0]} reads every column`)
      assert.doesNotMatch(call.text, /\bnote: true/, `${file}: ${call.text.split('\n')[0]}`)
    }
    for (const l of lexed.literals) {
      const sql = lexed.text.slice(l.start, l.end)
      if (!BLOCK_TABLES.test(sql)) continue
      reads++
      assert.doesNotMatch(sql, BARE_NOTE, `${file}: a blacklist SQL reads note`)
      assert.doesNotMatch(sql, STAR, `${file}: a blacklist SQL reads every column`)
    }
  }
  assert.ok(reads >= 1, 'listProducts reads product_blocks')
  // The review route does not read the tables itself: requestReview does, and returns names only.
  assert.doesNotMatch(src(REVIEW_ROUTE), /\bnote\b/)
})

test('the review route starts with requireVendor and checks the owner', () => {
  const post = body(src(REVIEW_ROUTE), 'POST')
  const first = /await (\w+)\(/.exec(post)
  assert.equal(first?.[1], 'requireVendor', 'requireVendor must be the first await')
  assert.match(post, /if \(!gate\.access\.isOwner\) return Response\.json\(\{ error: 'Forbidden' \}, \{ status: 403 \}\)/)
  assert.ok(post.indexOf('isOwner') < post.indexOf('requestReview('), 'the owner check comes after the write')
  assert.match(post, /requestReview\(kind, ids, gate\.access\.vendorId, message, new Date\(\)\)/)
  assert.equal([...post.matchAll(/notifyAdminsOfReview\(/g)].length, 1)
  assert.equal([...post.matchAll(/pushToStaff\(/g)].length, 1)
})

test('the staff ping carries no name and no message', () => {
  const post = body(src(REVIEW_ROUTE), 'POST')
  const at = post.indexOf('pushToStaff(')
  const lexed = lex(post)
  const call = post.slice(at, closeOf(lexed, at + 'pushToStaff'.length))
  assert.match(call, /body: 'A seller asked for a blacklist review\.'/)
  assert.doesNotMatch(call, /\$\{|\bnames\b|\bmessage\b|result\.|\+/, call)
  // The admin email takes the kind, the names and the message, and nothing else.
  const emails = src('src/lib/vendor/emails.ts')
  assert.match(emails, /export async function notifyAdminsOfReview\(m: \{ kind: BlacklistKind; names: string\[\]; message: string \}\): Promise<void>/)
  assert.match(body(emails, 'notifyAdminsOfReview'), /getSetting\('ORDER_NOTIFICATION_EMAIL'\)/)
})

test('the admin products list carries the block and its reason, never the note', () => {
  const get = body(src('src/app/api/products/route.ts'), 'GET')
  // Staff mode only: the shopper's select is the public one, which the test above keeps clean.
  const staff = /const select = admin\n\s*\? \{([^\n]*)\}\n\s*: PUBLIC_PRODUCT_SELECT/.exec(get)
  assert.ok(staff, 'the staff select was not found')
  assert.match(staff[1], /blockedAt: true/)
  assert.match(staff[1], /blocks: \{ where: \{ liftedAt: null \}, select: \{ id: true, reason: true \}/)
  assert.doesNotMatch(staff[1], /\bnote\b/)
  assert.match(get, /else if \(status === 'blocked'\) where\.blockedAt = \{ not: null \}/)
})

test('the vendor shops and me carry the ban without the note', () => {
  const queries = src('src/lib/vendor/queries.ts')
  assert.match(queries, /prisma\.shopBan\.findMany\(\{ where: \{ shopId: \{ in: ids \}, liftedAt: null \}, select: \{/)
  // A shop-only ban leaves the vendor-wide abilities standing: the shop's own controls fold the ban in.
  assert.match(queries, /manage: access\.can\('shops\.manage'\) && !s\.bannedAt/)
  assert.match(queries, /priceRule: access\.can\('shops\.manage'\) && !access.isPlatform && !s\.bannedAt/)
})

test('a review request is written with a time no other request of the vendor has, read under the vendor\'s lock', () => {
  const store = src('src/lib/catalog/blacklist-store.ts')
  const body = store.slice(store.indexOf('export async function requestReview'))
  const at = text => { const i = body.indexOf(text); assert.ok(i >= 0, text); return i }
  assert.ok(at('FOR UPDATE') < at('await requestsSince(vendorId, nepalDayStart(now), tx)'))
  assert.ok(at('const stamp = reviewStamp(now, latest)') < at('UPDATE ${TABLE[kind]} SET review_requested_at = $1'))
  assert.match(body, /\n\s+stamp, text, asked\.map\(e => e\.id\),/)
  assert.match(store, /SELECT count\(\*\) AS n, max\(t\.t\) AS latest FROM \(/)
})
