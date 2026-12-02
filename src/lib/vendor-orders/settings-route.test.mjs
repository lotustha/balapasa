import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads the generic settings route (POST /api/admin/settings). It has no allow-list: it upserts
// every key in the body for any MANAGER. So the money settings are refused there for every
// role, before anything is written, and the second switch is held like the first.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const ROUTE = 'src/app/api/admin/settings/route.ts'

function postBody(text) {
  const at = text.indexOf('export async function POST')
  assert.ok(at >= 0, 'the route has a POST')
  return text.slice(at)
}

test('the generic settings route calls isRefusedSettingKey before its first write', () => {
  const text = src(ROUTE)
  assert.match(text, /import \{[^}]*\bisRefusedSettingKey\b[^}]*\} from '@\/lib\/vendor-orders\/selling-settings'/)
  const post = postBody(text)
  const refuse = post.indexOf('isRefusedSettingKey')
  const write = post.search(/INSERT INTO app_settings|\$executeRaw|appSetting\.(upsert|create|update)/)
  assert.ok(refuse >= 0, 'POST calls isRefusedSettingKey')
  assert.ok(write >= 0, 'POST writes somewhere')
  assert.ok(refuse < write, 'the refusal comes before the first write')
  // It looks at every key of the body, and answers 400 with the one sentence, whatever the role.
  assert.match(post, /Object\.keys\(body\)\.some\(\s*isRefusedSettingKey\s*\)/)
  assert.match(post, /Change this under Vendors\.[\s\S]{0,80}status: 400/)
  const condition = post.slice(post.lastIndexOf('\n', refuse), post.indexOf('\n', refuse))
  assert.doesNotMatch(condition, /role/, 'the refusal does not depend on the role')
})

test('VENDOR_CHECKOUT_LIVE is admin only and validated like the listings switch', () => {
  const text = src(ROUTE)
  assert.match(text, /import \{[^}]*\bCHECKOUT_KEY\b[^}]*\} from '@\/lib\/catalog\/shop-state'/)
  assert.match(text, /const ADMIN_ONLY_KEYS = \[[^\]]*\bCHECKOUT_KEY\b[^\]]*\]/)
  // In PUBLIC_SITE_KEYS, so saving it rebuilds the cached storefront.
  const publicKeys = text.slice(text.indexOf('const PUBLIC_SITE_KEYS'), text.indexOf('const ADMIN_ONLY_KEYS'))
  assert.match(publicKeys, /\bCHECKOUT_KEY\b/)
  assert.match(publicKeys, /\bLIVE_KEY\b/)
  const post = postBody(text)
  assert.match(post, /CHECKOUT_KEY in body && !isLiveValue\(body\[CHECKOUT_KEY\]\)/)
  assert.match(post, /LIVE_KEY in body && !isLiveValue\(body\[LIVE_KEY\]\)/)
})

test('the admin vendors list says whether checkout is live', () => {
  const text = src('src/app/api/admin/vendors/route.ts')
  assert.match(text, /\bCHECKOUT_KEY\b/)
  assert.match(text, /checkoutLive:/)
})

test('checkout goes on only with a fresh tick stamp, checked after the refusals and before the first write', () => {
  const text = src(ROUTE)
  assert.match(text, /import \{[^}]*\bTICK_SWITCH_MINUTES\b[^}]*\btickFresh\b[^}]*\} from '@\/lib\/vendor-orders\/tick-rules'/)
  const post = postBody(text)
  const check = post.indexOf("body[CHECKOUT_KEY] === 'true'")
  assert.ok(check >= 0, "POST checks a save of 'true'")
  assert.ok(check > post.indexOf('isRefusedSettingKey'), 'after the selling refusal')
  assert.ok(check > post.indexOf('ADMIN_ONLY_KEYS.some'), 'after the role check')
  assert.ok(check < post.search(/INSERT INTO app_settings/), 'before the first write')
  const block = post.slice(check, post.indexOf('\n    }\n', check))
  assert.match(block, /tickFresh\([^\n]*TICK_SWITCH_MINUTES\)/)
  assert.match(block, /TICK_STALE_TEXT[\s\S]{0,40}status: 409/)
  assert.doesNotMatch(block, /'false'/, "saving 'false' is never refused")
})

test('the admin vendors list reports the tick: when, how long ago, and whether fresh', () => {
  const text = src('src/app/api/admin/vendors/route.ts')
  assert.match(text, /\bTICK_KEY\b/)
  assert.match(text, /tick: \{ at[^}]*age[^}]*fresh/)
})
