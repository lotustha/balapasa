'use client'

import { useEffect } from 'react'
import { useCart } from '@/context/CartContext'
import { useToast } from '@/components/market/Toast'

// The Marketplace layout has no cart drawer. Anything that still asks for it (an add that is not
// silent, such as Classic parts that can render inside this layout) gets the note instead:
// "Added to cart" with "View cart". The drawer's open flag is put straight back, so nothing else
// waits on it. Drawn in the drawer's place by CartDrawer when the shell is Marketplace.
export default function CartNote() {
  const { isOpen, closeCart } = useCart()
  const toast = useToast()
  useEffect(() => {
    if (!isOpen) return
    closeCart()
    toast.show('Added to cart', { label: 'View cart', href: '/cart' })
  }, [isOpen, closeCart, toast])
  return null
}
