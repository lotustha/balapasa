import type { ReactNode } from 'react'
import { getActiveTheme } from '@/lib/theme/server'
import { Crumbs } from '@/components/market/ui'

interface PageShellProps {
  eyebrow?: string         // small tag above title (e.g. "Legal", "Help")
  title:    string
  intro?:   string         // optional short paragraph under title
  children: ReactNode
}

/**
 * Shared chrome for legal / about / contact / FAQ pages.
 * Mirrors the glass + blob aesthetic used across the storefront, so all
 * content pages feel like part of the same site without duplicating layout.
 */
export default async function PageShell({ eyebrow, title, intro, children }: PageShellProps) {
  // The Marketplace layout: a breadcrumb, the title and the text, no more than 68 characters wide,
  // in the layout's colours. The eyebrow tag is Classic's decoration and is not drawn there.
  if ((await getActiveTheme()).theme.shell === 'marketplace') {
    return (
      <div className="mk-wrap mk-txt">
        <Crumbs items={[{ label: 'Home', href: '/' }, { label: title }]} />
        <header className="mk-txt-head">
          <h1 className="mk-txt-h">{title}</h1>
          {intro && <p className="mk-txt-intro">{intro}</p>}
        </header>
        <div className="mk-txt-body">{children}</div>
      </div>
    )
  }
  return (
    <section
      className="relative min-h-screen pt-16 pb-24 overflow-hidden"
      style={{ background:'linear-gradient(135deg,var(--th-wash-6) 0%,var(--th-wash-7) 40%,var(--th-wash-5) 70%,var(--th-wash-4) 100%)' }}
    >
      {/* Decorative blobs */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden>
        <div
          className="blob animate-blob-morph animate-blob-float-a absolute -top-32 -left-24 w-[28rem] h-[28rem]"
          style={{ background:'#8B5CF6', opacity: 0.16 }}
        />
        <div
          className="blob animate-blob-morph animate-blob-float-b absolute -bottom-32 -right-24 w-[26rem] h-[26rem]"
          style={{ background:'#06B6D4', opacity: 0.14, animationDelay: '2s' }}
        />
      </div>

      <div className="relative max-w-4xl mx-auto px-4 sm:px-6">
        {/* Header */}
        <header className="mb-10 animate-fade-in-up">
          {eyebrow && (
            <div className="inline-flex items-center px-3 py-1 glass rounded-full mb-4">
              <span className="text-[10px] font-bold tracking-widest uppercase text-slate-500">{eyebrow}</span>
            </div>
          )}
          <h1 className="font-heading font-extrabold text-4xl sm:text-5xl text-slate-900 leading-tight">
            {title}
          </h1>
          {intro && (
            <p className="mt-4 text-slate-500 text-lg max-w-2xl leading-relaxed">{intro}</p>
          )}
        </header>

        {/* Content card */}
        <div className="glass-card rounded-3xl p-6 sm:p-10 animate-fade-in-up" style={{ animationDelay: '0.1s' }}>
          {children}
        </div>
      </div>
    </section>
  )
}
