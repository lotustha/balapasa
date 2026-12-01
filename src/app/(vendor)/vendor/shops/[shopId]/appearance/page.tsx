'use client'

import { use } from 'react'
import ShopAppearance from '@/components/vendor/ShopAppearance'

// A shop's logo, cover photo, store page template and colour. Owners and managers only.
export default function ShopAppearancePage({ params }: { params: Promise<{ shopId: string }> }) {
  const { shopId } = use(params)
  return <ShopAppearance shopId={shopId} />
}
