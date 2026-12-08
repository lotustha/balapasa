import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseMaintenance } from './site-settings-shared.ts'
import { validateMaintenance } from './site-mode.ts'

// The admin's Store status tab and the settings route that saves it. Reads source (comments taken
// out first), plus the rule the route applies.

const root = fileURLToPath(new URL('../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const ROUTE = 'src/app/api/admin/settings/route.ts'
const PAGE = 'src/app/(admin)/admin/settings/page.tsx'

test('the settings route validates MAINTENANCE_JSON before its first write', () => {
  const text = src(ROUTE)
  const post = text.slice(text.indexOf('export async function POST'))
  const check = post.indexOf('validateMaintenance(posted, new Date(), parseMaintenance(row[0]?.value))')
  assert.ok(check > 0, 'the route calls validateMaintenance with the stored value')
  for (const write of ['INSERT INTO app_settings', 'stampPublicSinceQuietly()', 'revalidatePath(']) {
    assert.ok(post.indexOf(write) > check, `${write} comes after the check`)
  }
  // Still an owner decision, and decided before the value is even read.
  assert.ok(post.indexOf("guard.user.role !== 'ADMIN'") < check)
  assert.match(text, /const ADMIN_ONLY_KEYS = \[MAINTENANCE_KEY, /)
  assert.match(text, /'MAINTENANCE_JSON',\n\s+'GA_MEASUREMENT_ID'|'MAINTENANCE_JSON',/)   // still public: a save rebuilds the storefront
})

test('a refused maintenance value saves nothing else in the body', () => {
  const text = src(ROUTE)
  const post = text.slice(text.indexOf('export async function POST'))
  const block = post.slice(post.indexOf('if (MAINTENANCE_KEY in body) {'), post.indexOf('const entries = Object.entries(body)'))
  // Bad JSON and a refused value both answer 400 before the loop that writes the entries.
  assert.equal(block.match(/\{ status: 400 \}\)/g).length, 2)
  assert.match(block, /if \('error' in checked\) return Response\.json\(\{ error: checked\.error \}, \{ status: 400 \}\)/)
  // What is stored is the validator's normalized value, not the posted text.
  assert.match(block, /body\[MAINTENANCE_KEY\] = JSON\.stringify\(checked\.value\)/)
  assert.ok(post.indexOf('for (const [key, value] of entries)') > post.indexOf('if (MAINTENANCE_KEY in body) {'))
})

test('what the route stores for an old five-key value means what it meant', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  for (const closed of [false, true]) for (const ordersPaused of [false, true]) {
    const posted = { closed, ordersPaused, title: 'Back soon', message: 'Stock count', backBy: '2027-10-06T22:00' }
    const checked = validateMaintenance(posted, now, parseMaintenance(null))
    assert.deepEqual(parseMaintenance(JSON.stringify(checked.value)), { ...posted, startsAt: '', endsAt: '', holiday: null })
  }
})

test('the tab is called Store status and keeps its id', () => {
  const text = src(PAGE)
  assert.match(text, /\{ id: 'maintenance',\s+icon: Wrench,\s+label: 'Store status',/)
  assert.match(text, /tab === 'maintenance' && \(\n\s+<MaintenanceSection \/>/)
  assert.match(src('src/components/admin/admin-nav-items.ts'), /holiday store status/)
  assert.match(src('src/app/(admin)/layout.tsx'), /Change in Settings, Store status/)
})

test('the Store status tab has the spec\'s three blocks and its exact choices', () => {
  const text = src(PAGE)
  const section = text.slice(text.indexOf('function MaintenanceSection()'))
  for (const heading of ['<SectionTitle>Maintenance</SectionTitle>', '<SectionTitle>Holiday</SectionTitle>', '<SectionTitle>What customers see now</SectionTitle>']) {
    assert.ok(section.includes(heading), heading)
  }
  for (const label of ["label: 'Now'", "label: 'At a time'", "label: 'When I switch it off'", "label: 'Pause orders'", "label: 'Take orders and send them after the holiday'"]) {
    assert.ok(section.includes(label), label)
  }
  // The hint shows only without an end time.
  assert.match(section, /\{!endAt && ' The store does not reopen by itself: switch it back on here\.'\}/)
  // Switch off saves clearMaintenance, so no schedule or holiday closes the store again.
  assert.match(section, /post\('off', clearMaintenance\(stored\)\)/)
  // The lines are of what is stored, from the one summary function.
  assert.match(section, /const lines = siteModeSummary\(stored, now\)/)
  // The Saturday warning, only when orders are taken.
  assert.match(section, /h\.orders === 'accepted' && saturdayAfter\(draft\)/)
  assert.match(section, /\{HOLIDAY_SATURDAY_WARNING\}/)
  // No text under 12px in this tab.
  assert.doesNotMatch(section.slice(0, section.indexOf('\n}\n')), /text-\[1[01]px\]|<Hint>/)
})
