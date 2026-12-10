import type { Metadata } from 'next'
import Link from 'next/link'
import ApplyForm from '@/components/vendor/ApplyForm'
import { getCurrentUser } from '@/lib/auth'
import { getSiteSettings } from '@/lib/site-settings'
import { accessForProfile } from '@/lib/vendor/context'
import { getActiveTheme } from '@/lib/theme/server'
import { Btn, Crumbs } from '@/components/market/ui'
import { Clock } from 'lucide-react'

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSiteSettings()
  return { title: 'Sell with us', description: `Sell on ${s.siteName} from your Daraz shop, without managing a second catalog.` }
}

// How joining works, in order. It is a real sequence, so it is numbered; a step that is not open
// yet says so plainly.
const STEPS: { title: string; body: string; soon?: string }[] = [
  { title: 'Register your shop', body: 'Sign in or create an account, then tell us about your business. It takes two minutes.' },
  { title: 'We approve it', body: 'We review every application ourselves and email you our answer. Your seller panel opens once you are approved.' },
  { title: 'Add your shops', body: 'One account holds all your shops. Create a shop with its pickup address and phone, or connect one to your Daraz seller account. Add more shops the same way, and give each person on your team their own login, as a manager or a packer.', soon: 'Connecting Daraz opens shortly. We email you when it is ready.' },
  { title: 'Print labels for every shop at once', body: 'Your Daraz orders from all your shops appear in your panel every 15 minutes. Tick the ones to send and print their labels on one page.', soon: 'Opens with Daraz connect.' },
  { title: 'Sell here too', body: 'Your Daraz catalog appears on our store and stays in sync. You keep managing products in Daraz, and pay a much smaller cut on what sells here.', soon: 'Coming next.' },
]

export default async function SellPage() {
  const [settings, user, active] = await Promise.all([getSiteSettings(), getCurrentUser(), getActiveTheme()])
  const access = user ? await accessForProfile(user.sub).catch(() => null) : null

  if (active.theme.shell === 'marketplace') {
    // The Marketplace layout: the same copy and steps, and the form in a card beside them from
    // 1024px. The form's submit is the page's one filled button; on a phone it is an ordinary
    // button at the end of the form, not an action bar.
    return (
      <div className="mk-wrap mk-txt mk-sellp">
        <Crumbs items={[{ label: 'Home', href: '/' }, { label: 'Sell with us' }]} />
        <div className="mk-sellp-grid">
          <div className="min-w-0">
            <h1 className="mk-txt-h mk-sellp-h">Sell on {settings.siteName} straight from your Daraz shop</h1>
            <p className="mk-txt-intro">
              No second catalog to build and no new stock list to keep. Daraz stays where you manage your products. We add a second place to sell them.
            </p>
            {!access && (
              <Btn href="#apply" variant="secondary" className="mk-sellp-jump">Register your shop</Btn>
            )}
            <ol className="mk-sellp-steps">
              {STEPS.map((step, i) => (
                <li key={step.title}>
                  <span aria-hidden="true" className="mk-sellp-n">{i + 1}</span>
                  <div className="min-w-0">
                    <h2 className="mk-txt-h2">{step.title}</h2>
                    <p>{step.body}</p>
                    {step.soon && <p className="mk-sellp-soon"><Clock size={16} aria-hidden="true" />{step.soon}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <section id="apply" className="mk-sellp-card" aria-labelledby="mk-sellp-apply">
            {access ? (
              <>
                <h2 id="mk-sellp-apply" className="mk-sellp-card-h">You already have a seller account</h2>
                <p className="mk-sellp-card-p">{access.vendorName} is on file.</p>
                <Btn href="/vendor" variant="primary" block>Open your seller panel</Btn>
              </>
            ) : (
              <>
                <h2 id="mk-sellp-apply" className="mk-sellp-card-h">Register your shop</h2>
                <p className="mk-sellp-card-p">Takes two minutes. We reply by email.</p>
                <ApplyForm user={user ? { name: user.name ?? null, email: user.email } : null} />
              </>
            )}
          </section>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-slate-50">
      <div className="mx-auto max-w-6xl px-4 py-10 md:py-16 grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <div>
          <h1 className="font-heading font-extrabold text-4xl md:text-5xl leading-[1.08] text-slate-900 text-balance">
            Sell on {settings.siteName} straight from your Daraz shop
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-slate-700 max-w-[52ch]">
            No second catalog to build and no new stock list to keep. Daraz stays where you manage your products. We add a second place to sell them.
          </p>
          {!access && (
            <a href="#apply" className="mt-6 inline-flex lg:hidden items-center justify-center min-h-11 px-5 rounded-xl bg-primary text-white text-sm font-bold cursor-pointer hover:bg-primary-dark transition-colors duration-200">
              Register your shop
            </a>
          )}

          <ol className="mt-10 space-y-6">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-4">
                <span aria-hidden="true" className="shrink-0 w-9 h-9 rounded-full bg-slate-900 text-white font-heading font-extrabold flex items-center justify-center tabular-nums">{i + 1}</span>
                <div className="min-w-0">
                  <h2 className="font-heading font-bold text-lg text-slate-900">{step.title}</h2>
                  <p className="mt-1 text-slate-700 leading-relaxed max-w-[56ch]">{step.body}</p>
                  {step.soon && <p className="mt-1.5 text-sm font-semibold text-amber-800">{step.soon}</p>}
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div id="apply" className="lg:pt-2 scroll-mt-24">
          <div className="bg-white rounded-3xl border border-slate-100 p-5 sm:p-7 lg:sticky lg:top-24">
            {access ? (
              <>
                <h2 className="font-heading font-extrabold text-xl text-slate-900">You already have a seller account</h2>
                <p className="mt-2 text-slate-700">{access.vendorName} is on file.</p>
                <Link href="/vendor" className="mt-5 inline-flex items-center justify-center min-h-11 px-5 rounded-xl bg-primary text-white text-sm font-bold cursor-pointer hover:bg-primary-dark transition-colors duration-200">
                  Open your seller panel
                </Link>
              </>
            ) : (
              <>
                <h2 className="font-heading font-extrabold text-xl text-slate-900">Register your shop</h2>
                <p className="mt-1 mb-5 text-sm text-slate-600">Takes two minutes. We reply by email.</p>
                <ApplyForm user={user ? { name: user.name ?? null, email: user.email } : null} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
