// The HTML pin cannot see CSS, and market.css flattens .glass-card and hides .blob: one rule in
// it that is not under [data-shell="marketplace"] would change the live (Classic) store.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cssRules, selectorsOf } from './market-css-rules.mjs'

const read = rel => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')
const MARKET = read('src/app/market.css')
const GLOBALS = read('src/app/globals.css')
const SCOPE = '[data-shell="marketplace"]'

test('the rule reader finds selectors inside at-rules and ignores comments and strings', () => {
  const css = `/* a } b */ .a, .b{color:red} @media (min-width:1px){ .c{x:y} @supports (a:b){ .d::after{content:"}"} } } @container (min-width:1px){.e{}} @keyframes k{from{opacity:0}to{opacity:1}}`
  const sel = cssRules(css).filter(r => r.type === 'style').flatMap(r => selectorsOf(r.prelude))
  assert.deepEqual(sel, ['.a', '.b', '.c', '.d::after', '.e'])
  assert.deepEqual(cssRules(css).filter(r => r.type === 'at').map(r => r.name), ['media', 'supports', 'container', 'keyframes'])
  // Selectors are cut from the original text, so quoted attribute values survive.
  assert.deepEqual(cssRules('[data-shell="marketplace"] .a{b:c}')[0].prelude, '[data-shell="marketplace"] .a')
  // A comma inside :is() or an attribute value is not a selector break.
  assert.deepEqual(selectorsOf(':is(.a, .b) .c, [x="1,2"]'), [':is(.a, .b) .c', '[x="1,2"]'])
})

/** Why a selector could reach outside the Marketplace layout, or null when it cannot. */
function scopeProblem(s) {
  if (!s.startsWith(SCOPE)) return `unscoped selector in market.css: "${s}"`
  // `[data-shell="marketplace"]` alone (optionally narrowed by the wrapper's own data-mk-*
  // attribute, or by holding an element with a data-mk-* attribute, as a page with an action bar
  // does), then a descendant or a child; never a sibling or anything else.
  const rest = s.slice(SCOPE.length)
    .replace(/^\[data-mk-[\w-]+(="[\w-]*")?\]/, '')
    .replace(/^:has\(\[data-mk-[\w-]+\]\)/, '')
  if (!(rest === '' || /^\s|^>/.test(rest))) return `the scope must be a whole ancestor in "${s}"`
  const bare = s.replace(/\([^)]*\)/g, '()').replace(/\[[^\]]*\]/g, '[]')
  if (/[+~]/.test(bare)) return `"${s}" uses a sibling combinator`
  return null
}

test('the scope check accepts only the layout element, narrowed by a data-mk-* attribute it has or holds', () => {
  assert.equal(scopeProblem('[data-shell="marketplace"] .a'), null)
  assert.equal(scopeProblem('[data-shell="marketplace"][data-mk-awning="tab"]'), null)
  assert.equal(scopeProblem('[data-shell="marketplace"]:has([data-mk-bar]) .mk-bnav'), null)
  assert.equal(scopeProblem('[data-shell="marketplace"]:has([data-mk-bar])'), null)
  assert.notEqual(scopeProblem('.a [data-shell="marketplace"] .b'), null)
  assert.notEqual(scopeProblem('[data-shell="marketplace"]:has(.a) .b'), null)
  assert.notEqual(scopeProblem('[data-shell="marketplace"]:has(+ .a) .b'), null)
  assert.notEqual(scopeProblem('[data-shell="marketplace"]:has([data-mk-bar]) + .b'), null)
  assert.notEqual(scopeProblem('[data-shell="marketplace"].x .b'), null)
  assert.notEqual(scopeProblem('[data-shell="marketplace"] li + li'), null)
})

test('every selector in market.css starts with [data-shell="marketplace"]', () => {
  const rules = cssRules(MARKET)
  const styles = rules.filter(r => r.type === 'style')
  assert.ok(styles.length >= 10, `market.css has its rules (${styles.length})`)
  for (const r of styles) {
    for (const s of selectorsOf(r.prelude)) {
      const problem = scopeProblem(s)
      assert.equal(problem, null, problem ?? '')
    }
  }
  // Only these at-rules: their insides are checked above. @keyframes names are global, so none.
  for (const r of rules.filter(r => r.type === 'at')) {
    assert.ok(['media', 'supports', 'container'].includes(r.name), `at-rule @${r.name} is not allowed in market.css`)
  }
})

test('market.css has no :root, html or body rule and no @import', () => {
  assert.doesNotMatch(MARKET, /@import\b/)
  assert.doesNotMatch(MARKET, /@layer\b|@font-face\b|@property\b|@keyframes\b/)
  for (const r of cssRules(MARKET).filter(r => r.type === 'style')) {
    for (const s of selectorsOf(r.prelude)) {
      assert.doesNotMatch(s, /:root|(^|[\s>+~(,])(html|body)(?![\w-])/, `"${s}" reaches the page itself`)
    }
  }
})

test('the mk variant is declared exactly once, in globals.css', () => {
  const variant = /@custom-variant\s+mk\b/g
  assert.equal((GLOBALS.match(variant) ?? []).length, 1)
  assert.equal((MARKET.match(variant) ?? []).length, 0)
  assert.match(GLOBALS, /@custom-variant mk \(&:where\(\[data-shell="marketplace"\] \*\)\);/)
  // market.css is brought in once, by globals.css.
  assert.equal((GLOBALS.match(/@import\s+["']\.\/market\.css["']/g) ?? []).length, 1)
})

test('the mk colour names point at --mk- tokens only', () => {
  const names = [...GLOBALS.matchAll(/--color-(mk-[\w-]+):\s*([^;]+);/g)]
  assert.ok(names.length >= 10, `colour names for the tokens are declared (${names.length})`)
  for (const [, name, value] of names) assert.match(value.trim(), /^var\(--(mk|th)-[\w-]+\)$/, `${name} is ${value}`)
  for (const want of ['mk-action', 'mk-on-action', 'mk-accent', 'mk-muted', 'mk-line', 'mk-line-strong', 'mk-sunk', 'mk-tint', 'mk-deal', 'mk-warn']) {
    assert.ok(names.some(([, n]) => n === want), `--color-${want} is declared`)
  }
})
