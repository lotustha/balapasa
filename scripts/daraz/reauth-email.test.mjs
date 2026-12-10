import test from 'node:test'
import assert from 'node:assert/strict'
import { sendReauthEmailOnce, pickRecipients, reauthMessage, CLAIM_SQL, RECIPIENTS_SQL } from './reauth-email.mjs'
import { reauthNeeded } from './tokens.mjs'

// A database that answers the claim once (as reauth_emailed_at IS NULL does), then never again.
function fakeDb({ platform = false, owners = ['Ram@Example.com'], settings = {} } = {}) {
  let claimed = false
  const calls = []
  return {
    calls,
    async query(sql, params) {
      calls.push(sql.trim().split(/\s+/).slice(0, 2).join(' '))
      if (sql === CLAIM_SQL) {
        if (claimed || platform) return { rows: [] }
        claimed = true
        return { rows: [{ shop_id: params[0], shop_name: 'Ram Gadgets', vendor_id: 'v1' }] }
      }
      if (sql === RECIPIENTS_SQL) return { rows: owners.map(email => ({ email })) }
      if (sql.includes('FROM app_settings')) return { rows: Object.entries(settings).map(([key, value]) => ({ key, value })) }
      if (sql.includes("status = 'REAUTH_NEEDED'")) return { rows: [] }
      throw new Error(`unexpected SQL: ${sql}`)
    },
  }
}

test('the email is sent once for a dead token, however many jobs hit it', async () => {
  const db = fakeDb({ settings: { STORE_URL: 'https://balapasa.com.np' } })
  const sent = []
  const send = async (_db, m) => { sent.push(m) }
  assert.equal(await sendReauthEmailOnce(db, 'shop1', { send }), true)
  assert.equal(await sendReauthEmailOnce(db, 'shop1', { send }), false)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].to, ['ram@example.com'])
  assert.equal(sent[0].subject, 'Reconnect Ram Gadgets to Daraz')
  assert.ok(sent[0].html.includes('https://balapasa.com.np/vendor/shops/shop1'))
})

test('a platform shop is not emailed (the orders job reports it)', async () => {
  const sent = []
  assert.equal(await sendReauthEmailOnce(fakeDb({ platform: true }), 'trendwave-id', { send: async (_d, m) => { sent.push(m) } }), false)
  assert.equal(sent.length, 0)
  assert.ok(CLAIM_SQL.includes('NOT v.is_platform') && CLAIM_SQL.includes('reauth_emailed_at IS NULL'))
})

test('with no owner yet, the email goes to the order-notification address', async () => {
  const db = fakeDb({ owners: [], settings: { ORDER_NOTIFICATION_EMAIL: 'orders@balapasa.com.np' } })
  const sent = []
  await sendReauthEmailOnce(db, 'shop1', { send: async (_d, m) => { sent.push(m) } })
  assert.deepEqual(sent[0].to, ['orders@balapasa.com.np'])
})

test('a failing mailer never throws', async () => {
  const r = await sendReauthEmailOnce(fakeDb(), 'shop1', { send: async () => { throw new Error('Resend HTTP 500') } })
  assert.equal(r, false)
})

test('reauthNeeded marks the connection and then asks for the email', async () => {
  const db = fakeDb()
  const asked = []
  await reauthNeeded(db, 'shop1', { send: async (_d, id) => { asked.push(id) } })
  assert.deepEqual(asked, ['shop1'])
  assert.equal(db.calls[0], 'UPDATE daraz_connections')
})

test('pickRecipients: owners first, deduplicated and lower-cased; else the admin address; else nobody', () => {
  assert.deepEqual(pickRecipients(['A@x.com', 'a@x.com ', '', null], 'admin@x.com'), ['a@x.com'])
  assert.deepEqual(pickRecipients([], ' admin@x.com '), ['admin@x.com'])
  assert.deepEqual(pickRecipients([], ''), [])
})

test('the message escapes the shop name and links to the shop page', () => {
  const m = reauthMessage({ shopName: 'A & B <shop>', shopId: 's 1', storeUrl: 'https://balapasa.com.np/' })
  assert.ok(m.html.includes('A &amp; B &lt;shop&gt;'))
  assert.ok(!m.html.includes('<shop>'))
  assert.ok(m.text.endsWith('https://balapasa.com.np/vendor/shops/s%201'))
})

test('the pending owner invite counts only while the vendor has no owner', () => {
  assert.ok(RECIPIENTS_SQL.includes('i.as_owner AND i.accepted_at IS NULL AND i.expires_at > now()'))
  assert.ok(RECIPIENTS_SQL.includes('NOT EXISTS (SELECT 1 FROM vendor_members m2 WHERE m2.vendor_id = $1 AND m2.is_owner)'))
})
