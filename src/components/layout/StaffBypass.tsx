'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { hasRole } from '@/lib/admin-access'

// Who is visiting is asked here, in the browser, and never while the page is rendered: a closed
// store's pages stay the same cached HTML for everyone, and a page rebuilt after a scheduled
// closing stays static. Checkout and POST /api/orders still check staff on the server.
const StaffContext = createContext(false)

/**
 * Inside the maintenance screen: asks GET /api/auth/me once. For staff it shows the storefront
 * (`children`, already in the page); for everyone else, while loading and on any error, the
 * screen (`gate`) stays.
 */
export default function StaffBypass({ gate, children }: { gate: React.ReactNode; children: React.ReactNode }) {
  const [staff, setStaff] = useState(false)
  useEffect(() => {
    let live = true
    fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then((me: { role?: string | null } | null) => { if (live && hasRole(me?.role, 'STAFF')) setStaff(true) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  if (!staff) return <>{gate}</>
  return <StaffContext.Provider value={true}>{children}</StaffContext.Provider>
}

/** The reminder staff see at the top of the storefront while it is closed; nothing for anyone else. */
export function StaffStrip() {
  if (!useContext(StaffContext)) return null
  return (
    <p role="status" className="bg-amber-500 text-white text-xs font-bold text-center px-4 py-2 mk:bg-mk-warn mk:text-mk-warn-fg mk:text-[13px] mk:py-3 mk:border-b mk:border-mk-warn-line">
      Maintenance mode is on: customers see a closed store. You see the site because you are signed in as staff.
    </p>
  )
}
