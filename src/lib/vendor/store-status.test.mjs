import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as words from './store-status-words.ts'

// The vendor panel's Store status: its two routes, the queries behind them and the card's words.
// The routes and queries need a database, so they are held by reading their source (comments
// taken out first); the sentences are pure.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const HOLIDAY = 'src/app/api/vendor/shops/[shopId]/holiday/route.ts'
const MAINTENANCE = 'src/app/api/vendor/shops/[shopId]/maintenance/route.ts'
const QUERIES = 'src/lib/vendor/store-status.ts'

/** The body of one exported function of the queries file. */
function body(name) {
  const text = src(QUERIES)
  const at = text.indexOf(`export async function ${name}(`)
  assert.ok(at >= 0, name)
  const next = text.indexOf('\nexport ', at + 1)
  return text.slice(at, next < 0 ? text.length : next)
}

test('every new vendor route starts with requireVendor', () => {
  for (const [file, count] of [[HOLIDAY, 3], [MAINTENANCE, 1]]) {
    const text = src(file)
    const handlers = text.split(/export async function (?:GET|PUT|DELETE|POST|PATCH)\(/).slice(1)
    assert.equal(handlers.length, count, file)
    for (const h of handlers) {
      // The gate comes before the body is read and before any query.
      const gate = h.indexOf('const gate = await requireVendor()')
      assert.ok(gate > 0, file)
      assert.ok(h.indexOf("if ('error' in gate) return gate.error") > gate, file)
      for (const later of ['await body(req)', 'getStoreStatus(', 'saveHoliday(', 'endHolidayNow(', 'setMaintenance(']) {
        const at = h.indexOf(later)
        if (at >= 0) assert.ok(at > gate, `${file}: ${later}`)
      }
    }
    assert.match(text, /export const dynamic = 'force-dynamic'/)
    assert.doesNotMatch(text, /prisma\./, `${file} reads through the queries only`)
  }
})

test('the holiday routes need shops.manage and maintenance needs shop.edit', () => {
  assert.match(body('saveHoliday'), /await gate\(access, shopId, 'shops\.manage'\)/)
  assert.match(body('endHolidayNow'), /await gate\(access, shopId, 'shops\.manage'\)/)
  assert.match(body('setMaintenance'), /await gate\(access, shopId, 'shop\.edit'\)/)
  const text = src(QUERIES)
  const gate = text.slice(text.indexOf('async function gate('), text.indexOf('class Held'))
  assert.match(gate, /ability === 'shops\.manage' \? access\.can\('shops\.manage'\) : access\.can\('shop\.edit', shopId\)/)
})

test('no vendor mode route calls revalidatePath', () => {
  for (const file of [HOLIDAY, MAINTENANCE, QUERIES, 'src/components/vendor/StoreStatusCard.tsx']) {
    assert.doesNotMatch(src(file), /revalidatePath|revalidateTag|next\/cache/, file)
  }
})

test('the vendor mode queries check access.shopIds before any ability', () => {
  const text = src(QUERIES)
  const gate = text.slice(text.indexOf('async function gate('), text.indexOf('class Held'))
  const mine = gate.indexOf('if (!access.shopIds.includes(shopId)) return NOT_FOUND')
  assert.ok(mine > 0)
  assert.ok(mine < gate.indexOf('access.can('))
  assert.ok(mine < gate.indexOf('ownShop('))
  // The read names the vendor, so a shop id of another vendor finds nothing.
  assert.match(text, /prisma\.shop\.findFirst\(\{ where: \{ id: shopId, vendorId: access\.vendorId, status: \{ not: 'ARCHIVED' \} \}, select: modeSelect \}\)/)
  const status = body('getStoreStatus')
  assert.ok(status.indexOf('if (!access.shopIds.includes(shopId)) return null') < status.indexOf('ownShop('))
  // Each write goes through the gate first.
  for (const name of ['saveHoliday', 'endHolidayNow', 'setMaintenance']) {
    const b = body(name)
    const g = b.indexOf('await gate(access, shopId,')
    assert.ok(g > 0 && g < b.indexOf('prisma.'), name)
    assert.match(b, /if \('ok' in shop\) return shop/, name)
  }
  // The answers: not found, forbidden, the hold sentence, the listings pointer.
  assert.match(text, /const NOT_FOUND: ModeResult = \{ ok: false, status: 404, error: 'Not found' \}/)
  assert.match(text, /const HELD: ModeResult = \{ ok: false, status: 403, error: HOLD_REFUSAL \}/)
  assert.match(text, /const LISTINGS_OFF: ModeResult = \{ ok: false, status: 409, error: PLATFORM_LISTINGS_OFF \}/)
  assert.match(gate, /if \(access\.isPlatform && !\(await listingsLive\(\)\)\) return LISTINGS_OFF/)
})

test('every vendor mode write is guarded by maintenance_by in its WHERE clause', () => {
  const text = src(QUERIES)
  assert.match(text, /const NOT_HELD: Prisma\.ShopWhereInput = \{ OR: \[\{ maintenanceBy: null \}, \{ maintenanceBy: \{ not: 'ADMIN' \} \}\] \}/)
  let writes = 0
  for (const name of ['saveHoliday', 'endHolidayNow', 'setMaintenance']) {
    const b = body(name)
    const updates = [...b.matchAll(/tx\.shop\.updateMany\(\{\s*where: \{([^\n]*)\},\n/g)]
    assert.ok(updates.length >= 1, name)
    for (const u of updates) {
      writes++
      assert.match(u[1], /id: shopId, vendorId: access\.vendorId,/, name)
      assert.match(u[1], /AND: \[NOT_HELD\]/, name)
    }
    // No other way to write a shop row.
    assert.doesNotMatch(b, /shop\.update\(|shop\.upsert\(|UPDATE shops/, name)
    // A holiday save that changed nothing reads the shop again, and the gate answers a hold there.
    assert.match(b, name === 'saveHoliday' ? /if \(err instanceof Moved\) return again \? CHANGED : saveHoliday\(/ : /if \(err instanceof Held\) return HELD/, name)
  }
  assert.equal(writes, 4)
  assert.equal(text.split('tx.shop.updateMany(').length - 1, 4)
  assert.doesNotMatch(text, /prisma\.shop\.update|\$executeRaw|\$queryRaw/)
  // No rows changed by a write that should have changed one means the hold arrived first.
  assert.equal(text.split('if (count === 0) throw new Held()').length - 1, 1)
  assert.equal(text.split('throw new Held()').length - 1, 2)
  assert.equal(text.split('if (count === 0) throw new Moved()').length - 1, 1)
})

test('a holiday save passes the latest hand-over deadline of the open website orders', () => {
  const save = body('saveHoliday')
  assert.match(save, /holidayStartRefusal\(checked\.start, await latestHandOver\(shopId\), now\)/)
  assert.ok(save.indexOf('validateHoliday(') < save.indexOf('holidayStartRefusal('))
  assert.ok(save.indexOf('holidayStartRefusal(') < save.indexOf('prisma.$transaction'))
  const latest = body('latestHandOver')
  assert.match(latest, /stage: \{ in: \['NEW', 'ACCEPTED', 'PACKED'\] \}/)
  assert.match(latest, /o\.handOverBy \?\? addWorkingDays\(o\.acceptBy, selling\?\.handoverDays \?\? 0, holidays\)/)
})

test('switching maintenance on again does not start its hours again, and off clears only a vendor maintenance', () => {
  const b = body('setMaintenance')
  assert.match(b, /if \(mode\.mode === 'maintenance' && !mode\.adminHold\) return \{ ok: true \}/)
  assert.match(b, /validateMaintenanceOn\(await recentRuns\(tx, shopId, now\), now, \{ holidayInEffect: mode\.mode === 'holiday' \}\)/)
  assert.match(b, /where: \{ id: shopId, vendorId: access\.vendorId, maintenanceBy: 'VENDOR', AND: \[NOT_HELD\] \}/)
  assert.match(b, /expired \? \{ endedAt: run\.until, endedBy: 'EXPIRED' \} : \{ endedAt: now, endedBy: 'VENDOR' \}/)
})

test('the card is above "Pause this shop" and built from the panel\'s own pieces', () => {
  const page = src('src/app/(vendor)/vendor/shops/[shopId]/page.tsx')
  const card = page.indexOf('<StoreStatusCard shopId={shop.id} />')
  assert.ok(card > 0)
  assert.ok(card < page.indexOf('aria-label="Pause or remove"'))
  assert.match(page, /\{!shop\.ban && \(\(shop\.abilities\.edit \|\| shop\.abilities\.manage\) && <StoreStatusCard shopId=\{shop\.id\} \/>\)\}/)
  const text = src('src/components/vendor/StoreStatusCard.tsx')
  assert.match(text, /import \{ api, Button, card, ErrorNote, Field, Loading, OkNote, Switch, useLoad \} from '@\/components\/vendor\/ui'/)
  assert.doesNotMatch(text, /<button|<input|text-\[1[01]px\]|text-xs/)
  assert.match(text, /type="date" min=\{tomorrow\}/)
  // The platform's own shop while listings are off: the pointer and no control.
  assert.match(text, /if \(status\.isPlatform && !status\.listingsLive\) return frame\(<p className="text-sm text-slate-600">\{PLATFORM_LISTINGS_OFF\}<\/p>\)/)
  // A refusal is shown beside its own control.
  assert.match(text, /\{holidayError && <p role="alert"/)
  assert.match(text, /\{maintenanceError && <p role="alert"/)
  // Under a hold there is no control at all.
  assert.match(text, /\{!status\.adminHold && \(/)
})

test('the card says what is in effect now', () => {
  const v = over => ({ mode: null, adminHold: false, holidayUntil: null, maintenanceUntil: null, ...over })
  assert.equal(words.nowLine(v()), 'Open')
  assert.equal(words.nowLine(v({ mode: 'holiday', holidayUntil: 'Saturday 16 October' })), 'On holiday until Saturday 16 October')
  assert.equal(words.nowLine(v({ mode: 'maintenance', maintenanceUntil: 'Wednesday 10 March, 4:30 pm' })), 'Closed for maintenance until Wednesday 10 March, 4:30 pm')
  assert.equal(words.nowLine(v({ mode: 'maintenance', adminHold: true })), 'Closed by Bala Pasa')
  assert.equal(words.nowLine(v({ mode: 'holiday', adminHold: true, holidayUntil: 'x' })), 'Closed by Bala Pasa')
})

test('the card\'s sentences are the spec\'s', () => {
  assert.equal(words.STORE_STATUS_TITLE, 'Store status')
  assert.equal(words.holidayLimits(12, 60), 'Up to 30 days. Starts tomorrow at the earliest. 7 days between holidays. 12 of 60 days used this year.')
  assert.equal(words.holidayLimits(undefined, 60), 'Up to 30 days. Starts tomorrow at the earliest. 7 days between holidays. 0 of 60 days used this year.')
  assert.equal(words.holidaySaved('Wednesday 6 October'), 'Your shop is hidden from search from Wednesday 6 October. Website orders placed before then must still be handed over on time.')
  assert.equal(words.maintenanceOnHint('Wednesday 10 March, 4:30 pm'), 'Customers can still see your shop but cannot order. It reopens by itself at Wednesday 10 March, 4:30 pm.')
  assert.equal(words.maintenanceOnHint(null), 'Customers can still see your shop but cannot order.')
  assert.equal(words.maintenanceHours(62.9), 'Up to 72 hours in any 7 days. 62 hours left.')
  assert.equal(words.maintenanceHours(1), 'Up to 72 hours in any 7 days. 1 hour left.')
  assert.equal(words.maintenanceHours(-3), 'Up to 72 hours in any 7 days. 0 hours left.')
  assert.equal(words.cutoffLine('Friday 1 October, 12:00 am', false), 'New website orders stop at Friday 1 October, 12:00 am, so none is due during your holiday.')
  assert.equal(words.cutoffLine('Friday 1 October, 12:00 am', true), 'New website orders stopped at Friday 1 October, 12:00 am, so none is due during your holiday.')
  assert.equal(words.handOverLine('Tuesday 5 October'), 'You have website orders to hand over by Tuesday 5 October.')
  assert.equal(words.handOverLine(null), null)
  assert.doesNotMatch(readFileSync(root + 'src/lib/vendor/store-status-words.ts', 'utf8'), /^\s*import\s/m)
})

test('the Now line says the shop takes no new orders once the holiday cutoff has passed', () => {
  const base = { mode: null, adminHold: false, holidayUntil: 'Saturday 16 October', maintenanceUntil: null }
  assert.equal(words.NOW_BEFORE_HOLIDAY, 'Not taking new orders before your holiday')
  assert.equal(words.nowLine({ ...base, closedBeforeHoliday: true }), 'Not taking new orders before your holiday')
  assert.equal(words.nowLine({ ...base, closedBeforeHoliday: false }), 'Open')
  // What is really in effect still wins.
  assert.equal(words.nowLine({ ...base, mode: 'maintenance', closedBeforeHoliday: true }), 'Closed for maintenance')
  assert.equal(words.nowLine({ ...base, adminHold: true, closedBeforeHoliday: true }), 'Closed by Bala Pasa')
  const text = src(QUERIES)
  assert.match(text, /closedBeforeHoliday: since !== null && mode\.mode === null,/)
  const card = src('src/components/vendor/StoreStatusCard.tsx')
  assert.match(card, /closedBeforeHoliday: status\.closedBeforeHoliday,/)
})

test('the card says what changing a holiday costs once the shop has been closed by it', () => {
  assert.equal(
    words.givingUpLine(4, 'Monday 1 March', 'Friday 12 March'),
    'Your shop has been closed for this holiday since Monday 1 March. Changing or removing it now ends it today: 4 days count as holiday days, and your next holiday can start on Friday 12 March at the earliest.',
  )
  assert.match(words.givingUpLine(1, 'a', 'b'), /: 1 day counts as holiday days,/)
  const card = src('src/components/vendor/StoreStatusCard.tsx')
  assert.match(card, /\{ahead && status\.givingUp && status\.canHoliday && \(/)
  assert.match(card, /givingUpLine\(status\.givingUp\.days, day\(status\.givingUp\.from\), day\(status\.givingUp\.nextFrom\)\)/)
  const text = src(QUERIES)
  // Save, remove and the card all read the same fact, and the replaced row is kept as held days.
  assert.equal(text.split('holidayClosedSince(shop, now)').length - 1, 3)
  assert.match(text, /validateHoliday\(input, \{ now, current, history, closesOn \}\)/)
  assert.match(text, /\? \{ startDay: replaced\.startDay \?\? shop\.holidayStart \?\? today, endDay: replaced\.endDay, endedBy: 'VENDOR' \}/)
  // The cutoff counts only where the storefront applies it: a selling shop, listings and checkout both on.
  assert.match(text, /if \(!shop\.sellingSince\) return false/)
  assert.match(text, /key: \{ in: \[LIVE_KEY, CHECKOUT_KEY\] \}/)
})

test('two maintenance-on requests at once open one run: the check is in the write', () => {
  const text = src(QUERIES)
  assert.match(text, /const notOn = \(now: Date\): Prisma\.ShopWhereInput\[\] => \[\{ maintenanceSince: null \}, \{ maintenanceBy: 'VENDOR', maintenanceUntil: \{ lte: now \} \}\]/)
  const b = text.slice(text.indexOf('export async function setMaintenance'))
  assert.match(b, /bannedAt: null, AND: \[NOT_HELD\], OR: notOn\(now\) \},\n\s+data: \{ maintenanceSince: now,/)
  // The run is created only after the guarded write changed the row.
  const write = b.indexOf('OR: notOn(now)')
  const zero = b.indexOf('if (count === 0) {', write)
  const create = b.indexOf('tx.shopMaintenance.create(', write)
  assert.ok(write > 0 && zero > write && create > zero)
  assert.match(b.slice(zero, create), /if \(after\?\.maintenanceBy === 'VENDOR'\) return \{ ok: true \}\n\s+throw new Held\(\)/)
})

test('two holiday saves at once replace the holiday once: the read holiday is in the WHERE', () => {
  const text = src(QUERIES)
  const b = text.slice(text.indexOf('export async function saveHoliday'), text.indexOf('export async function endHolidayNow'))
  assert.match(b, /bannedAt: null, holidayStart: shop\.holidayStart, holidayEnd: shop\.holidayEnd, AND: \[NOT_HELD\] \},\n\s+data: \{ holidayStart: checked\.start, holidayEnd: checked\.end \},/)
  // The history is written only after the guarded write changed the row.
  const zero = b.indexOf('if (count === 0) throw new Moved()')
  assert.ok(zero > 0 && b.indexOf('tx.shopHoliday.updateMany(') > zero && b.indexOf('tx.shopHoliday.create(') > zero)
  // The loser reads again (the gate answers a hold, the rules see the new holiday), once.
  assert.match(b, /if \(err instanceof Moved\) return again \? CHANGED : saveHoliday\(access, shopId, input, profileId, now, true\)/)
  assert.match(text, /const CHANGED: ModeResult = \{ ok: false, status: 409, error: 'Your holiday was changed a moment ago\. Check it and try again\.' \}/)
})

test('for a selling shop the limits say the 7 days are counted to the moment orders stop', () => {
  assert.equal(
    words.holidayLimits(12, 60, true),
    'Up to 30 days. Starts tomorrow at the earliest. 7 days between holidays, counted to the moment your shop stops taking orders for the next one, which is some days before it starts. 12 of 60 days used this year.',
  )
  assert.equal(words.holidayLimits(12, 60, false), words.holidayLimits(12, 60))
  assert.match(src('src/components/vendor/StoreStatusCard.tsx'), /holidayLimits\(status\.usedThisYear, status\.yearMax, status\.cutoffApplies\)/)
  assert.match(src(QUERIES), /cutoffApplies: selling,/)
})
