import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source. A vendor panel page is a server component; what is interactive is a client
// board it renders (CLAUDE.md: pages are Server Components, `searchParams` is awaited).

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

test('the vendor Products page is a server component that awaits its address and renders the board', () => {
  const page = src('src/app/(vendor)/vendor/products/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(page), false)
  assert.equal(/\buse\(/.test(page), false)
  assert.match(page, /export default async function ProductsPage\(\{ searchParams \}: \{ searchParams: Promise</)
  assert.match(page, /await searchParams/)
  assert.match(page, /<ProductsBoard initialShopId=\{/)
})

test('the board is the client part and takes the shop from the page, not from the address', () => {
  const board = src('src/components/vendor/ProductsBoard.tsx')
  assert.match(board, /^'use client'\n/)
  assert.match(board, /export default function ProductsBoard\(\{ initialShopId \}: \{ initialShopId: string \}\)/)
  assert.match(board, /useState\(initialShopId\)/)
  assert.equal(board.includes('searchParams'), false)
})

// ── The blacklist screens (admin blacklist, Task 9) ─────────────────────────

/** Source with comments removed (`//` lines, `/* *\/` blocks, JSX `{/* *\/}`), so a comment never satisfies a check. */
const code = path => src(path).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** The text with every `{<guard> && ( ... )}` block taken out: what renders when the guard is false. */
function withoutGuarded(text, guard) {
  const opener = `{${guard} && (`
  let out = text
  for (let at = out.indexOf(opener); at >= 0; at = out.indexOf(opener)) {
    let depth = 0
    let end = at + opener.length - 1
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++
      else if (out[end] === ')' && --depth === 0) break
    }
    assert.equal(out[end + 1], '}', `${guard}: the block at ${at} does not close with )}`)
    out = out.slice(0, at) + out.slice(end + 2)
  }
  return out
}

const NAV_FILE = 'src/components/admin/admin-nav-items.ts'
const ADMIN_BOARD = 'src/components/admin/AdminProductsBoard.tsx'
const EDIT_PRODUCT = 'src/components/admin/EditProduct.tsx'
const VENDOR_DETAIL = 'src/components/admin/VendorDetail.tsx'
const CARD = 'src/components/vendor/BlacklistCard.tsx'
const SHELL = 'src/components/vendor/VendorShell.tsx'
const SHOP_PAGE = 'src/app/(vendor)/vendor/shops/[shopId]/page.tsx'

test('the admin nav shows Blacklist to admins only', async () => {
  const nav = code(NAV_FILE)
  // Beside Vendors, in the same group, and its minimum role comes from the one table.
  assert.match(nav, /item\('\/admin\/vendors',[^\n]*\n\s*item\('\/admin\/blacklist', \w+, +'Blacklist',/)
  const { pageMinRole } = await import('../admin-access.ts')
  assert.equal(pageMinRole('/admin/blacklist'), 'ADMIN')
  const page = code('src/app/(admin)/admin/blacklist/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(page), false)
  assert.match(page, /<BlacklistBoard\b/)
})

test('the products bulk bar can blacklist seller products and delete only platform ones', () => {
  const page = code('src/app/(admin)/admin/products/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(page), false, 'the products page is a server page')
  assert.match(page, /getCurrentUser\(\)/)
  assert.match(page, /<AdminProductsBoard role=\{/)
  const board = code(ADMIN_BOARD)
  assert.match(board, /^'use client'\n/)
  assert.match(board, /export default function AdminProductsBoard\(\{ role \}: \{ role: string \}\)/)
  assert.match(board, /const selectable = products\n/, 'every row is selectable')
  // Delete sends only the platform's ids and says how many seller rows it left out.
  assert.match(board, /body: JSON\.stringify\(\{ ids: platformSelected \}\)/)
  assert.match(board, /seller product\$\{[^}]*\} skipped/)
  assert.match(board, /Blacklist \(\{/)
  assert.match(board, /Lift \(\{/)
  assert.match(board, /\['blocked', 'Blacklisted'\]/, 'the status filter has blocked')
  assert.match(board, />Blacklisted</)
})

test('Blacklist, Lift and the private note are shown to admins only', () => {
  const board = code(ADMIN_BOARD)
  assert.match(board, /const isAdmin = role === 'ADMIN'\n/)
  const boardShown = withoutGuarded(board, 'isAdmin')
  for (const marker of ['<BlacklistDialog', '<LiftDialog', 'Blacklist ({', 'Lift ({']) {
    assert.ok(board.includes(marker), `${ADMIN_BOARD} has no ${marker}`)
    assert.equal(boardShown.includes(marker), false, `${ADMIN_BOARD}: ${marker} is outside an isAdmin check`)
  }
  // The chip and the reason label are for every role.
  assert.ok(boardShown.includes('>Blacklisted<'))

  const edit = code(EDIT_PRODUCT)
  assert.match(edit, /const isAdmin = role === 'ADMIN'\n/)
  const editShown = withoutGuarded(edit, 'isAdmin')
  for (const marker of ['<LiftDialog', 'block.note']) {
    assert.ok(edit.includes(marker), `${EDIT_PRODUCT} has no ${marker}`)
    assert.equal(editShown.includes(marker), false, `${EDIT_PRODUCT}: ${marker} is outside an isAdmin check`)
  }
  assert.ok(editShown.includes('>Blacklisted<'))
  // The server page hands the note over only to an admin.
  const editPage = code('src/app/(admin)/admin/products/[id]/edit/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(editPage), false)
  assert.match(editPage, /await params/)
  assert.match(editPage, /note: role === 'ADMIN' \? \w+\??\.note \?\? null : null/)
})

test('every vendor card uses the kind line alone', () => {
  const card = code(CARD)
  assert.match(card, /vendorBlockLine\(kind, reason, vendorNote\)/)
  // No title of its own, and no second word for what happened: the line says it once.
  assert.doesNotMatch(card, /<h[1-6]\b/)
  assert.doesNotMatch(card, /['">]\s*(Banned|Blocked|Closed)\b/i)
  const shell = code(SHELL)
  const at = shell.indexOf('<BlacklistCard')
  assert.ok(at >= 0, 'the shell renders the ban card')
  assert.match(shell.slice(at, shell.indexOf('/>', at)), /kind="seller"/)
  assert.doesNotMatch(shell.slice(Math.max(0, at - 300), at), /<h[1-6]\b/)
})

test('a banned shop card hides pause, catalog and delete', () => {
  const detail = code(VENDOR_DETAIL)
  const shown = withoutGuarded(detail, '!s.ban')
  for (const marker of ["shopStatus: 'PAUSED'", "shopStatus: 'ACTIVE'", '<StoreControls', '<AppearanceControls']) {
    assert.ok(detail.includes(marker), `${VENDOR_DETAIL} has no ${marker}`)
    assert.equal(shown.includes(marker), false, `${VENDOR_DETAIL}: ${marker} shows on a banned shop`)
  }
  assert.match(detail, />\s*Ban this shop\s*</)
  assert.match(detail, />\s*Lift ban\s*</)
  // Neither ban exists for the platform vendor.
  const notPlatform = withoutGuarded(detail, '!vendor.isPlatform')
  for (const marker of ['Ban this seller', 'Lift seller ban', 'Ban this shop']) {
    assert.ok(detail.includes(marker), `${VENDOR_DETAIL} has no ${marker}`)
    assert.equal(notPlatform.includes(marker), false, `${VENDOR_DETAIL}: ${marker} is offered for the platform vendor`)
  }
})

test('the vendor panel renders the ban card on a banned shop and in the shell', () => {
  const page = code(SHOP_PAGE)
  // Under a seller ban the shell's card is the only one.
  assert.match(page, /\{shop\.ban && !vendorBanned && <BlacklistCard kind="shop"/)
  const shown = withoutGuarded(page, '!shop.ban')
  for (const marker of ['<ShopForm', "setStatus('PAUSED')", "setStatus('ACTIVE')", 'setRemoving(true)', '/appearance`']) {
    assert.ok(page.includes(marker), `${SHOP_PAGE} has no ${marker}`)
    assert.equal(shown.includes(marker), false, `${SHOP_PAGE}: ${marker} shows on a banned shop`)
  }
  assert.match(code(SHELL), /\{me\.vendorBan && \(/)
  assert.match(code('src/app/(vendor)/vendor/page.tsx'), /<BannedPill \/>/)
  assert.match(code('src/components/vendor/ui.tsx'), />Banned</)
  const board = code('src/components/vendor/ProductsBoard.tsx')
  assert.match(board, /<BlacklistCard kind="product"/)
  assert.match(board, /Ask for a review \(\{/)
})

test('vendor me never returns the private note', () => {
  const me = code('src/app/api/vendor/me/route.ts')
  assert.match(me, /prisma\.vendorBan\.findFirst\(\{[\s\S]*?select: \{/)
  assert.match(me, /vendorBan: /)
  assert.doesNotMatch(me.replace(/decisionNote|vendorNote/g, ''), /\bnote\b/)
  assert.match(me, /vendorBanned: access\.vendorBanned/)
})
