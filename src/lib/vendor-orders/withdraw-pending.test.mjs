import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// A rate or floor change waiting for its day can be taken back (review: "once scheduled, the admin
// cannot take it back"). Saving the value in force again, for the same scope, deletes the waiting
// row and tells the sellers who were mailed the change. Each panel has a "Withdraw" button.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const ADMIN = 'src/lib/vendor-orders/admin.ts'

function body(text, name) {
  const at = text.indexOf(`export async function ${name}(`)
  assert.ok(at >= 0, `${name} exists`)
  const next = text.indexOf('\nexport ', at + 10)
  return text.slice(at, next < 0 ? undefined : next)
}

test('each rate door withdraws a waiting change when the value in force is saved again', () => {
  const text = src(ADMIN)
  assert.match(text, /import \{[^}]*\bpendingDecision\b[^}]*\} from '\.\/commission'/)
  for (const name of ['setVendorRate', 'setCategoryRate', 'saveSellingSettings']) {
    const b = body(text, name)
    const decide = b.indexOf('pendingDecision(')
    assert.ok(decide >= 0, `${name} asks pendingDecision`)
    assert.match(b, /withdrawPending\(/, `${name} withdraws through withdrawPending`)
    assert.match(b, /withdrawnText\(/, `${name} tells the sellers it is withdrawn`)
  }
  // "Already its rate" only when nothing waits.
  for (const name of ['setVendorRate', 'setCategoryRate']) {
    const b = body(text, name)
    assert.ok(b.indexOf("'withdraw'") >= 0 && b.indexOf("'withdraw'") < b.indexOf('That is already its rate.'), `${name} withdraws before refusing`)
  }
  // withdrawPending deletes only rows still waiting, for that one scope.
  const w = text.slice(text.indexOf('async function withdrawPending('))
  assert.match(w.slice(0, 600), /commissionChange\.deleteMany\(\{\s*where:\s*\{\s*scope,\s*scopeId,\s*appliedAt:\s*null\s*\}\s*\}\)/)
})

test('a withdraw button never writes a value: withdrawOnly refuses when nothing waits', () => {
  const text = src(ADMIN)
  for (const name of ['setVendorRate', 'setCategoryRate', 'saveSellingSettings']) {
    const b = body(text, name)
    assert.match(b, /opts: \{ withdrawOnly\?: boolean \} = \{\}/, `${name} takes withdrawOnly`)
    const refuse = b.indexOf('if (opts.withdrawOnly')
    assert.ok(refuse >= 0 && refuse < b.search(/record\(tx|\$transaction\(async tx => \{\n\s*for/), `${name} refuses before any write`)
  }
  // Each door passes it through, and each button sends it.
  assert.match(src('src/app/api/admin/vendors/selling/route.ts'), /withdrawOnly: withdrawOnly === true/)
  assert.match(src('src/app/api/admin/vendors/category-rates/route.ts'), /withdrawOnly: input\.withdrawOnly === true/)
  assert.match(src('src/app/api/admin/vendors/[id]/route.ts'), /withdrawOnly: input\.withdrawOnly === true/)
  for (const f of ['SellingSettings', 'RatesBoard', 'VendorCredit']) assert.match(src(`src/components/admin/${f}.tsx`), /withdrawOnly: true/, `${f} sends withdrawOnly`)
})

test('the selling settings, the category rates and the vendor rate each show a withdraw button by a waiting change', () => {
  const s = src('src/components/admin/SellingSettings.tsx')
  assert.match(s, /Withdraw/)
  // It sends that one field at the value in force, and nothing else from the form.
  assert.match(s, /function withdraw\(/)
  assert.match(s, /\[p\.field\]:\s*p\.field === 'commissionBps' \? view\.numbers\.commissionBps : view\.numbers\.floorRs/)
  // The form remounts when the history changes (a withdrawal deletes a row), so the note is kept
  // by the parent and handed to the new form.
  assert.match(s, /onSaved=\{\(v, message\) => \{ setSaved\(message\); setData\(v\) \}\}/)
  assert.match(s, /useState<string \| null>\(saved\)/)
  const r = src('src/components/admin/RatesBoard.tsx')
  assert.match(r, /c\.pending && [\s\S]{0,400}Withdraw/)
  assert.match(r, /rate:\s*c\.bps === null \? null : pct\(c\.bps\)/)
  const v = src('src/components/admin/VendorCredit.tsx')
  assert.match(v, /rate\.pendingRate && [\s\S]{0,600}Withdraw/)
  assert.match(v, /commissionBps:\s*rate\.commissionBps === null \? null : pct\(rate\.commissionBps\)/)
})
