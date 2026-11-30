'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Banknote, ChevronDown, Mail, MapPin, Phone, Wallet } from 'lucide-react'
import { FacebookIcon, InstagramIcon, XIcon, YoutubeIcon } from '@/components/layout/SocialIcons'
import { footerGroups, hidesFooterOnPhone, type FooterGroup } from '@/lib/market/chrome'
import { splitBrandName } from '@/lib/site-settings-shared'

// The Marketplace footer, drawn by FooterFrame when the shell is Marketplace. Present on a phone
// (Classic's is not): under 1024px the brand block and three <details> groups with 48px
// summaries; from 1024px four columns (market.css, .mk-ft). Everything comes from settings: the
// wordmark, the address, phone and email, the social links that are set, and "We accept" from the
// enabled payment methods. No sentence about what the store sells. Under 1024px it is left off
// the cart and the checkout, where the action bar is (CSS, so a desktop keeps it).

export interface MarketFooterProps {
  siteName: string
  brandSplit?: { primary: string; accent: string }
  storeEmail: string
  storePhone: string
  storeAddress: string
  paymentMethods: string[]
  categories: { slug: string; name: string }[]
  marketplace: boolean
  socials: { facebook: string; instagram: string; x: string; youtube: string }
  /** The year, read by the server that rendered the page. */
  year: number
}

function Links({ group }: { group: FooterGroup }) {
  return (
    <ul className="mk-ft-links" role="list">
      {group.links.map(l => (
        <li key={l.href}><Link href={l.href} prefetch={false}>{l.label}</Link></li>
      ))}
    </ul>
  )
}

export default function MarketFooter({
  siteName, brandSplit, storeEmail, storePhone, storeAddress, paymentMethods, categories, marketplace, socials, year,
}: MarketFooterProps) {
  const pathname = usePathname()
  const groups = footerGroups({ siteName, categories, marketplace })
  const { primary, accent } = brandSplit ?? splitBrandName(siteName)

  const contact = [
    { icon: MapPin, text: storeAddress, href: '' },
    { icon: Phone, text: storePhone, href: storePhone ? `tel:${storePhone}` : '' },
    { icon: Mail, text: storeEmail, href: storeEmail ? `mailto:${storeEmail}` : '' },
  ].filter(r => r.text.trim())
  const social = [
    { href: socials.facebook, icon: FacebookIcon, label: 'Facebook' },
    { href: socials.instagram, icon: InstagramIcon, label: 'Instagram' },
    { href: socials.x, icon: XIcon, label: 'X' },
    { href: socials.youtube, icon: YoutubeIcon, label: 'YouTube' },
  ].filter(s => s.href)
  const pay = [
    paymentMethods.includes('COD') && { key: 'COD', label: 'Cash on delivery', icon: Banknote },
    paymentMethods.includes('ESEWA') && { key: 'ESEWA', label: 'eSewa', icon: Wallet },
    paymentMethods.includes('KHALTI') && { key: 'KHALTI', label: 'Khalti', icon: Wallet },
  ].filter(Boolean) as { key: string; label: string; icon: typeof Wallet }[]

  return (
    <footer className={`mk-ft${hidesFooterOnPhone(pathname) ? ' mk-ft-desk' : ''}`}>
      <div className="mk-wrap">
        <div className="mk-ft-cols">
          <div className="mk-ft-brand">
            <p className="mk-ft-word">{primary}{accent && <b>{accent}</b>}</p>
            {contact.length > 0 && (
              <ul className="mk-ft-contact" role="list">
                {contact.map(({ icon: Icon, text, href }) => (
                  <li key={text}>
                    <Icon size={16} aria-hidden="true" />
                    {href ? <a href={href}>{text}</a> : <span>{text}</span>}
                  </li>
                ))}
              </ul>
            )}
            {social.length > 0 && (
              <ul className="mk-ft-social" role="list">
                {social.map(({ href, icon: Icon, label }) => (
                  <li key={label}>
                    <a href={href} target="_blank" rel="noopener noreferrer" className="mk-ibtn mk-ibtn-line" aria-label={label}>
                      <Icon />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* A phone: each group folds under its 48px summary. */}
          <div className="mk-ft-acc">
            {groups.map(g => (
              <details key={g.title}>
                <summary>{g.title}<ChevronDown size={18} aria-hidden="true" /></summary>
                <Links group={g} />
              </details>
            ))}
          </div>

          {/* A desktop: the same groups as columns. Only one of the two forms is ever displayed. */}
          {groups.map(g => (
            <nav key={g.title} className="mk-ft-col" aria-label={g.title}>
              <h2 className="mk-ft-h">{g.title}</h2>
              <Links group={g} />
            </nav>
          ))}
        </div>

        <div className="mk-ft-base">
          <p>&copy; {year} {siteName}</p>
          {pay.length > 0 && (
            <div className="mk-ft-pay">
              <span>We accept</span>
              <ul role="list">
                {pay.map(({ key, label, icon: Icon }) => (
                  <li key={key} className="mk-chip"><Icon size={14} aria-hidden="true" />{label}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </footer>
  )
}
