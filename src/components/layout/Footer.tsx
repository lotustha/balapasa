import Link from 'next/link'
import Image from 'next/image'
import { MapPin, Phone, Mail, Heart } from 'lucide-react'
import BrandText from '@/components/ui/BrandText'
import FooterFrame from '@/components/layout/FooterFrame'
import { FacebookIcon, InstagramIcon, XIcon, YoutubeIcon } from '@/components/layout/SocialIcons'

interface FooterProps {
  siteName?:       string
  brandSplit?:     { primary: string; accent: string }
  logoUrl?:        string
  storeEmail?:     string
  storePhone?:     string
  storeAddress?:   string
  whatsappNumber?: string
  facebookPageId?: string
  instagramUrl?:   string
  xUrl?:           string
  youtubeUrl?:     string
  /** Active payment methods (e.g. ['COD','ESEWA','KHALTI']) — drives the
   *  "We accept" badge row at the bottom of the footer. */
  paymentMethods?: string[]
  // The store's biggest categories, for the Shop column. Passed in so the links always exist.
  shopCategories?: { slug: string; name: string }[]
  /** Given by the shop layout only when the Marketplace layout is in force: the categories for
   *  its Shop group (most products first) and whether vendor listings are live. */
  market?: { categories: { slug: string; name: string }[]; marketplace: boolean }
}

const LINKS = {
  Support: [
    { href: '/faq',              label: 'FAQ' },
    { href: '/deals',            label: 'Flash Deals' },
    { href: '/shipping-policy',  label: 'Shipping Info' },
    { href: '/refund-policy',    label: 'Returns' },
    { href: '/contact',          label: 'Contact Us' },
  ],
  Company: [
    { href: '/about',               label: 'About Us' },
    // In every site mode: sellers apply here whether or not other sellers' shops are on the store yet.
    { href: '/sell',                label: 'Register your shop' },
    { href: '/privacy',            label: 'Privacy Policy' },
    { href: '/terms',               label: 'Terms of Service' },
    { href: '/cancellation-policy', label: 'Cancellation Policy' },
  ],
}

export default function Footer({
  siteName       = 'Balapasa',
  brandSplit     = { primary: 'Bala', accent: 'pasa' },
  logoUrl        = '/logo.png',
  storeEmail     = '',
  storePhone     = '',
  storeAddress   = '',
  whatsappNumber = '',
  facebookPageId = '',
  instagramUrl   = '',
  xUrl           = '',
  youtubeUrl     = '',
  paymentMethods = ['COD', 'ESEWA', 'KHALTI'],
  shopCategories = [],
  market,
}: FooterProps = {}) {
  // The Marketplace footer: FooterFrame draws it (a client chunk Classic never loads), so none of
  // the Classic footer below is rendered or sent. The year is read here, on the server, and
  // passed down, so the browser never prints a year of its own into the cached HTML.
  if (market) {
    return (
      <FooterFrame
        market={{
          siteName, brandSplit, storeEmail, storePhone, storeAddress, paymentMethods,
          categories: market.categories, marketplace: market.marketplace,
          socials: { facebook: facebookPageId ? `https://facebook.com/${facebookPageId}` : '', instagram: instagramUrl, x: xUrl, youtube: youtubeUrl },
          year: new Date().getFullYear(),
        }}
      />
    )
  }
  const columns = {
    Shop: [
      ...shopCategories.map(c => ({ href: `/products?category=${c.slug}`, label: c.name })),
      { href: '/products', label: 'All Products' },
    ],
    ...LINKS,
  }
  const acceptCod    = paymentMethods.includes('COD')
  const acceptEsewa  = paymentMethods.includes('ESEWA')
  const acceptKhalti = paymentMethods.includes('KHALTI')
  const socials = [
    { href: facebookPageId ? `https://facebook.com/${facebookPageId}` : '', icon: FacebookIcon,  label: 'Facebook'  },
    { href: instagramUrl,                                                   icon: InstagramIcon, label: 'Instagram' },
    { href: xUrl,                                                           icon: XIcon,         label: 'X'         },
    { href: youtubeUrl,                                                     icon: YoutubeIcon,   label: 'YouTube'   },
  ].filter(s => s.href)

  const contactRows = [
    { icon: MapPin, text: storeAddress },
    { icon: Phone,  text: storePhone, href: storePhone ? `tel:${storePhone}` : '' },
    { icon: Mail,   text: storeEmail, href: storeEmail ? `mailto:${storeEmail}` : '' },
  ].filter(r => r.text)

  return (
    <FooterFrame>
      {/* Blobs */}
      <div className="absolute top-0 left-0 w-72 h-72 rounded-full blur-3xl opacity-15 pointer-events-none th-decor" style={{ background:'#8B5CF6' }} />
      <div className="absolute top-0 right-0 w-56 h-56 rounded-full blur-3xl opacity-10 pointer-events-none th-decor" style={{ background:'#EC4899' }} />

      <div className="h-px bg-gradient-to-r from-transparent via-slate-200 to-transparent" />

      <div className="th-footer-main max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-12">
          {/* Brand */}
          <div className="lg:col-span-2">
            <Link href="/" className="flex items-center gap-2.5 mb-5 cursor-pointer">
              <Image src={logoUrl} alt={siteName} width={40} height={40} className="rounded-2xl" />
              <BrandText name={siteName} split={brandSplit} className="font-heading font-bold text-xl text-slate-800" />
            </Link>
            <p className="text-sm text-slate-500 leading-relaxed max-w-xs">
              Your one-stop destination for premium electronics, gadgets, and beauty products — delivered fast across Nepal.
            </p>
            {socials.length > 0 && (
              <div className="flex gap-2.5 mt-6">
                {socials.map(({ href, icon: Icon, label }) => (
                  <a key={label} href={href} aria-label={label}
                    target="_blank" rel="noopener noreferrer"
                    className="w-9 h-9 glass rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-surface/80 transition-all duration-200 cursor-pointer">
                    <Icon />
                  </a>
                ))}
              </div>
            )}
            {contactRows.length > 0 && (
              <div className="mt-6 space-y-2.5">
                {contactRows.map(({ icon: Icon, text, href }) => {
                  const row = (
                    <div className="flex items-center gap-2 text-sm text-slate-500">
                      <Icon size={13} className="text-primary shrink-0" /> {text}
                    </div>
                  )
                  return href
                    ? <a key={text} href={href} className="block hover:text-slate-700 transition-colors">{row}</a>
                    : <div key={text}>{row}</div>
                })}
              </div>
            )}
          </div>

          {/* Links */}
          {Object.entries(columns).map(([title, links]) => (
            <div key={title}>
              <h4 className="font-heading font-bold text-slate-800 text-sm uppercase tracking-wider mb-5">{title}</h4>
              <ul className="space-y-3">
                {links.map(({ href, label }) => (
                  <li key={href}>
                    <Link href={href} className="text-sm text-slate-500 hover:text-slate-900 transition-colors cursor-pointer">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="border-t border-slate-200/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-slate-400 flex items-center gap-1">
            Made with <Heart size={10} className="text-pink-500 fill-pink-500" /> in Nepal &middot;
            &copy; {new Date().getFullYear()} {siteName}
          </p>
          {paymentMethods.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400 mr-1">We accept</span>
              {acceptEsewa && (
                <div className="px-2 py-1 glass rounded-lg shadow-sm flex items-center" style={{ height: 28 }}>
                  <div className="relative" style={{ width: 52, height: 18 }}>
                    <Image src="/esewa.png" alt="eSewa" fill className="object-contain" sizes="52px" />
                  </div>
                </div>
              )}
              {acceptKhalti && (
                <div className="px-2 py-1 glass rounded-lg shadow-sm flex items-center" style={{ height: 28 }}>
                  <div className="relative" style={{ width: 46, height: 18 }}>
                    <Image src="/khalti.png" alt="Khalti" fill className="object-contain" sizes="46px" />
                  </div>
                </div>
              )}
              {acceptCod && (
                <span className="px-2.5 py-1 glass rounded-lg text-[10px] font-bold text-slate-600 shadow-sm">COD</span>
              )}
            </div>
          )}
        </div>
      </div>
    </FooterFrame>
  )
}
