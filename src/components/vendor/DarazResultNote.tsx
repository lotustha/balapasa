'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { connectMessage } from '../../../scripts/daraz/connect-rules.mjs'

const GOOD = new Set(['connected', 'reconnected'])

/** The sentence for ?daraz=<code> after Daraz's login sends the person back. Unknown codes show nothing. */
function Note() {
  const code = useSearchParams().get('daraz')
  const text = connectMessage(code)
  if (!text || !code) return null
  return (
    <p role="status" className={`px-4 py-3 rounded-xl text-sm font-medium ${GOOD.has(code) ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
      {text}
    </p>
  )
}

export default function DarazResultNote() {
  return <Suspense fallback={null}><Note /></Suspense>
}
