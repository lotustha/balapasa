'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import ProductForm, { type ProductData } from '@/components/admin/ProductForm'
import SupplierReorderCard from '@/components/admin/SupplierReorderCard'
import ProductOffersCard from '@/components/admin/ProductOffersCard'
import { Loader2, ShieldBan, ShieldOff } from 'lucide-react'
import { LiftDialog } from '@/components/admin/BlacklistBoard'
import { PRODUCT_REASONS, type ProductReason } from '@/lib/catalog/blacklist'
import type { SavedOption, SavedVariant } from '@/lib/admin/variant-edit'

/** The product's active block, as the server page read it. `note` is filled for ADMIN only. */
export interface EditBlock { blockId: string | null; reason: string | null; since: string; note: string | null }

/** The block strip: the chip and reason for every role; the private note and Lift for ADMIN only. */
function BlockStrip({ block, role }: { block: EditBlock; role: string }) {
  const router = useRouter()
  const isAdmin = role === 'ADMIN'
  const [lifting, setLifting] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const reason = block.reason ? PRODUCT_REASONS[block.reason as ProductReason]?.label ?? block.reason : null
  return (
    <div className="max-w-5xl px-4 pt-4 md:px-8 md:pt-6">
      <div role="status" className="flex flex-wrap items-start gap-3 p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-950">
        <ShieldBan size={20} className="shrink-0 text-red-700" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-red-700 text-white">Blacklisted</span>
            <span className="font-bold">{reason ?? 'Matched through its Daraz item'}</span>
          </p>
          <p>Customers cannot see or order it, and the Daraz copy will not bring it back. Since {new Date(block.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.</p>
          {isAdmin && (
            block.note && <p className="break-words"><span className="font-bold">Note: </span>{block.note}</p>
          )}
          {done && <p className="font-bold text-green-800">{done}</p>}
        </div>
        {isAdmin && (
          block.blockId && !done && (
            <button type="button" onClick={() => setLifting(true)}
              className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-white border border-red-200 text-sm font-bold text-red-800 hover:bg-red-100 transition-colors cursor-pointer">
              <ShieldOff size={16} aria-hidden="true" />Lift
            </button>
          )
        )}
      </div>
      {isAdmin && (
        lifting && block.blockId && (
          <LiftDialog title="Lift the block on this product" text="It shows on the storefront again once it is active and copied from Daraz."
            url="/api/admin/blacklist/products/lift" blockIds={[block.blockId]}
            onClose={() => setLifting(false)} onDone={m => { setLifting(false); setDone(m); router.refresh() }} />
        )
      )}
    </div>
  )
}

export default function EditProduct({ id, role, block }: { id: string; role: string; block: EditBlock | null }) {
  const [data,    setData]    = useState<Partial<ProductData> | null>(null)
  const [saved,   setSaved]   = useState<{ options: SavedOption[]; variants: SavedVariant[] }>({ options: [], variants: [] })
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState('')

  useEffect(() => {
    fetch(`/api/products/${id}`)
      .then(r => r.json())
      .then(p => {
        if (p.error) { setError(p.error); return }
        // Set before the form mounts (loading ends after this), so the editor starts from them.
        setSaved({
          options:  Array.isArray(p.options)  ? p.options  : [],
          variants: Array.isArray(p.variants) ? p.variants : [],
        })
        setData({
          name:              p.name,
          slug:              p.slug,
          sku:               p.sku   ?? '',
          description:       p.description,
          images:            p.images ?? [],
          price:             String(p.price),
          salePrice:         p.salePrice  ? String(p.salePrice)  : '',
          salePriceStartsAt:  p.salePriceStartsAt  ? new Date(p.salePriceStartsAt).toISOString()  : '',
          salePriceExpiresAt: p.salePriceExpiresAt ? new Date(p.salePriceExpiresAt).toISOString() : '',
          maxPerCustomerOnSale: p.maxPerCustomerOnSale != null ? String(p.maxPerCustomerOnSale) : '',
          isDealOfTheDay:    p.isDealOfTheDay ?? false,
          costPrice:         p.costPrice  ? String(p.costPrice)  : '',
          isTaxable:         p.isTaxable  ?? true,
          trackInventory:    p.trackInventory ?? true,
          stock:             String(p.stock   ?? 0),
          lowStockThreshold: String(p.lowStockThreshold ?? 10),
          barcode:           p.barcode ?? '',
          weight:            p.weight  ? String(p.weight)  : '',
          length:            p.length  ? String(p.length)  : '',
          width:             p.width   ? String(p.width)   : '',
          height:            p.height  ? String(p.height)  : '',
          categoryId:        p.categoryId  ?? '',
          supplierId:        p.supplierId  ?? '',
          brand:             p.brand       ?? '',
          tags:              p.tags        ?? [],
          isActive:          p.isActive    ?? true,
          isFeatured:        p.isFeatured  ?? false,
          isNew:             p.isNew       ?? false,
          freeDelivery:      p.freeDelivery ?? false,
          // A video still being converted is not in videoUrl yet: the form holds its address-to-be.
          videoUrl:          p.videoUrl || p.videoPending || '',
          boughtTogetherIds: p.boughtTogetherIds ?? [],
          kind:              p.kind              ?? 'PHYSICAL',
          planId:            p.planId            ?? '',
          bundleComponents:  p.bundleComponents  ?? [],
          faqs:              Array.isArray(p.aiFaqJson) ? p.aiFaqJson : [],
        })
      })
      .catch(() => setError('Failed to load product'))
      .finally(() => setLoading(false))
  }, [id])

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 size={24} className="animate-spin text-primary" />
    </div>
  )

  if (error) return (
    <div className="p-8 text-center text-red-500 font-semibold">{error}</div>
  )

  return (
    <>
      {block && <BlockStrip block={block} role={role} />}
      <ProductForm mode="edit" productId={id} role={role} initial={data ?? undefined}
        initialVariantOptions={saved.options} initialVariants={saved.variants} />
      {/* Reorder card lives under the form's main column — same max-width,
          padding, grid and card chrome so it reads as another form section. */}
      <div className="max-w-5xl px-8 pb-8 -mt-1">
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <SupplierReorderCard productId={id} />
            {/* Other stores' offers of this product, with the admin's switch. Nothing when there is none. */}
            <ProductOffersCard productId={id} role={role} />
          </div>
        </div>
      </div>
    </>
  )
}
