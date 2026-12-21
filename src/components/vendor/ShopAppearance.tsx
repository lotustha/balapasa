'use client'

import { useCallback, useRef, useState, type CSSProperties } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ChevronRight, Eye, Info } from 'lucide-react'
import ShopMark from '@/components/shop/ShopMark'
import ImageField from '@/components/vendor/ImageField'
import TemplatePicker from '@/components/vendor/TemplatePicker'
import AccentPicker from '@/components/vendor/AccentPicker'
import ThemePicker from '@/components/vendor/ThemePicker'
import PreviewDialog, { WidthToggle, type PreviewWidth } from '@/components/vendor/PreviewDialog'
import { api, Button, card, ErrorNote, Loading, OkNote, useLoad } from '@/components/vendor/ui'
import {
  defaultAccent, lookChanged, lookPatch, previewHref, shopAccentHex, type LookForm, type ShopTemplate, type ShopTheme,
} from '@/lib/catalog/shop-look'

// The vendor panel's Shop appearance screen: logo, cover photo, store page template and colour,
// with a preview of the seller's own store page. Owners and managers only (the routes check;
// anyone else sees "not found" here). Nothing reaches shoppers until "Save changes".

interface Appearance {
  name: string; slug: string; logo: string | null; banner: string | null
  pageTemplate: ShopTemplate; accent: string | null; accentHex: string; canEdit: boolean; shellLive: boolean
  themePreset: ShopTheme | null
}

const SAVED_SENTENCE = 'Saved. Your store page shows this now. Product pages and the home page follow within about five minutes.'

/** The mark at each of its five sizes, with where shoppers see each. */
const MARK_PLACES = [
  { size: 80, place: 'Store page' },
  { size: 56, place: 'Sold by box, shop tiles' },
  { size: 44, place: 'Followed shops' },
  { size: 32, place: 'Cart and packages' },
  { size: 18, place: 'Product cards: two letters' },
] as const

// The marks are drawn by the storefront's own component, which takes its corners and line from
// the Marketplace stylesheet. The panel is not a storefront page, so the few values it reads are
// given here, in the panel's own white and slate.
const MARK_FRAME = {
  '--mk-r-sm': '6px', '--mk-r-md': '10px', '--mk-r-lg': '14px',
  '--th-surface': 'white', '--mk-line': 'rgb(226 232 240)',
} as CSSProperties

const formOf = (a: Appearance): LookForm => ({ pageTemplate: a.pageTemplate, accent: a.accent, logo: a.logo, banner: a.banner, themePreset: a.themePreset ?? null })

const NOT_YOURS = 'This shop does not exist, or you do not have access to it.'

export default function ShopAppearance({ shopId }: { shopId: string }) {
  const { data, error, reload, setData } = useLoad<Appearance>(`/api/vendor/shops/${shopId}/appearance`)
  // The sentence after a save. Kept here because the form starts again from the saved values.
  const [note, setNote] = useState<string | null>(null)
  // The route answers owners and managers only (a packer gets "Not found"); canEdit is kept as a second guard.
  const mine = data?.canEdit ? data : null

  return (
    <div className="p-4 md:p-8 max-w-6xl space-y-6">
      <div>
        <AppearanceCrumbs shopId={shopId} name={mine?.name ?? null} />
        <h1 className="mt-1 font-heading font-extrabold text-2xl text-slate-900">Shop appearance</h1>
        <p className="mt-1 text-sm text-slate-600 max-w-prose">How your store page looks to shoppers. Owners and managers can change this.</p>
      </div>
      {error && <ErrorNote onRetry={error === 'Not found' ? undefined : reload}>{error === 'Not found' ? NOT_YOURS : error}</ErrorNote>}
      {!data && !error && <Loading rows={4} />}
      {data && !mine && <ErrorNote>{NOT_YOURS}</ErrorNote>}
      {mine && (
        // Keyed by what is saved: a save, or a discard that finds newer values, starts the form again.
        <Form key={JSON.stringify(formOf(mine))} shopId={shopId} saved={mine} reload={reload}
          note={note} onEdit={() => setNote(null)} onSaved={next => { setData(next); setNote(SAVED_SENTENCE) }} />
      )}
    </div>
  )
}

function Form({ shopId, saved, onSaved, reload, note, onEdit }: {
  shopId: string; saved: Appearance; onSaved: (a: Appearance) => void; reload: () => void
  note: string | null; onEdit: () => void
}) {
  const [form, setForm] = useState<LookForm>(() => formOf(saved))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)
  const [width, setWidth] = useState<PreviewWidth>('phone')
  const opener = useRef<HTMLElement | null>(null)

  const set = (patch: Partial<LookForm>) => { setForm(f => ({ ...f, ...patch })); setFailed(null); onEdit() }
  const changed = lookChanged(formOf(saved), form)
  const accentName = form.accent ?? defaultAccent(saved.slug)
  const accentHex = shopAccentHex(form.accent, saved.slug)
  const markShop = { name: saved.name, slug: saved.slug, logo: form.logo, accent: form.accent }
  const src = previewHref(shopId, form)

  const openDialog = (w: PreviewWidth) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setWidth(w); setDialog(true)
  }
  const closeDialog = useCallback(() => {
    setDialog(open => {
      if (open) requestAnimationFrame(() => opener.current?.focus())
      return false
    })
    // Back at the form, the pinned preview is the phone one.
    setWidth('phone')
  }, [])

  async function save() {
    setBusy(true); setFailed(null)
    try {
      onSaved(await api<Appearance>(`/api/vendor/shops/${shopId}/appearance`, { method: 'PATCH', body: lookPatch(formOf(saved), form) }))
    } catch (e) {
      setFailed((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <>
      {!saved.shellLive && (
        <p className="flex gap-2.5 px-4 py-3 rounded-xl bg-blue-50 text-sm font-medium text-blue-800">
          <Info size={18} className="shrink-0 mt-px" aria-hidden="true" />
          <span>Shoppers will see your template and colour when the store moves to its new layout. Your logo and theme show already.</span>
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="space-y-6 min-w-0">
          <section className={`${card} p-5`} aria-labelledby="logo-h">
            <h2 id="logo-h" className="font-heading font-bold text-slate-900">Logo</h2>
            <div className="mt-4">
              <ImageField shopId={shopId} kind="logo" label="logo" value={form.logo} onChange={logo => set({ logo })}
                rules="JPG, PNG or WebP. Up to 2 MB. Square, at least 256 by 256 pixels."
                hint={<>
                  <p>Shown on your store page, on shop tiles, in the Sold by box, in the cart and on order packages. Product cards are too small for a logo: there shoppers see your two letters on your accent colour.</p>
                  {!form.logo && <p className="flex gap-1.5 text-slate-700"><Info size={16} className="shrink-0 mt-0.5" aria-hidden="true" />No logo yet. Shoppers see your letter mark in your accent colour.</p>}
                </>}>
                <div data-shell="marketplace" style={MARK_FRAME} role="group" aria-label="How your mark looks at each size"
                  className="flex flex-wrap items-start gap-x-4 gap-y-4 pb-4 border-b border-slate-100">
                  {MARK_PLACES.map(({ size, place }) => (
                    <figure key={size} className="flex flex-col items-start gap-1.5">
                      <ShopMark shop={markShop} size={size} decorative={size !== 80} />
                      <figcaption className="max-w-[6.5rem] text-xs leading-snug text-slate-600">
                        <span className="font-bold text-slate-800">{size}px</span> {place}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </ImageField>
            </div>
          </section>

          <section className={`${card} p-5`} aria-labelledby="cover-h">
            <h2 id="cover-h" className="font-heading font-bold text-slate-900">Cover photo</h2>
            <div className="mt-4">
              <ImageField shopId={shopId} kind="banner" label="cover photo" value={form.banner} onChange={banner => set({ banner })}
                rules="JPG, PNG or WebP. Up to 4 MB. Wide, at least 1200 by 300 pixels."
                hint={<p>Used by the Modern, Classic and Editorial templates.</p>}>
                <div className="aspect-[4/1] overflow-hidden rounded-xl border border-slate-200">
                  {form.banner?.startsWith('/') ? (
                    <Image src={form.banner} alt="Your cover photo" width={1600} height={400} className="block h-full w-full object-cover" />
                  ) : (
                    <div className="grid h-full place-items-center px-4 text-center text-sm font-semibold text-white" style={{ background: accentHex }}>
                      No cover photo. Your store page shows a band in your colour instead.
                    </div>
                  )}
                </div>
              </ImageField>
            </div>
          </section>

          <section className={`${card} p-5`} aria-labelledby="tpl-h">
            <h2 id="tpl-h" className="font-heading font-bold text-slate-900">Store page template</h2>
            <div className="mt-4">
              <TemplatePicker value={form.pageTemplate} onChange={pageTemplate => set({ pageTemplate })} accentHex={accentHex} />
            </div>
            <p className="mt-3 text-sm text-slate-600 lg:hidden">Press Preview below to see each template with your own products.</p>
          </section>

          <section className={`${card} p-5`} aria-labelledby="acc-h">
            <h2 id="acc-h" className="font-heading font-bold text-slate-900">Accent colour</h2>
            <p className="mt-1 text-sm text-slate-600">Used for your awning, letter mark and cover tint. Every choice keeps white text readable.</p>
            <div className="mt-4">
              <AccentPicker value={accentName} onChange={accent => set({ accent })} />
            </div>
          </section>

          <section className={`${card} p-5`} aria-labelledby="theme-h">
            <h2 id="theme-h" className="font-heading font-bold text-slate-900">Store page theme</h2>
            <p className="mt-1 text-sm text-slate-600">Sets your store page&apos;s background, fonts and corners. The site&apos;s header and footer stay the same.</p>
            <div className="mt-4">
              <ThemePicker value={form.themePreset ?? null} onChange={themePreset => set({ themePreset })} />
            </div>
          </section>
        </div>

        {/* From 1024px only: the preview pinned beside the form, at phone width. Under 1024px a
            scrolling box inside the scrolling page would trap the thumb; "Preview" opens the dialog. */}
        <aside className={`${card} p-5 hidden lg:block lg:sticky lg:top-6`} aria-labelledby="prev-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="prev-h" className="font-heading font-bold text-slate-900">Preview with your products</h2>
            <WidthToggle width="phone" onWidth={w => { if (w === 'desktop') openDialog('desktop') }} />
          </div>
          <p className="mt-1 mb-3 text-sm text-slate-600">Nothing changes for shoppers until you save.</p>
          {!dialog && (
            <iframe key={src} src={src} title="Preview of your store page at phone width"
              className="block mx-auto w-[360px] max-w-full h-[min(640px,calc(100dvh-14rem))] rounded-2xl border-[6px] border-slate-800 bg-white" />
          )}
        </aside>
      </div>

      {/* The save bar: always in view; on a phone it sits above the panel's bottom tabs. */}
      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 z-30 -mx-4 md:-mx-8 px-4 md:px-8 py-3 bg-white border-t border-slate-200">
        <div className="space-y-2">
          {failed && <ErrorNote>{failed}</ErrorNote>}
          {!failed && note && !changed && <OkNote>{note}</OkNote>}
          {!(note && !changed && !failed) && <p className="text-sm text-slate-600" role="status">{changed ? 'You have unsaved changes.' : 'No unsaved changes.'}</p>}
          <div className="flex gap-2">
            <Button variant="quiet" className="px-3! whitespace-nowrap" disabled={busy || !changed} onClick={() => { setFailed(null); reload(); setForm(formOf(saved)) }}>Discard</Button>
            <Button variant="quiet" icon={Eye} className="px-3! whitespace-nowrap lg:hidden" onClick={() => openDialog('phone')}>Preview</Button>
            <Button busy={busy} disabled={!changed} className="ml-auto px-3! whitespace-nowrap" onClick={save}>Save changes</Button>
          </div>
        </div>
      </div>

      <PreviewDialog open={dialog} onClose={closeDialog} src={src} template={form.pageTemplate}
        onTemplate={pageTemplate => set({ pageTemplate })} width={width} onWidth={setWidth} />
    </>
  )
}

function AppearanceCrumbs({ shopId, name }: { shopId: string; name: string | null }) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-sm font-bold text-slate-600">
      <Link href="/vendor" className="inline-flex items-center justify-center min-h-11 min-w-11 hover:text-slate-900 cursor-pointer">Shops</Link>
      <ChevronRight size={14} aria-hidden="true" />
      <Link href={`/vendor/shops/${shopId}`} className="inline-flex items-center justify-center min-h-11 min-w-11 hover:text-slate-900 cursor-pointer break-all">{name ?? 'Shop'}</Link>
      <ChevronRight size={14} aria-hidden="true" />
      <span aria-current="page" className="text-slate-900">Shop appearance</span>
    </nav>
  )
}
