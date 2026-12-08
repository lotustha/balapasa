import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as modes from './admin-modes.ts'
import { typedNameMatches } from './shop-state.ts'

// The admin's hold on a shop and ending a seller's mode: what may be asked (pure), and the
// route and its writes read as source (comments taken out first).

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const seller = { isPlatform: false, listingsLive: true, shopName: 'Gadget House' }
const house = live => ({ isPlatform: true, listingsLive: live, shopName: 'Bala Pasa' })

test('a hold without a note is refused', () => {
  for (const raw of [{ action: 'hold' }, { action: 'hold', note: '' }, { action: 'hold', note: '  ab ' }, { action: 'hold', note: 7 }, { action: 'hold', note: 'x'.repeat(501) }]) {
    assert.deepEqual(modes.parseModeAction(raw, seller), { error: modes.HOLD_NOTE_NEEDED, status: 400 })
  }
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: '  Fake listings. ' }, seller), { action: 'hold', note: 'Fake listings.' })
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'x'.repeat(500) }, seller), { action: 'hold', note: 'x'.repeat(500) })
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'abc' }, { ...seller, listingsLive: false }), { action: 'hold', note: 'abc' })
})

test('the house shop cannot be held while listings are off', () => {
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'Stock take', confirmName: 'Bala Pasa' }, house(false)),
    { error: 'While seller listings are off, use Settings, Store status.', status: 409 })
})

test('the house shop needs its name typed to be held while listings are live', () => {
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'Stock take' }, house(true)), { error: modes.HOLD_NAME_NEEDED, status: 409 })
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'Stock take', confirmName: 'Bala' }, house(true)), { error: modes.HOLD_NAME_NEEDED, status: 409 })
  assert.deepEqual(modes.parseModeAction({ action: 'hold', note: 'Stock take', confirmName: ' bala pasa ' }, house(true)), { action: 'hold', note: 'Stock take' })
  // The note is asked for first, so a missing note is not hidden behind the name.
  assert.deepEqual(modes.parseModeAction({ action: 'hold', confirmName: 'Bala Pasa' }, house(true)), { error: modes.HOLD_NOTE_NEEDED, status: 400 })
})

test('release, end-holiday and end-maintenance need nothing else', () => {
  for (const action of ['release', 'end-holiday', 'end-maintenance']) {
    for (const ctx of [seller, house(true), house(false)]) assert.deepEqual(modes.parseModeAction({ action }, ctx), { action })
  }
  for (const raw of [null, 'hold', [], {}, { action: 'pause' }, { action: 'HOLD', note: 'abc' }]) {
    assert.deepEqual(modes.parseModeAction(raw, seller), { error: 'Unknown action.', status: 400 })
  }
})

test("the typed-name copy agrees with shop-state's typedNameMatches", () => {
  for (const [typed, name] of [['Bala Pasa', 'Bala Pasa'], [' bala pasa ', 'Bala Pasa'], ['Bala', 'Bala Pasa'], ['', ''], ['', 'x'], [null, 'x'], [undefined, ''], [5, '5'], ['X ', ' x'], ['a  b', 'a b']]) {
    assert.equal(modes._typedNameMatches(typed, name), typedNameMatches(typed, name), JSON.stringify([typed, name]))
  }
  assert.doesNotMatch(readFileSync(root + 'src/lib/catalog/admin-modes.ts', 'utf8'), /^\s*import\s/m)
})

test('the modes route requires ADMIN and revalidates', () => {
  const route = src('src/app/api/admin/shops/[shopId]/modes/route.ts')
  const guard = route.indexOf("const guard = await requireRole('ADMIN')")
  assert.ok(guard > 0)
  assert.ok(route.indexOf("if ('error' in guard) return guard.error") > guard)
  assert.ok(route.indexOf('applyShopMode(') > guard)
  assert.ok(route.indexOf('await body(req)') > guard)
  // A refusal writes nothing, so it rebuilds nothing; a write always does.
  const refused = route.indexOf('if (!result.ok) return')
  assert.ok(refused > 0 && refused < route.indexOf("revalidatePath('/', 'layout')"))
  assert.ok(route.indexOf('forgetModeBoundaries()') > refused)
  assert.match(route, /export const dynamic = 'force-dynamic'/)
  assert.equal(route.split('export async function').length - 1, 1)
})

test('each admin action is the write the spec names', () => {
  const store = src('src/lib/catalog/admin-modes-store.ts')
  assert.match(store, /\{ maintenanceBy: 'ADMIN', maintenanceSince: now, maintenanceUntil: null, maintenanceNote: parsed\.note \}/)
  assert.match(store, /await closeOpen\('VENDOR'\)\n\s+await tx\.shopMaintenance\.create\(\{ data: \{ shopId, startedAt: now, setBy: 'ADMIN', profileId: adminId \} \}\)/)
  assert.match(store, /where: \{ id: shopId, maintenanceBy: 'ADMIN' \},\n\s+data: \{ maintenanceBy: null, maintenanceSince: null, maintenanceUntil: null, maintenanceNote: null \}/)
  assert.match(store, /where: \{ id: shopId, maintenanceBy: 'VENDOR' \},\n\s+data: \{ maintenanceBy: null, maintenanceSince: null, maintenanceUntil: null, maintenanceNote: null \}/)
  assert.match(store, /const ended = endHoliday\(\{ holidayStart: start, holidayEnd: shop\.holidayEnd, holidayClosedSince: since \}, now\)/)
  assert.match(store, /\? \{ cancelledAt: now, endedBy: 'ADMIN' \}\n\s+: \{ \.\.\.\(ended\.history\.startDay \? \{ startDay: ended\.history\.startDay \} : \{\}\), endDay: ended\.history\.endDay, endedBy: 'ADMIN' \}/)
  assert.match(store, /\{ endedAt: now, endedBy: 'ADMIN' \}/)
  // A hold never touches the holiday columns: it sits on top, and the holiday is still there when it lifts.
  const hold = store.slice(store.indexOf("if (parsed.action === 'hold')"), store.indexOf("if (parsed.action === 'release')"))
  assert.doesNotMatch(hold, /holidayStart|holidayEnd/)
  assert.doesNotMatch(store, /status: 'PAUSED'|revalidatePath/)
})

test('the vendor page shows the mode, the history and the pointer for the house shop', () => {
  const get = src('src/app/api/admin/vendors/[id]/route.ts')
  assert.match(get, /adminShopModes\(shopIds, now\)/)
  assert.match(get, /modes: modes\[s\.id\] \?\? null/)
  assert.match(get, /listingsLive: listings\?\.value === 'true'/)
  const store = src('src/lib/catalog/admin-modes-store.ts')
  assert.match(store, /\.slice\(0, 5\)/)
  assert.match(store, /\.slice\(0, 10\)/)
  assert.match(store, /hoursUsed: Math\.round\(maintenanceHoursUsed\(recent, now\)\)/)
  const card = src('src/components/admin/ShopModeControls.tsx')
  for (const label of ['>Close this shop<', '>Reopen<', '>End holiday<', '>End maintenance<']) assert.ok(card.includes(label), label)
  assert.match(card, /const pointer = isPlatform && !listingsLive/)
  assert.match(card, /\{PLATFORM_LISTINGS_OFF_ADMIN\}/)
  assert.match(card, /href="\/admin\/settings"/)
  assert.doesNotMatch(card, /text-xs|text-\[1[01]px\]/)
  assert.match(src('src/components/admin/VendorDetail.tsx'), /<ShopModeControls shop=\{\{ id: s\.id, name: s\.name, modes: s\.modes \}\} isPlatform=\{vendor\.isPlatform\} listingsLive=\{vendor\.listingsLive\}/)
  assert.equal(modes.LISTINGS_OFF_NOTE, 'Shop holidays and maintenance of your own shop do not apply while seller listings are off.')
  assert.match(src('src/components/admin/VendorsBoard.tsx'), /\{LISTINGS_OFF_NOTE\}/)
})

test('under a hold the admin still sees the shop\'s holiday, with End holiday', () => {
  const store = src('src/lib/catalog/admin-modes-store.ts')
  // Filled from the columns, not from the mode in effect: a hold reports maintenance and would hide it.
  assert.match(store, /holiday: s\.holidayStart && s\.holidayEnd && s\.holidayEnd >= today \? \{ start: s\.holidayStart, end: s\.holidayEnd \} : null,/)
  assert.match(store, /holidayRunning: !!s\.holidayStart && !!s\.holidayEnd && s\.holidayStart <= today && today <= s\.holidayEnd,/)
  assert.doesNotMatch(store, /holiday: m\.mode === 'holiday' \|\| m\.upcoming/)
  const card = src('src/components/admin/ShopModeControls.tsx')
  // The button depends on the holiday alone, never on the hold.
  assert.match(card, /\{m\.holiday && <Button[^\n]*>End holiday<\/Button>\}/)
  assert.match(card, /reopening it leaves it on holiday\./)
})
