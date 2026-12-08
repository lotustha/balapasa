'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Wrench, Clock } from 'lucide-react'
import StaffBypass from '@/components/layout/StaffBypass'

// Staff sign in here to get past the gate, so it must stay reachable while the store is closed.
const OPEN_PATHS = ['/login']

/**
 * The closed store's screen, drawn for every visitor in place of the storefront (`children`).
 * `backByLabel` is already written out in Nepal time by the server (effectiveSiteMode), so the
 * server and the browser print the same words. Staff get past it through StaffBypass.
 */
export default function MaintenanceGate({
  title, message, backByLabel, siteName, logoUrl, children,
}: {
  title: string; message: string; backByLabel: string | null; siteName: string; logoUrl: string; children: React.ReactNode
}) {
  const pathname = usePathname()
  if (OPEN_PATHS.some(p => pathname === p || pathname.startsWith(`${p}/`))) return <>{children}</>

  const until = backByLabel
  const gate = (
    <main data-maintenance="closed"
      className="min-h-screen flex items-center justify-center px-4 py-12 mk:bg-none! mk:bg-mk-bg! mk:font-body"
      style={{ background:'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 45%, var(--th-wash-4) 100%)' }}>
      <div className="w-full max-w-md text-center bg-surface/80 backdrop-blur-sm rounded-3xl ring-1 ring-white shadow-xl px-6 py-10 sm:px-10 mk:bg-mk-surface mk:text-mk-ink mk:backdrop-blur-none mk:rounded-mk-lg mk:ring-0 mk:border mk:border-mk-line mk:shadow-none">
        <Image src={logoUrl} alt={siteName} width={64} height={64} className="mx-auto rounded-2xl mk:rounded-mk-md" unoptimized />
        <p className="mt-3 font-heading font-bold text-slate-900 mk:text-mk-ink">{siteName}</p>

        <div className="mx-auto mt-7 w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center mk:rounded-mk-md mk:bg-mk-warn mk:text-mk-warn-fg mk:border mk:border-mk-warn-line">
          <Wrench size={22} aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-heading font-extrabold text-2xl text-slate-900 mk:text-mk-ink">{title}</h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed whitespace-pre-line mk:text-mk-muted mk:text-[15px]">{message}</p>

        {until && (
          <p className="mt-5 inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold mk:bg-mk-sunk mk:text-mk-ink mk:text-[13px] mk:rounded-mk-pill">
            <Clock size={13} aria-hidden="true" /> Back by {until}
          </p>
        )}

        <p className="mt-8 text-[11px] text-slate-400 mk:text-[13px] mk:text-mk-muted">
          Store staff? <Link href="/login?redirect=/admin" className="font-semibold text-slate-500 underline underline-offset-2 hover:text-primary mk:text-mk-ink mk:hover:text-mk-ink">Sign in</Link>
        </p>
      </div>
    </main>
  )
  return <StaffBypass gate={gate}>{children}</StaffBypass>
}
