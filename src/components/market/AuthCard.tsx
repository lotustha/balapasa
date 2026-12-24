'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Info, MailCheck } from 'lucide-react'
import { Btn, Field } from './ui'
import WhatsAppSignIn from '@/components/auth/WhatsAppSignIn'
import { useSiteBrand } from './SiteBrand'
import { pendingFor } from '@/lib/catalog/pending-action'
import { authError, sentHereNote, type ErrorRule } from '@/lib/market/auth-form'

// The Marketplace sign-in, sign-up and password cards. Only that layout loads this file: each page
// keeps its Classic JSX exactly as it was and chooses this form by useTheme().shell. The form's
// state, checks and requests stay in the page (the same handlers serve both forms); these parts
// only draw them: labels tied to their inputs, the right autocomplete, errors that are announced
// and sit on the field they are about, a 44px Show password button that says its state.

type Submit = (e: FormEvent) => void

// ── The card and its parts ───────────────────────────────────────────────────

/** A centred card, 420px at most: the store's logo setting, the heading, a line under it. */
export function AuthCard({ title, lead, note, status, children, foot }: {
  title: string
  lead?: ReactNode
  /** Why the visitor was sent here (Follow or Save asked them to sign in). */
  note?: string | null
  /** The card reports an outcome ("Password changed"): read out when it appears. */
  status?: boolean
  children?: ReactNode
  foot?: ReactNode
}) {
  const brand = useSiteBrand()
  return (
    <section className="mk-auth" aria-labelledby="mk-auth-h" role={status ? 'status' : undefined}>
      {brand && (
        <p className="mk-auth-brand">
          <Image src={brand.logoUrl} alt="" width={40} height={40} unoptimized />
          <span>{brand.siteName}</span>
        </p>
      )}
      <h1 id="mk-auth-h" className="mk-auth-h">{title}</h1>
      {lead && <div className="mk-auth-lead">{lead}</div>}
      {note && (
        <div className="mk-notice mk-notice-info mk-auth-note" role="status">
          <Info size={20} aria-hidden="true" />
          <div className="min-w-0">
            <strong className="mk-notice-title">{note}</strong>
            <p>We will finish what you started as soon as you are in.</p>
          </div>
        </div>
      )}
      {children}
      {foot && <div className="mk-auth-foot">{foot}</div>}
    </section>
  )
}

/** A password input with its label, and a 44px button that shows or hides what was typed. */
export function PasswordField({ id, label, value, onChange, autoComplete, shown, onToggle, error, minLength, hint }: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: 'current-password' | 'new-password'
  shown: boolean
  onToggle: () => void
  error?: string | null
  minLength?: number
  hint?: string
}) {
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined
  return (
    <div className="mk-field">
      <label htmlFor={id} className="mk-label">{label}</label>
      <span className="mk-pw">
        <input id={id} className="mk-input" type={shown ? 'text' : 'password'} value={value} required
          minLength={minLength} autoComplete={autoComplete} aria-invalid={error ? true : undefined}
          aria-describedby={describedBy} onChange={e => onChange(e.target.value)} />
        <button type="button" className="mk-ibtn" aria-pressed={shown} aria-label="Show password"
          aria-controls={id} onClick={onToggle}>
          {shown ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
      </span>
      {hint && <span id={`${id}-hint`} className="mk-hint">{hint}</span>}
      {error && (
        <span id={`${id}-error`} role="alert" className="mk-error">
          <AlertCircle size={16} aria-hidden="true" />
          {error}
        </span>
      )}
    </div>
  )
}

/** An error that is about the whole form, not one field. */
export function FormError({ text }: { text: string | null | undefined }) {
  if (!text) return null
  return (
    <p role="alert" className="mk-error mk-auth-err">
      <AlertCircle size={16} aria-hidden="true" />
      {text}
    </p>
  )
}

/** The space a card takes while the page waits for its address to be read (no jump after). */
export function AuthWait() {
  return <div className="mk-auth mk-auth-wait" aria-busy="true"><span className="sr-only">Loading</span></div>
}

/** The pending Follow or Save that sent the visitor here, read after the page is on screen. */
function useSentHere(returnTo: string | null, card: 'in' | 'up'): string | null {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    let kind: 'follow' | 'save' | null = null
    try { kind = pendingFor(window.sessionStorage, returnTo) } catch { /* no storage: no note */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only in the browser
    setNote(kind ? sentHereNote(kind, card) : null)
  }, [returnTo, card])
  return note
}

function split(error: string, rules: readonly ErrorRule[]) {
  const e = authError(error, rules)
  return { on: (field: string) => (e && e.field === field ? e.text : null), form: e && e.field === null ? e.text : null }
}

// ── Sign in, forgot password, link sent ──────────────────────────────────────

export interface MarketLoginProps {
  view: 'login' | 'forgot' | 'sent'
  setView: (v: 'login' | 'forgot' | 'sent') => void
  email: string
  setEmail: (v: string) => void
  password: string
  setPassword: (v: string) => void
  showPass: boolean
  setShowPass: (fn: (s: boolean) => boolean) => void
  loading: boolean
  error: string
  forgotEmail: string
  setForgotEmail: (v: string) => void
  forgotLoading: boolean
  onSubmit: Submit
  onForgot: Submit
  returnTo: string | null
  onSignedIn: () => void
}

export function MarketLogin(p: MarketLoginProps) {
  const note = useSentHere(p.returnTo, 'in')
  // Only the wrong-password answer belongs to a field; an expired link or a wait is the form's.
  const err = split(p.error, [])
  const registerHref = p.returnTo ? `/register?returnTo=${encodeURIComponent(p.returnTo)}` : '/register'

  if (p.view === 'sent') {
    return (
      <AuthCard title="Check your inbox" status
        lead={<p>If <b className="break-all">{p.forgotEmail}</b> has an account here, a link is on its way. Open it to sign in without a password; it lasts 7 days.</p>}>
        <span className="mk-auth-ic" aria-hidden="true"><MailCheck size={28} /></span>
        <Btn variant="secondary" block icon={<ArrowLeft size={18} />} onClick={() => p.setView('login')}>Back to sign in</Btn>
      </AuthCard>
    )
  }

  if (p.view === 'forgot') {
    return (
      <AuthCard title="Forgot your password?" lead={<p>We will email you a link to sign in and choose a new one.</p>}>
        <form onSubmit={p.onForgot} className="mk-auth-form">
          <Field id="mk-forgot-email" label="Email" type="email" inputMode="email" autoComplete="email" required autoFocus
            value={p.forgotEmail} onChange={e => p.setForgotEmail(e.target.value)} />
          <Btn type="submit" variant="primary" size="lg" block busy={p.forgotLoading} disabled={p.forgotLoading}>
            {p.forgotLoading ? 'Sending link' : 'Send link'}
          </Btn>
        </form>
        <Btn variant="quiet" block icon={<ArrowLeft size={18} />} onClick={() => p.setView('login')} className="mk-auth-back">Back to sign in</Btn>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Sign in" lead={<p>Use the email you ordered with.</p>} note={note}
      foot={<>
        <p>New here? <Link href={registerHref} className="mk-auth-link">Create an account</Link></p>
        <p className="mk-auth-small">You do not need an account to order. Guest checkout stays open.</p>
      </>}>
      <form onSubmit={p.onSubmit} className="mk-auth-form">
        <FormError text={err.form} />
        <Field id="mk-login-email" label="Email" type="email" inputMode="email" autoComplete="email" required
          value={p.email} onChange={e => p.setEmail(e.target.value)}
          aria-invalid={err.on('password') ? true : undefined}
          aria-describedby={err.on('password') ? 'mk-login-password-error' : undefined} />
        <div>
          <PasswordField id="mk-login-password" label="Password" autoComplete="current-password"
            value={p.password} onChange={p.setPassword} shown={p.showPass} onToggle={() => p.setShowPass(s => !s)}
            error={err.on('password')} />
          <button type="button" className="mk-more mk-auth-forgot" onClick={() => { p.setForgotEmail(p.email); p.setView('forgot') }}>
            Forgot password?
          </button>
        </div>
        <Btn type="submit" variant="primary" size="lg" block busy={p.loading} disabled={p.loading}>
          {p.loading ? 'Signing in' : 'Sign in'}
        </Btn>
      </form>
      <WhatsAppSignIn onSignedIn={p.onSignedIn} />
    </AuthCard>
  )
}

// ── Create an account ────────────────────────────────────────────────────────

export interface MarketRegisterProps {
  form: { name: string; email: string; phone: string; password: string }
  setField: (key: string, value: string) => void
  showPass: boolean
  setShowPass: (fn: (s: boolean) => boolean) => void
  loading: boolean
  error: string
  onSubmit: Submit
}

const REGISTER_RULES: readonly ErrorRule[] = [['email', 'email'], ['password', 'password'], ['phone', 'phone'], ['name', 'name']]

export function MarketRegister(p: MarketRegisterProps) {
  const [returnTo, setReturnTo] = useState<string | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is read in the browser, as the page's own submit does
    setReturnTo(new URLSearchParams(window.location.search).get('returnTo'))
  }, [])
  const note = useSentHere(returnTo, 'up')
  const err = split(p.error, REGISTER_RULES)
  return (
    <AuthCard title="Create an account" lead={<p>For your orders, saved products and addresses in one place.</p>} note={note}
      foot={<>
        <p>Already have an account? <Link href="/login" className="mk-auth-link">Sign in</Link></p>
        <p className="mk-auth-small">You do not need an account to order. Guest checkout stays open.</p>
      </>}>
      <form onSubmit={p.onSubmit} className="mk-auth-form">
        <FormError text={err.form} />
        <Field id="mk-reg-name" label="Full name" type="text" autoComplete="name" required
          value={p.form.name} onChange={e => p.setField('name', e.target.value)} error={err.on('name')} />
        <Field id="mk-reg-email" label="Email" type="email" inputMode="email" autoComplete="email" required
          value={p.form.email} onChange={e => p.setField('email', e.target.value)} error={err.on('email')} />
        <Field id="mk-reg-phone" label="Phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="98XXXXXXXX"
          value={p.form.phone} onChange={e => p.setField('phone', e.target.value)} error={err.on('phone')} />
        <PasswordField id="mk-reg-password" label="Password" autoComplete="new-password" minLength={8}
          hint="At least 8 characters." value={p.form.password} onChange={v => p.setField('password', v)}
          shown={p.showPass} onToggle={() => p.setShowPass(s => !s)} error={err.on('password')} />
        <Btn type="submit" variant="primary" size="lg" block busy={p.loading} disabled={p.loading}>
          {p.loading ? 'Creating your account' : 'Create account'}
        </Btn>
      </form>
    </AuthCard>
  )
}

// ── Choose a new password (reset link) and set a password (after a guest order) ──

const NEW_PASSWORD_RULES: readonly ErrorRule[] = [['again', 'match'], ['password', 'password']]

export interface NewPasswordProps {
  password: string
  setPassword: (v: string) => void
  again: string
  setAgain: (v: string) => void
  busy: boolean
  error: string | null
  onSubmit: Submit
}

/** The two new-password fields, one Show password for both, and the submit. */
function NewPasswordForm({ p, idBase, submit, busyLabel, email }: {
  p: NewPasswordProps; idBase: string; submit: string; busyLabel: string; email?: string
}) {
  const [shown, setShown] = useState(false)
  const err = split(p.error ?? '', NEW_PASSWORD_RULES)
  return (
    <form onSubmit={p.onSubmit} className="mk-auth-form">
      <FormError text={err.form} />
      {/* The address the password is for, so a password manager saves the pair. */}
      {email && <Field id={`${idBase}-email`} label="Email" type="email" autoComplete="email" value={email} readOnly />}
      <PasswordField id={`${idBase}-password`} label="New password" autoComplete="new-password" minLength={8}
        hint="At least 8 characters." value={p.password} onChange={p.setPassword}
        shown={shown} onToggle={() => setShown(s => !s)} error={err.on('password')} />
      <Field id={`${idBase}-again`} label="New password again" type={shown ? 'text' : 'password'} autoComplete="new-password"
        required minLength={8} value={p.again} onChange={e => p.setAgain(e.target.value)} error={err.on('again')} />
      <Btn type="submit" variant="primary" size="lg" block busy={p.busy} disabled={p.busy}>
        {p.busy ? busyLabel : submit}
      </Btn>
    </form>
  )
}

export function MarketReset(p: NewPasswordProps & { token: string; done: boolean }) {
  if (!p.token) {
    return (
      <AuthCard title="This link is incomplete" lead={<p>Open the link from your email again, or ask for a new one.</p>}>
        <Btn href="/login" variant="primary" size="lg" block>Back to sign in</Btn>
      </AuthCard>
    )
  }
  if (p.done) {
    return (
      <AuthCard title="Password changed" status lead={<p>You can now sign in with your new password, on the website or in the app.</p>}>
        <span className="mk-auth-ic" aria-hidden="true"><CheckCircle2 size={28} /></span>
        <Btn href="/login" variant="primary" size="lg" block>Sign in</Btn>
      </AuthCard>
    )
  }
  return (
    <AuthCard title="Choose a new password">
      <NewPasswordForm p={p} idBase="mk-reset" submit="Change password" busyLabel="Changing password" />
    </AuthCard>
  )
}

export function MarketSetup(p: NewPasswordProps & {
  email: string
  name: string | null
  done: { couponCode: string | null } | null
  onAccount: () => void
  onShop: () => void
}) {
  if (p.done) {
    return (
      <AuthCard title="Your account is ready" status lead={<p>You are signed in. Next time, checkout fills in your details.</p>}>
        {p.done.couponCode && (
          <div className="mk-auth-gift">
            <p className="mk-auth-small">Your welcome code</p>
            <p className="mk-auth-code">{p.done.couponCode}</p>
            <p className="mk-auth-small">10% off your next order of Rs. 1,000 or more, for 30 days.</p>
          </div>
        )}
        <div className="mk-auth-acts">
          <Btn variant="primary" size="lg" block onClick={p.onAccount}>Go to my account</Btn>
          <Btn variant="secondary" block onClick={p.onShop}>Keep shopping</Btn>
        </div>
      </AuthCard>
    )
  }
  return (
    <AuthCard title="Set your password"
      lead={<p>Welcome, <b className="break-all">{p.name ?? p.email}</b>. Choose a password to claim your account and get 10% off your next order.</p>}>
      <NewPasswordForm p={p} idBase="mk-setup" submit="Activate account" busyLabel="Activating" email={p.email} />
      <p className="mk-auth-small mk-auth-terms">By activating, you agree to our terms of service.</p>
    </AuthCard>
  )
}
