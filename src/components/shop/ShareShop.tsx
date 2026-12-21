'use client'

import { useState } from 'react'
import { Check, Share2 } from 'lucide-react'

// Share a shop's store page: the phone's own share sheet where there is one, else the link is
// copied. Always the public address of the page, never a preview's.

export default function ShareShop({ slug, shopName, className = '' }: { slug: string; shopName: string; className?: string }) {
  const [copied, setCopied] = useState(false)

  async function share() {
    const url = `${window.location.origin}/shop/${encodeURIComponent(slug)}`
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: shopName, url }); return } catch (e) {
        // The customer closed the sheet: nothing to do.
        if (e instanceof DOMException && e.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // No clipboard (an old browser, a blocked permission): the address bar still has the link.
    }
  }

  return (
    <span className={`mk-sf-share ${className}`}>
      <button type="button" className="mk-ibtn mk-ibtn-line" onClick={share} aria-label={`Share ${shopName}`}>
        {copied ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
      </button>
      <span role="status" aria-live="polite" className="mk-sr">{copied ? 'Link copied' : ''}</span>
    </span>
  )
}
