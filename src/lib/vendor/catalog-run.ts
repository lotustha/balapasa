// "Sync with Daraz now" for one shop. The gate is scripts/daraz/sync-now.mjs; the run is the same
// catalog-sync.mjs --shop <slug> the daily cron runs, started as its own node process (as the
// admin's Daraz jobs are, src/app/api/admin/daraz/run/jobs.ts). Two runs of one shop never overlap:
// catalog-sync takes the shop's advisory lock, and a second run waits for it or gives up.
import 'server-only'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { SYNC_NOW_GAP_MS, syncNowNextAt, syncNowRefusal } from '../../../scripts/daraz/sync-now.mjs'

export type SyncNowResult =
  | { ok: true; nextAt: string }
  | { ok: false; status: 404 | 409 | 429; error: string; nextAt?: string }

export interface SyncNowState { refusal: string | null; nextAt: string | null }

type Row = {
  slug: string; shopStatus: string; vendorStatus: string; isPlatform: boolean; catalogSync: boolean
  shopBanned: boolean; vendorBanned: boolean; connectionStatus: string | null; requestedAt: Date | null
}

async function readShop(shopId: string, vendorId?: string): Promise<Row | null> {
  const s = await prisma.shop.findFirst({
    where: { id: shopId, ...(vendorId ? { vendorId } : {}) },
    select: {
      slug: true, status: true, catalogSync: true, bannedAt: true, catalogSyncRequestedAt: true,
      vendor: { select: { status: true, isPlatform: true, bannedAt: true } },
      connection: { select: { status: true } },
    },
  })
  if (!s) return null
  return {
    slug: s.slug, shopStatus: s.status, vendorStatus: s.vendor.status, isPlatform: s.vendor.isPlatform,
    catalogSync: s.catalogSync, shopBanned: Boolean(s.bannedAt), vendorBanned: Boolean(s.vendor.bannedAt),
    connectionStatus: s.connection?.status ?? null, requestedAt: s.catalogSyncRequestedAt,
  }
}

const refusalOf = (r: Row): string | null => syncNowRefusal({
  connectionStatus: r.connectionStatus, shopStatus: r.shopStatus, vendorStatus: r.vendorStatus,
  shopBanned: r.shopBanned, vendorBanned: r.vendorBanned, catalogSync: r.catalogSync,
  isHouse: r.isPlatform && r.slug === 'trendwave',
})

/** For a page: why the button is off, and until when the hourly limit holds it. */
export function syncNowState(r: Row, now: Date = new Date()): SyncNowState {
  const next = syncNowNextAt(r.requestedAt, now)
  return { refusal: refusalOf(r), nextAt: next ? next.toISOString() : null }
}

export async function shopSyncNowState(shopId: string, vendorId?: string): Promise<SyncNowState | null> {
  const r = await readShop(shopId, vendorId)
  return r ? syncNowState(r) : null
}

/** Starts catalog-sync for one shop in the background. Never renews a Daraz token: the cron does. */
function startRun(slug: string): void {
  const script = path.join(/* turbopackIgnore: true */ process.cwd(), 'scripts', 'daraz', 'catalog-sync.mjs')
  const child = spawn(process.execPath, [script, '--shop', slug, '--manual'], {
    cwd: process.cwd(), stdio: 'ignore', windowsHide: true, detached: true,
    env: { ...process.env, DARAZ_TOKEN_RENEW: '0' },
  })
  child.on('error', e => console.error(`[sync-now] could not start the sync of ${slug}:`, e))
  child.unref()
}

/**
 * Requests a sync of one shop. `vendorId` limits it to that vendor's shops (the seller's route);
 * `force` skips the hourly limit (the first sync after a Daraz connect). The hour is claimed by one
 * UPDATE, so two presses at the same moment start one run.
 */
export async function requestShopSync(
  shopId: string, opts: { vendorId?: string; force?: boolean; now?: Date } = {},
): Promise<SyncNowResult> {
  const now = opts.now ?? new Date()
  const r = await readShop(shopId, opts.vendorId)
  if (!r) return { ok: false, status: 404, error: 'Not found' }
  const refusal = refusalOf(r)
  if (refusal) return { ok: false, status: 409, error: refusal }

  const cutoff = new Date(now.getTime() - SYNC_NOW_GAP_MS)
  const claimed = opts.force
    ? await prisma.$executeRaw`UPDATE shops SET catalog_sync_requested_at = ${now} WHERE id = ${shopId}`
    : await prisma.$executeRaw`
        UPDATE shops SET catalog_sync_requested_at = ${now}
         WHERE id = ${shopId} AND (catalog_sync_requested_at IS NULL OR catalog_sync_requested_at <= ${cutoff})`
  if (claimed === 0) {
    const next = syncNowNextAt(r.requestedAt, now) ?? new Date(now.getTime() + SYNC_NOW_GAP_MS)
    return { ok: false, status: 429, error: 'This shop was synced less than an hour ago.', nextAt: next.toISOString() }
  }
  startRun(r.slug)
  return { ok: true, nextAt: new Date(now.getTime() + SYNC_NOW_GAP_MS).toISOString() }
}
