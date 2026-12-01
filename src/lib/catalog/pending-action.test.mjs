import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PENDING_KEY, rememberAction, takeAction, peekReturnPath, safeReturnTo, returnAfterRegister, afterLoginPath, pendingFor,
} from './pending-action.ts'

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

const follow = { type: 'follow', slug: 'seed-gadget-house', path: '/shop/seed-gadget-house' }

test('an action is remembered and taken once', () => {
  const s = fakeStorage()
  rememberAction(s, follow)
  const match = a => a.type === 'follow' && a.slug === 'seed-gadget-house'
  assert.deepEqual(takeAction(s, match), follow)
  assert.equal(takeAction(s, match), null)
  assert.equal(s.map.has(PENDING_KEY), false)
})

test('an action for another shop is left in place', () => {
  const s = fakeStorage()
  rememberAction(s, follow)
  assert.equal(takeAction(s, a => a.type === 'follow' && a.slug === 'seed-kitchen-corner'), null)
  assert.equal(takeAction(s, a => a.type === 'save'), null)
  assert.deepEqual(takeAction(s, a => a.type === 'follow' && a.slug === 'seed-gadget-house'), follow)
})

test('a save action is remembered with its product', () => {
  const s = fakeStorage()
  const save = { type: 'save', productId: 'p1', path: '/products/a-thing' }
  rememberAction(s, save)
  assert.equal(peekReturnPath(s), '/products/a-thing')
  assert.deepEqual(takeAction(s, a => a.type === 'save' && a.productId === 'p1'), save)
})

test('the return path is given only for a local path', () => {
  const s = fakeStorage()
  assert.equal(peekReturnPath(s), null)
  rememberAction(s, follow)
  assert.equal(peekReturnPath(s), '/shop/seed-gadget-house')
  // peeking does not take it
  assert.equal(peekReturnPath(s), '/shop/seed-gadget-house')
  for (const path of ['//evil.example', 'https://evil.example/x', 'http://evil.example', 'shop/x', '', '/\\evil.example']) {
    s.setItem(PENDING_KEY, JSON.stringify({ ...follow, path }))
    assert.equal(peekReturnPath(s), null, path)
  }
})

test('broken stored JSON is treated as no action', () => {
  for (const raw of ['{not json', '"text"', 'null', '[]', '{"type":"follow"}', '{"type":"other","slug":"a","path":"/a"}',
    '{"type":"follow","slug":7,"path":"/a"}', '{"type":"save","path":"/a"}']) {
    const s = fakeStorage({ [PENDING_KEY]: raw })
    assert.equal(peekReturnPath(s), null, raw)
    assert.equal(takeAction(s, () => true), null, raw)
  }
})

test('a storage that throws is treated as no action and never throws', () => {
  const broken = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
    removeItem() { throw new Error('denied') },
  }
  rememberAction(broken, follow)
  assert.equal(peekReturnPath(broken), null)
  assert.equal(takeAction(broken, () => true), null)
})

test('a return address is accepted only as a local path', () => {
  assert.equal(safeReturnTo('/cart'), '/cart')
  assert.equal(safeReturnTo('/shop/a?x=1'), '/shop/a?x=1')
  assert.equal(safeReturnTo(null), null)
  assert.equal(safeReturnTo(''), null)
  assert.equal(safeReturnTo('//evil.example'), null)
  assert.equal(safeReturnTo('https://evil.example'), null)
  assert.equal(safeReturnTo('HTTP://evil.example'), null)
  assert.equal(safeReturnTo('cart'), null)
  // browsers read a backslash after the first slash as a second slash: '/\evil' is '//evil'
  assert.equal(safeReturnTo('/\\evil.example'), null)
  assert.equal(safeReturnTo('/shop/a\\b'), null)
})

test('after signing in, staff go back to the page they asked for, otherwise to the admin', () => {
  assert.equal(afterLoginPath('ADMIN', '/preview/shop/foo'), '/preview/shop/foo')
  assert.equal(afterLoginPath('STAFF', '/vendor'), '/vendor')
  assert.equal(afterLoginPath('MANAGER', null), '/admin')
  assert.equal(afterLoginPath('ADMIN', '//evil.example'), '/admin')
  assert.equal(afterLoginPath('CUSTOMER', '/cart'), '/cart')
  assert.equal(afterLoginPath('CUSTOMER', null), '/account')
  assert.equal(afterLoginPath(undefined, '/\\evil.example'), '/account')
})

test('after registering, the page returns to the shop only when an action is pending for that address', () => {
  const s = fakeStorage()
  // nothing pending: the account page, whatever the address says
  assert.equal(returnAfterRegister(s, null), '/account')
  assert.equal(returnAfterRegister(s, '/cart'), '/account')
  rememberAction(s, follow)
  assert.equal(returnAfterRegister(s, '/shop/seed-gadget-house'), '/shop/seed-gadget-house')
  // pending, but the page was opened for somewhere else, or directly
  assert.equal(returnAfterRegister(s, '/cart'), '/account')
  assert.equal(returnAfterRegister(s, null), '/account')
  assert.equal(returnAfterRegister(s, '//evil.example'), '/account')
  // the action is still there for the button to take
  assert.deepEqual(takeAction(s, () => true), follow)
})

const save = { type: 'save', productId: 'p1', path: '/products/seed-look-part' }

test('the sign-in note shows only when an action is pending for the page the visitor was sent from', () => {
  const s = fakeStorage({ [PENDING_KEY]: JSON.stringify(follow) })
  assert.equal(pendingFor(s, '/shop/seed-gadget-house'), 'follow')
  assert.equal(pendingFor(s, '/cart'), null)
  assert.equal(pendingFor(s, null), null)
  assert.equal(pendingFor(s, '//evil.example'), null)
  assert.equal(pendingFor(fakeStorage(), '/shop/seed-gadget-house'), null)
  assert.equal(pendingFor(fakeStorage({ [PENDING_KEY]: JSON.stringify(save) }), '/products/seed-look-part'), 'save')
})

test('reading the note never takes the action', () => {
  const s = fakeStorage({ [PENDING_KEY]: JSON.stringify(follow) })
  pendingFor(s, '/shop/seed-gadget-house')
  assert.equal(s.getItem(PENDING_KEY), JSON.stringify(follow))
})

test('a storage that refuses or holds garbage gives no note', () => {
  const refusing = { getItem() { throw new Error('denied') }, setItem() {}, removeItem() {} }
  assert.equal(pendingFor(refusing, '/x'), null)
  assert.equal(pendingFor(fakeStorage({ [PENDING_KEY]: '{not json' }), '/x'), null)
})
