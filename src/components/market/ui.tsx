import Link from 'next/link'
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { AlertCircle, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Home, Package, Truck, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { statusView, type StatusIcon } from '@/lib/market/order-status'
import { pagerItems } from '@/lib/market/pager'

// The Marketplace layout's small parts. Drawn by market.css (every rule under
// [data-shell="marketplace"]), so they exist only in that layout: a Classic page never renders
// them. No hooks and no 'use client', so a server page and a client component can both use them.
// Colours come from the --mk-* and --th-* tokens only.

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

// ── Buttons ──────────────────────────────────────────────────────────────────

type BtnLook = {
  /** primary: the page's main action (one per view). on: a chosen state ("Following"). */
  variant?: 'primary' | 'secondary' | 'on' | 'quiet'
  size?: 'md' | 'lg'
  block?: boolean
  /** An icon before the words; it is hidden from readers. */
  icon?: ReactNode
  /** Waiting for an answer: the words stay, and readers are told it is busy. */
  busy?: boolean
  className?: string
  children: ReactNode
}
type BtnAsButton = BtnLook & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> & { href?: undefined }
type BtnAsLink = BtnLook & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children' | 'href'> & {
  href: string
  prefetch?: boolean
}

function btnClass({ variant = 'secondary', size = 'md', block, className }: BtnLook) {
  return cx(
    'mk-btn',
    variant === 'primary' && 'mk-btn-pri mk-fill',
    variant === 'secondary' && 'mk-btn-sec',
    variant === 'on' && 'mk-btn-on',
    variant === 'quiet' && 'mk-btn-quiet',
    size === 'lg' && 'mk-btn-lg',
    block && 'mk-btn-block',
    className,
  )
}

/**
 * A button, or a link drawn as one when `href` is given. There is no faded, disabled look: a
 * main action that cannot go ahead is not drawn as a dead button; the page says why instead.
 */
export function Btn(props: BtnAsButton | BtnAsLink) {
  const { variant, size, block, icon, busy, className, children, ...rest } = props
  const cls = btnClass({ variant, size, block, className, children })
  const inner = (
    <>
      {icon && <span aria-hidden="true" className="contents">{icon}</span>}
      {children}
    </>
  )
  if (typeof rest.href === 'string') {
    const { href, prefetch, ...a } = rest as Omit<BtnAsLink, keyof BtnLook>
    return <Link href={href} prefetch={prefetch} className={cls} aria-busy={busy || undefined} {...a}>{inner}</Link>
  }
  const { type = 'button', ...b } = rest as Omit<BtnAsButton, keyof BtnLook>
  return <button type={type} className={cls} aria-busy={busy || undefined} {...b}>{inner}</button>
}

type IconBtnProps = {
  /** The button's name, read out and shown as a tooltip. Required: the button has no words. */
  label: string
  icon: LucideIcon
  /** A 1px line around it, for an icon button on the page rather than in a bar. */
  outlined?: boolean
  className?: string
}

/** A 44px button with only an icon, and its name for readers. */
export function IconBtn({ label, icon: Icon, outlined, className, ...rest }: IconBtnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children' | 'aria-label'>) {
  const { type = 'button', ...b } = rest
  return (
    <button type={type} aria-label={label} title={label} className={cx('mk-ibtn', outlined && 'mk-ibtn-line', className)} {...b}>
      <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
    </button>
  )
}

// ── Fields ───────────────────────────────────────────────────────────────────

type FieldOwn = {
  /** Ties the label, the hint and the error to the input. */
  id: string
  label: ReactNode
  hint?: ReactNode
  /** Said in words beside the field, announced, and the field is marked invalid. */
  error?: string | null
  className?: string
}

function described(id: string, hint: unknown, error: unknown) {
  const ids = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  return ids || undefined
}

function FieldText({ id, hint, error }: { id: string; hint?: ReactNode; error?: string | null }) {
  return (
    <>
      {hint && <span id={`${id}-hint`} className="mk-hint">{hint}</span>}
      {error && (
        <span id={`${id}-error`} role="alert" className="mk-error">
          <AlertCircle size={16} aria-hidden="true" />
          {error}
        </span>
      )}
    </>
  )
}

/** A labelled input: 46px, 16px text, its hint and its error tied to it. */
export function Field({ id, label, hint, error, className, ...input }: FieldOwn &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'>) {
  return (
    <div className={cx('mk-field', className)}>
      <label htmlFor={id} className="mk-label">{label}</label>
      <input id={id} className="mk-input" aria-invalid={error ? true : undefined}
        aria-describedby={described(id, hint, error)} {...input} />
      <FieldText id={id} hint={hint} error={error} />
    </div>
  )
}

/** A labelled select, drawn like the input with its own arrow. */
export function SelectField({ id, label, hint, error, className, children, ...select }: FieldOwn &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className'>) {
  return (
    <div className={cx('mk-field', className)}>
      <label htmlFor={id} className="mk-label">{label}</label>
      <span className="mk-select">
        <select id={id} className="mk-input" aria-invalid={error ? true : undefined}
          aria-describedby={described(id, hint, error)} {...select}>
          {children}
        </select>
        <ChevronDown size={18} aria-hidden="true" />
      </span>
      <FieldText id={id} hint={hint} error={error} />
    </div>
  )
}

// ── Chips ────────────────────────────────────────────────────────────────────

type ChipTone = 'plain' | 'ok' | 'warn' | 'deal'
const toneClass = (tone: ChipTone) => (tone === 'plain' ? '' : `mk-chip-${tone}`)

/**
 * A chip. Without `href` or `onRemove` it is a small label. With `href` it is a link and with
 * `onRemove` a remove button, and then it is 44px tall like every control.
 */
export function Chip({ children, tone = 'plain', icon: Icon, href, current, onRemove, removeLabel, className }: {
  children: ReactNode
  tone?: ChipTone
  icon?: LucideIcon
  href?: string
  /** For a link chip: the one that is chosen now. */
  current?: boolean
  onRemove?: () => void
  /** The remove button's name for readers, such as "Remove filter: Under Rs. 1,000". */
  removeLabel?: string
  className?: string
}) {
  const icon = Icon ? <Icon size={14} strokeWidth={2} aria-hidden="true" /> : null
  if (href) {
    return (
      <Link href={href} prefetch={false} aria-current={current ? 'page' : undefined}
        className={cx('mk-chip mk-chip-ctl', toneClass(tone), className)}>
        {icon}{children}
      </Link>
    )
  }
  if (onRemove) {
    return (
      <button type="button" onClick={onRemove} aria-label={removeLabel}
        className={cx('mk-chip mk-chip-ctl mk-chip-remove', toneClass(tone), className)}>
        {icon}{children}<X size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    )
  }
  return <span className={cx('mk-chip', toneClass(tone), className)}>{icon}{children}</span>
}

const STATUS_ICONS: Record<StatusIcon, LucideIcon> = { clock: Clock, check: Check, package: Package, truck: Truck, home: Home, x: X }

/** An order's status: an icon and a word, one component for every place that prints a status. */
export function StatusChip({ status, label }: { status: string; label?: string }) {
  const view = statusView(status)
  return (
    <Chip tone={view.step === 3 ? 'ok' : 'plain'} icon={STATUS_ICONS[view.icon]}>
      {label ?? view.label}
    </Chip>
  )
}

// ── States ───────────────────────────────────────────────────────────────────

/** The one empty state: an icon in a quiet square, a heading, one sentence, one or two buttons. */
export function EmptyState({ icon: Icon, title, children, actions, headingLevel = 2 }: {
  icon: LucideIcon
  title: string
  /** One sentence. */
  children?: ReactNode
  actions?: ReactNode
  /** 1 only where the state is the whole page (the error page). */
  headingLevel?: 1 | 2 | 3
}) {
  const H = headingLevel === 3 ? 'h3' : headingLevel === 1 ? 'h1' : 'h2'
  return (
    <div className="mk-empty">
      <span className="mk-empty-ic" aria-hidden="true"><Icon size={34} strokeWidth={1.5} /></span>
      <H className="mk-empty-title">{title}</H>
      {children && <p className="mk-empty-text">{children}</p>}
      {actions && <div className="mk-empty-act">{actions}</div>}
    </div>
  )
}

/**
 * A notice inside the page: the warning colours (a closed shop, an order that cannot go ahead)
 * or the tint for information. Always an icon and a title, so colour is not the only carrier.
 */
export function Notice({ tone = 'warn', icon: Icon = AlertCircle, title, children, actions, className }: {
  tone?: 'warn' | 'info'
  icon?: LucideIcon
  title: string
  children?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('mk-notice', tone === 'info' && 'mk-notice-info', className)}>
      <Icon size={20} aria-hidden="true" />
      <div className="min-w-0">
        <strong className="mk-notice-title">{title}</strong>
        {children && <div>{children}</div>}
        {actions && <div className="mk-notice-act">{actions}</div>}
      </div>
    </div>
  )
}

// ── Headings and navigation ──────────────────────────────────────────────────

/** A section's heading with its link ("See all") or something else (a timer) on the right. */
export function SectionHead({ title, id, href, linkLabel = 'See all', aside, level = 2 }: {
  title: string
  /** The heading's id, for the section's aria-labelledby. */
  id?: string
  href?: string
  linkLabel?: string
  aside?: ReactNode
  level?: 2 | 3
}) {
  const H = level === 3 ? 'h3' : 'h2'
  return (
    <div className="mk-sec-h">
      <H id={id} className="mk-sec-title">{title}</H>
      {(href || aside) && (
        <div className="mk-sec-aside">
          {aside}
          {href && (
            <Link href={href} prefetch={false} className="mk-more">
              {linkLabel}
              <span className="mk-sr"> {title}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

export interface Crumb {
  label: string
  /** Left out for the current page, the last crumb. */
  href?: string
}

/** The breadcrumb. The last crumb is the current page. */
export function Crumbs({ items }: { items: Crumb[] }) {
  if (items.length === 0) return null
  return (
    <nav aria-label="Breadcrumb" className="mk-crumbs">
      <ol>
        {items.map((c, i) => {
          const last = i === items.length - 1
          return (
            <li key={`${i}-${c.label}`}>
              {i > 0 && <ChevronRight size={14} aria-hidden="true" />}
              {last || !c.href ? (
                <span aria-current={last ? 'page' : undefined}>{c.label}</span>
              ) : (
                <Link href={c.href} prefetch={false}>{c.label}</Link>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/**
 * Page links. `hrefFor(n)` gives the address of page n. Previous and Next are left out where
 * they do not apply rather than drawn faded. Nothing is drawn for a single page.
 */
export function Pager({ page, pages, hrefFor, label = 'Pages' }: {
  page: number
  pages: number
  hrefFor: (page: number) => string
  label?: string
}) {
  const items = pagerItems(page, pages)
  if (items.length === 0) return null
  const at = Math.min(pages, Math.max(1, Math.floor(page) || 1))
  return (
    <nav aria-label={label} className="mk-pager">
      {/* A phone has room for Previous, where you are, and Next; the numbered row is for 640px up. */}
      <ul className="mk-pager-compact">
        {at > 1 && (
          <li>
            <Link href={hrefFor(at - 1)} prefetch={false} rel="prev">
              <ChevronLeft size={16} aria-hidden="true" />Previous
            </Link>
          </li>
        )}
        <li><span className="mk-pager-at">Page {at} of {pages}</span></li>
        {at < pages && (
          <li>
            <Link href={hrefFor(at + 1)} prefetch={false} rel="next">
              Next<ChevronRight size={16} aria-hidden="true" />
            </Link>
          </li>
        )}
      </ul>
      <ul className="mk-pager-full">
        {at > 1 && (
          <li>
            <Link href={hrefFor(at - 1)} prefetch={false} rel="prev">
              <ChevronLeft size={16} aria-hidden="true" />Previous
            </Link>
          </li>
        )}
        {items.map((it, i) => (
          <li key={it === 'gap' ? `gap-${i}` : it}>
            {it === 'gap' ? (
              <span className="mk-pager-gap" aria-hidden="true">…</span>
            ) : (
              <Link href={hrefFor(it)} prefetch={false} aria-current={it === at ? 'page' : undefined}
                aria-label={`Page ${it}`}>
                {it}
              </Link>
            )}
          </li>
        ))}
        {at < pages && (
          <li>
            <Link href={hrefFor(at + 1)} prefetch={false} rel="next">
              Next<ChevronRight size={16} aria-hidden="true" />
            </Link>
          </li>
        )}
      </ul>
    </nav>
  )
}

// ── After checkout ───────────────────────────────────────────────────────────

/**
 * The pages after checkout: a centred card, an icon and a heading that say the same thing ("Order
 * placed" with a tick, "Payment did not go through" with a cross), the order code, a sentence,
 * and the next step as buttons.
 */
export function OutcomeCard({ icon: Icon, tone = 'ok', title, code, children, actions, busy }: {
  icon: LucideIcon
  tone?: 'ok' | 'bad' | 'wait'
  title: string
  /** The order code, when there is one. */
  code?: string
  children?: ReactNode
  actions?: ReactNode
  /** A waiting screen: announced as busy. */
  busy?: boolean
}) {
  return (
    <div className="mk-out" aria-busy={busy || undefined}>
      <span className={cx('mk-out-ic', tone === 'ok' && 'mk-out-ok', tone === 'bad' && 'mk-out-bad')} aria-hidden="true">
        <Icon size={32} strokeWidth={2} />
      </span>
      <h1 className="mk-out-title">{title}</h1>
      {code && <p className="mk-out-code">Order <b>{code}</b></p>}
      {children && <div className="mk-out-text">{children}</div>}
      {actions && <div className="mk-out-act">{actions}</div>}
    </div>
  )
}
