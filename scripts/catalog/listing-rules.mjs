// The rules of a ranked list that need no database: when the ranking is asked for, how search
// matches are ordered, how a home row is picked, how a spread list is paged. The queries are in
// src/lib/catalog/listing.ts; the order itself (compareRanked, diversify) is in rank.mjs.

import { compareRanked, diversify, isInStock, FOLLOW_LIFT, PER_SHOP_IN_ROW } from './rank.mjs'

/**
 * @typedef {{ id: string, shopId: string | null, stock: number, trackInventory: boolean, score: number, createdAt: Date | string }} Ranked
 * @typedef {{ id: string, tier: number, closeness: number }} Match
 */

/**
 * Whether a list is ranked: only with the marketplace on, and only when no sort was asked for
 * or the sort is `best`. Every other sort value keeps the order it always had.
 * @param {{ marketplace: boolean, sort?: string | null }} asked
 * @returns {boolean}
 */
export function usesRanking({ marketplace, sort }) {
  if (marketplace !== true) return false
  return sort == null || sort === '' || sort === 'best'
}

function num(v) {
  if (v == null) return 0
  const n = typeof v === 'number' ? v : typeof v.toNumber === 'function' ? v.toNumber() : Number(String(v))
  return Number.isFinite(n) ? n : 0
}

/**
 * A row of the listing queries (snake_case, numbers in any driver's encoding) as a ranked item.
 * @param {{ id: string, shop_id: string | null, stock: unknown, track_inventory: boolean, rank_score: unknown, created_at: Date | string }} r
 * @returns {Ranked}
 */
export function toRanked(r) {
  return {
    id: r.id,
    shopId: r.shop_id ?? null,
    stock: num(r.stock),
    trackInventory: r.track_inventory !== false,
    score: num(r.rank_score),
    createdAt: r.created_at,
  }
}

/**
 * Search results in order: in stock first, then how well the product matched, then the score
 * (with the follower lift for the viewer's followed shops), then the closeness of the spelling,
 * newer, id. `rows` are the matches that passed the other filters; a row with no match is dropped.
 * @param {Ranked[]} rows
 * @param {Match[]} matches
 * @param {string[]} [followedShopIds]
 * @returns {Ranked[]}
 */
export function orderMatches(rows, matches, followedShopIds = []) {
  const byId = new Map(matches.map(m => [m.id, m]))
  const followed = new Set(followedShopIds)
  return rows
    .filter(r => byId.has(r.id))
    .map(r => {
      const m = byId.get(r.id)
      return {
        ...r,
        inStock: isInStock(r),
        tier: m.tier,
        closeness: m.closeness,
        score: r.score + (r.shopId != null && followed.has(r.shopId) ? FOLLOW_LIFT : 0),
      }
    })
    .sort(compareRanked)
}

// A product with no shop is the house shop's: the two count as one shop in a row.
const asShop = (items, houseShopId) => items.map(i => ({ ...i, shopId: i.shopId ?? houseShopId ?? null }))

/**
 * The first `take` of a list in the order it is given, with at most three products of one shop
 * while there are others to show. For lists that keep an order of their own (deals: ending
 * soonest first).
 * @template {{ id: string, shopId?: string | null }} T
 * @param {T[]} items
 * @param {{ take: number, houseShopId: string | null, perShop?: number }} opts
 * @returns {T[]}
 */
export function spreadShops(items, { take, houseShopId, perShop = PER_SHOP_IN_ROW }) {
  const picked = new Set(diversify(asShop(items, houseShopId), { perShop, take }).map(i => i.id))
  return items.filter(i => picked.has(i.id))
}

/**
 * A home row: the candidates in ranked order, at most three of one shop. Returns ids.
 * @param {Ranked[]} rows
 * @param {{ take: number, houseShopId: string | null }} opts
 * @returns {string[]}
 */
export function rankRow(rows, { take, houseShopId }) {
  const ordered = rows.map(r => ({ ...r, inStock: isInStock(r) })).sort(compareRanked)
  return spreadShops(ordered, { take, houseShopId }).map(r => r.id)
}

/**
 * One page of a list whose first page is a spread row: page one holds at most three products
 * of one shop, and the rest follow in the order given, so the pages together hold every item
 * exactly once.
 * @template {{ id: string, shopId?: string | null }} T
 * @param {T[]} items
 * @param {{ page: number, pageSize: number, houseShopId: string | null }} opts
 * @returns {T[]}
 */
export function pageOfRow(items, { page, pageSize, houseShopId }) {
  const size = Math.max(1, Math.floor(pageSize) || 1)
  const at = Math.max(1, Math.floor(page) || 1)
  const first = spreadShops(items, { take: size, houseShopId })
  const inFirst = new Set(first.map(i => i.id))
  const all = [...first, ...items.filter(i => !inFirst.has(i.id))]
  return all.slice((at - 1) * size, at * size)
}
