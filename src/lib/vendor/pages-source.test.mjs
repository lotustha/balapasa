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

// ── The seller's product editor (seller product editor, Task 7) ─────────────

const FORM = 'src/components/vendor/SellerProductForm.tsx'
const PRODUCTS_BOARD = 'src/components/vendor/ProductsBoard.tsx'
const UPLOADER = 'src/components/admin/ImageUploader.tsx'

/** The keys of SellerProductInput, read from its type in the rules file. */
function sellerInputKeys() {
  const rules = code('src/lib/vendor/product-edit.ts')
  const at = rules.indexOf('export type SellerProductInput = {')
  assert.ok(at >= 0, 'the rules file declares SellerProductInput')
  const block = rules.slice(at, rules.indexOf('\n}', at))
  return [...block.matchAll(/^\s+(\w+)\??:/gm)].map(m => m[1])
}

test('the add and edit pages are server components that await their address and render the form', () => {
  const add = code('src/app/(vendor)/vendor/products/new/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(add), false)
  assert.match(add, /await searchParams/)
  assert.match(add, /<SellerProductForm shopId=\{/)
  const edit = code('src/app/(vendor)/vendor/products/[id]/edit/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(edit), false)
  assert.match(edit, /await params/)
  assert.match(edit, /await searchParams/)
  assert.match(edit, /<SellerProductForm shopId=\{[^}]+\} productId=\{id\}/)
})

test('the form saves only keys of SellerProductInput, plus the shop', () => {
  const form = code(FORM)
  assert.match(form, /^'use client'\n/)
  const list = form.match(/const SAVE_KEYS = \[([^\]]+)\] as const satisfies readonly \(keyof SellerProductInput\)\[\]/)
  assert.ok(list, 'one named list of the keys a save sends, checked against the type')
  const keys = [...list[1].matchAll(/'(\w+)'/g)].map(m => m[1])
  const allowed = sellerInputKeys()
  assert.ok(keys.length >= 10)
  for (const key of keys) assert.ok(allowed.includes(key), `${key} is not a key of SellerProductInput`)
  // The body is built from that list one key at a time, never spread from the loaded product.
  const save = form.slice(form.indexOf('function saveBody('), form.indexOf('\n  }\n', form.indexOf('function saveBody(')))
  assert.match(save, /const out: Record<string, unknown> = \{ shopId \}/)
  assert.match(save, /for \(const key of SAVE_KEYS\) out\[key\] = /)
  assert.equal(/\.\.\./.test(save), false, 'nothing is spread into the body')
  // Every body the form sends is the save or the shop alone.
  const bodies = [...form.matchAll(/JSON\.stringify\(([^)]*\)?)\)/g)].map(m => m[1])
  assert.ok(bodies.length >= 1)
  for (const b of bodies) assert.ok(b === 'saveBody()' || b === '{ shopId }', `the form sends ${b}`)
})

test('the form reaches no staff route', () => {
  const form = code(FORM)
  assert.equal(/from ['"][^'"]*app\/api\/admin/.test(form), false, 'imports nothing from src/app/api/admin')
  assert.equal(form.includes('/api/admin/'), false, 'fetches no /api/admin/ address')
  // The staff pickers that fetch the media library are not used.
  for (const staffOnly of ['GalleryPickerModal', 'VariantsEditor', 'VideoUploader']) {
    assert.equal(form.includes(staffOnly), false, `${FORM} uses ${staffOnly}`)
  }
  // Pictures go to the signed-in upload route, without the library or an outside address.
  assert.match(form, /<ImageUploader[^>]*uploadUrl="\/api\/upload\/image"/)
  assert.match(form, /<ImageUploader[^>]*library=\{false\}/)
  assert.match(form, /<ImageUploader[^>]*max=\{PRODUCT_LIMITS\.imagesMax\}/)
  const uploader = code(UPLOADER)
  assert.match(uploader, /uploadUrl = '\/api\/admin\/upload'/, 'the staff form keeps today\'s address')
  const shown = withoutGuarded(uploader, 'library')
  for (const marker of ['setPickerOpen(true)', 'setShowUrl(true)', '<GalleryPickerModal']) {
    assert.ok(uploader.includes(marker), `${UPLOADER} has no ${marker}`)
    assert.equal(shown.includes(marker), false, `${UPLOADER}: ${marker} shows without the library`)
  }
})

test('the form names its button for what the save does, and shows the locked sentence', () => {
  const form = code(FORM)
  assert.match(form, /'Send for review'/)
  assert.match(form, /'Save'/)
  assert.match(form, /features\['products\.autopublish'\] === true/)
  assert.match(form, /LOCKED_SENTENCE/)
  assert.match(form, /fieldErrors\[/)
  assert.match(form, /Show on the store/)
  // The editor opens the reviewed fields as the seller last saved them, not the approved ones.
  assert.match(form, /const draft = product\?\.draft\n/)
  assert.match(form, /useState\(draft\?\.name \?\? ''\)/)
})

test('the board offers Add product only when the shop has the product editor', () => {
  const board = code(PRODUCTS_BOARD)
  assert.match(board, /const editOn = [^\n]*features\['products\.edit'\] === true\n/)
  assert.match(board, /useLoad<.+>\(shop \? `\/api\/vendor\/shops\/\$\{encodeURIComponent\(shop\.id\)\}` : null\)/)
  assert.ok(board.includes('Add product'))
  assert.equal(withoutGuarded(board, 'editOn').includes('Add product'), false, 'Add product shows without the switch')
})

test('the board marks products made here and their review states; Daraz rows keep their tools', () => {
  const board = code(PRODUCTS_BOARD)
  assert.match(board, /const made = p\.master === 'SITE'/)
  for (const words of ['>Made here<', '>Waiting for review<', '>Not approved<', '>Change waiting for review<', 'p.reviewNote']) {
    assert.ok(board.includes(words), `the board has no ${words}`)
  }
  // Edit opens the form when the switch is on, else says the locked sentence.
  const madeBlock = withoutGuarded(board, 'made')
  assert.equal(madeBlock.includes('>Made here<'), false, 'Made here is only on rows made here')
  assert.match(board, /\/vendor\/products\/\$\{encodeURIComponent\(p\.id\)\}\/edit\?shopId=/)
  assert.match(board, /\{LOCKED_SENTENCE\}/)
  // The Daraz-only tools are not on a product made here (its video and price go through the editor).
  assert.match(board, /\{canSoldOut && !block && !made && \(/)
  assert.match(board, /\{canPrice && !block && !made && \(/)
  assert.match(board, /\{shop\.abilities\.edit && !block && !made && \(/)
})

test('the form gives a product a video link, sent only when it changed, and it counts as reviewed', () => {
  const form = code(FORM)
  const list = form.match(/const SAVE_KEYS = \[([^\]]+)\] as const/)
  assert.ok(list, 'the SAVE_KEYS list')
  assert.ok([...list[1].matchAll(/'(\w+)'/g)].map(m => m[1]).includes('videoUrl'), 'videoUrl is one of the keys a save sends')
  assert.match(form, /useState\(draft\?\.videoUrl \?\? ''\)/)
  assert.match(form, /const videoChanged = videoUrl\.trim\(\) !== \(draft\?\.videoUrl \?\? ''\)/)
  assert.match(form, /videoUrl: videoChanged \? videoUrl\.trim\(\) \|\| null : undefined,/)
  assert.match(form, /\|\| videoChanged\n/)
  assert.match(form, /id="field-videoUrl"/)
})

test('a refused change to a product on sale shows its note on the board and in the form', () => {
  const board = code(PRODUCTS_BOARD)
  assert.match(board, /refusedChangeNote\(\{ state: p\.state, reviewNote: p\.reviewNote, hasPendingEdit: p\.hasPendingEdit === true \}\)/)
  assert.ok(board.includes('>Change not approved<'))
  assert.match(board, /\{changeNote\}/)
  const form = code(FORM)
  assert.match(form, /const changeNote = product \? refusedChangeNote\(product\) : null/)
  assert.ok(form.includes('>Change not approved<'))
  assert.match(form, /\{changeNote\}/)
})

test('the review queue draws the lists descriptionLists gives, and the shop\'s blocks', () => {
  // What is in the lists is tested on descriptionLists and shopBlocksHeading (product-review.test.mjs);
  // here, that the queue draws every list it is given, each address as an item.
  const queue = code('src/components/admin/ProductReviewQueue.tsx')
  assert.match(queue, /const lists = descriptionLists\(html\)/)
  assert.match(queue, /\{lists\.map\(\(\{ label, addresses \}\) => \(\n\s*<div key=\{label\}>\n\s*<p [^>]*>\{label\}<\/p>/)
  assert.match(queue, /\{addresses\.map\(address => <li key=\{address\}[^>]*>\{address\}<\/li>\)\}/)
  assert.match(queue, /const blocksHeading = shopBlocksHeading\(item\.shopBlocks \?\? \[\]\)/)
  assert.match(queue, /\{blocksHeading && \(/)
  assert.match(queue, /\{item\.shopBlocks\.map\(\(block, i\) => \(/)
  assert.match(queue, /\{block\.name\}<\/span>: \{block\.reason\}/)
})

test('the editor screens use no em dash', () => {
  for (const file of [FORM, PRODUCTS_BOARD, 'src/app/(vendor)/vendor/products/new/page.tsx', 'src/app/(vendor)/vendor/products/[id]/edit/page.tsx']) {
    assert.equal(src(file).includes('\u2014'), false, `${file} has an em dash`)
  }
})
