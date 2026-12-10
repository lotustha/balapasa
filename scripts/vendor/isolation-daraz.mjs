/**
 * The Daraz connect section of the isolation check (Review Focus 3 of the vendor foundation plan).
 * isolation-check.mjs runs it with its callers, its seed (ISO Alpha with A1 and A2, ISO Beta with
 * B1, whose connection holds a marker that cannot be opened) and its results.
 *
 * It never reaches Daraz. Every callback here is refused before the code exchange (state, nonce,
 * session, vendor, ability), or carries Daraz's own "the seller said no" answer, which the callback
 * takes before any network call. States are signed here with the app's secret, as the check signs
 * its session tokens, so a state for a shop the caller cannot reach can be tried at all.
 *
 * Afterwards daraz_connections and the vendors' shops must be exactly as before: nothing stored,
 * no shop made.
 */
import { randomBytes } from 'node:crypto'
import { signState, DARAZ_STATE_SECRET_LABEL, DARAZ_STATE_TTL_MS, DARAZ_NONCE_COOKIE } from '../../src/lib/vendor/daraz-state.ts'
import { derivedSecret } from '../../src/lib/delivery/quote-secret.ts'

const CONNECT = '/api/daraz/connect', CALLBACK = '/api/daraz/callback'

/** Runs the connect checks. `x` carries the check's callers, fixtures and results. */
export async function darazConnectChecks(x) {
  const { db, q, call, check, notes, A, B, A1, A2, B1, aOwner, aPacker, bOwner, bManager } = x
  const secret = derivedSecret(DARAZ_STATE_SECRET_LABEL, process.env)
  const nonce = () => randomBytes(18).toString('base64url')
  const stateFor = (s, at = new Date()) => signState(s, secret, at)
  const location = r => { try { return new URL(r.headers.get('location') ?? '') } catch { return null } }
  const errorOf = r => location(r)?.searchParams.get('daraz_error') ?? null
  const setCookie = r => r.headers.get('set-cookie') ?? ''
  const clearsNonce = r => new RegExp(`${DARAZ_NONCE_COOKIE}=;`).test(setCookie(r)) || new RegExp(`${DARAZ_NONCE_COOKIE}=[^;]*;[^,]*Max-Age=0`, 'i').test(setCookie(r))
  const callback = (who, params, cookieNonce) =>
    call(who, 'GET', `${CALLBACK}?${new URLSearchParams(params)}`, undefined, cookieNonce ? { Cookie: `${DARAZ_NONCE_COOKIE}=${cookieNonce}` } : {})

  const vendorIds = [A.id, B.id]
  const snapshot = async () => JSON.stringify({
    connections: await q(`SELECT c.shop_id, c.seller_id, c.account_name, c.tokens_enc, c.status, c.connected_at, c.orders_from, c.reauth_emailed_at
                            FROM daraz_connections c JOIN shops s ON s.id = c.shop_id WHERE s.vendor_id = ANY($1::text[]) ORDER BY c.shop_id`, [vendorIds]),
    shops: await q('SELECT id, name, status FROM shops WHERE vendor_id = ANY($1::text[]) ORDER BY id', [vendorIds]),
  })
  const before = await snapshot()

  // ── Starting a connect ────────────────────────────────────────────────────
  const toB = await call(aOwner, 'GET', `${CONNECT}?shopId=${B1.id}`)
  check('owner of A cannot start a Daraz connect for B\'s shop', toB.status >= 300 && toB.status < 400 && errorOf(toB) === 'forbidden' && !setCookie(toB).includes(`${DARAZ_NONCE_COOKIE}=`), `${toB.status} ${location(toB)}`)
  const packer = await call(aPacker, 'GET', `${CONNECT}?shopId=${A1.id}`)
  check('a packer cannot start a Daraz connect for its own shop', errorOf(packer) === 'forbidden', `${packer.status} ${location(packer)}`)
  const manager = await call(bManager, 'GET', `${CONNECT}?shopId=${B1.id}`)
  check('a manager cannot start a Daraz connect (owners only)', errorOf(manager) === 'forbidden', `${manager.status} ${location(manager)}`)
  const managerNew = await call(bManager, 'GET', CONNECT)
  check('a manager cannot make a shop from Daraz', errorOf(managerNew) === 'forbidden', `${managerNew.status} ${location(managerNew)}`)
  const signedOut = await call(null, 'GET', `${CONNECT}?shopId=${A1.id}`)
  check('a signed-out visitor starting a connect is sent to sign in', signedOut.status >= 300 && signedOut.status < 400 && location(signedOut)?.pathname === '/login')

  const own = await call(aOwner, 'GET', `${CONNECT}?shopId=${A1.id}`)
  if (errorOf(own) === 'setup') {
    notes.push('DARAZ_APP_KEY is not set on the dev server, so the redirect to Daraz\'s authorize page was not checked; the callback checks below use states signed here')
  } else {
    const to = location(own)
    const state = to?.searchParams.get('state') ?? ''
    check('the owner\'s connect goes to Daraz with a state, the callback address and a nonce cookie',
      own.status >= 300 && own.status < 400 && /daraz/.test(to?.host ?? '') && state.includes('.') && (to?.searchParams.get('redirect_uri') ?? '').endsWith(CALLBACK)
        && new RegExp(`${DARAZ_NONCE_COOKIE}=[^;]+;`).test(setCookie(own)) && /HttpOnly/i.test(setCookie(own)), `${own.status} ${to}`)
    // The state from the real redirect, sent back with a different nonce: refused.
    const wrong = await callback(aOwner, { state, error: 'access_denied' }, nonce())
    check('a real state with someone else\'s nonce cookie is refused as expired', errorOf(wrong) === 'state', `${wrong.status} ${location(wrong)}`)
  }

  // ── The callback ──────────────────────────────────────────────────────────
  // A state for B's shop, carrying A's owner, with the matching nonce: the ability decides.
  const n1 = nonce()
  const forB = await callback(aOwner, { state: stateFor({ vendorId: B.id, shopId: B1.id, profileId: aOwner.id, nonce: n1 }), code: 'isocheck-code' }, n1)
  check('a callback for B\'s shop while signed in as A is refused', errorOf(forB) === 'forbidden', `${forB.status} ${location(forB)}`)
  check('a refused callback clears the nonce cookie', clearsNonce(forB), setCookie(forB))
  const n2 = nonce()
  const forBasA = await callback(aOwner, { state: stateFor({ vendorId: A.id, shopId: B1.id, profileId: aOwner.id, nonce: n2 }), code: 'isocheck-code' }, n2)
  check('a callback naming A\'s vendor but B\'s shop is refused', errorOf(forBasA) === 'forbidden', `${forBasA.status} ${location(forBasA)}`)

  // A's own shop with a nonce cookie that is not the state's.
  const wrongNonce = await callback(aOwner, { state: stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: nonce() }), code: 'isocheck-code' }, nonce())
  check('a state with a wrong nonce cookie is refused', errorOf(wrongNonce) === 'state', `${wrongNonce.status} ${location(wrongNonce)}`)
  const n3 = nonce()
  const noCookie = await callback(aOwner, { state: stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: n3 }), code: 'isocheck-code' })
  check('a state with no nonce cookie is refused', errorOf(noCookie) === 'state', `${noCookie.status} ${location(noCookie)}`)

  // A's state taken to B's owner's browser (cookie and all): another person, refused.
  const n4 = nonce()
  const otherPerson = await callback(bOwner, { state: stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: n4 }), code: 'isocheck-code' }, n4)
  check('a state used by a different signed-in person is refused', errorOf(otherPerson) === 'session', `${otherPerson.status} ${location(otherPerson)}`)

  const n5 = nonce()
  const old = await callback(aOwner, { state: stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: n5 }, new Date(Date.now() - DARAZ_STATE_TTL_MS - 60_000)), code: 'isocheck-code' }, n5)
  check('a state older than 10 minutes is refused', errorOf(old) === 'state', `${old.status} ${location(old)}`)
  const tampered = stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: n5 }).replace(/.$/, c => (c === 'A' ? 'B' : 'A'))
  check('a tampered state is refused', errorOf(await callback(aOwner, { state: tampered, code: 'isocheck-code' }, n5)) === 'state')

  // A good state, used once: Daraz's own refusal (the seller said no) ends it before any network call.
  const n6 = nonce()
  const good = stateFor({ vendorId: A.id, shopId: A1.id, profileId: aOwner.id, nonce: n6 })
  const first = await callback(aOwner, { state: good, error: 'access_denied' }, n6)
  check('a valid state for the caller\'s own shop passes every check (Daraz\'s refusal is reported)', errorOf(first) === 'denied' && location(first)?.pathname === `/vendor/shops/${A1.id}`, `${first.status} ${location(first)}`)
  check('the used state\'s nonce cookie is cleared', clearsNonce(first), setCookie(first))
  const again = await callback(aOwner, { state: good, code: 'isocheck-code' }, n6)
  check('a second use of a consumed state is refused, even with the old cookie', errorOf(again) === 'state', `${again.status} ${location(again)}`)
  const againBare = await callback(aOwner, { state: good, code: 'isocheck-code' })
  check('a second use of a consumed state without the cookie is refused', errorOf(againBare) === 'state', `${againBare.status} ${location(againBare)}`)

  // A packer with a state for its own shop (as if it had one): the ability decides again at the callback.
  const n7 = nonce()
  const packerBack = await callback(aPacker, { state: stateFor({ vendorId: A.id, shopId: A1.id, profileId: aPacker.id, nonce: n7 }), code: 'isocheck-code' }, n7)
  check('a packer\'s callback is refused', errorOf(packerBack) === 'forbidden', `${packerBack.status} ${location(packerBack)}`)

  check('no refused connect or callback stored a token or made a shop', (await snapshot()) === before)

  // ── Disconnect ────────────────────────────────────────────────────────────
  check('owner of A cannot disconnect B\'s shop', [403, 404].includes((await call(aOwner, 'DELETE', `/api/vendor/shops/${B1.id}/daraz`)).status))
  check('a manager of B1 cannot disconnect it (owners only)', (await call(bManager, 'DELETE', `/api/vendor/shops/${B1.id}/daraz`)).status === 403)
  check('a packer of A1 cannot disconnect it', (await call(aPacker, 'DELETE', `/api/vendor/shops/${A1.id}/daraz`)).status === 403)
  check('owner of B cannot disconnect A\'s shop', [403, 404].includes((await call(bOwner, 'DELETE', `/api/vendor/shops/${A2.id}/daraz`)).status))
  check('refused disconnects changed nothing', (await snapshot()) === before)

  const sealed = (await q('SELECT tokens_enc, seller_id FROM daraz_connections WHERE shop_id = $1', [B1.id]))[0]
  const off = await call(bOwner, 'DELETE', `/api/vendor/shops/${B1.id}/daraz`)
  const after = (await q('SELECT status, tokens_enc, seller_id, connected_at FROM daraz_connections WHERE shop_id = $1', [B1.id]))[0]
  check('the owner disconnects its shop: tokens gone, seller id kept', off.status === 200 && after?.status === 'DISCONNECTED' && after.tokens_enc === null && after.seller_id === sealed.seller_id && after.connected_at !== null,
    `${off.status} ${JSON.stringify(after)}`)
  check('the disconnect answer shows the shop, not its tokens', off.json?.connection?.status === 'DISCONNECTED' && !off.text.includes('tokens'))
  // Back as it was, for the sections after this one.
  await db.query(`UPDATE daraz_connections SET status = 'CONNECTED', tokens_enc = $2 WHERE shop_id = $1`, [B1.id, sealed.tokens_enc])
}
