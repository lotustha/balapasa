'use client'

import type { FormEvent } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { Button, ErrorNote, Field } from '@/components/vendor/ui'
import { useTheme } from '@/components/theme/ThemeProvider'
import { useApplyForm, type ApplyUser } from '@/components/vendor/useApplyForm'

// The Marketplace form is loaded only by the Marketplace layout, so Classic visitors never download it.
const MarketApplyForm = dynamic(() => import('@/components/market/MarketApplyForm'))

interface Props {
  /** The signed-in visitor, or null. A visitor without an account creates one in this same form. */
  user: ApplyUser | null
}

export default function ApplyForm({ user }: Props) {
  const shell = useTheme().shell
  if (shell === 'marketplace') return <MarketApplyForm user={user} />
  return <ClassicApplyForm user={user} />
}

function ClassicApplyForm({ user }: Props) {
  const { form, set, busy, error, hasAccount, send } = useApplyForm(user)

  async function submit(e: FormEvent) {
    e.preventDefault()
    await send()
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field id="apply-business" label="Business name" value={form.name} onChange={set('name')} maxLength={80} required autoComplete="organization"
        hint="As registered. Usually the name of your Daraz shop." />
      <Field id="apply-pan" label="PAN number" value={form.pan} onChange={set('pan')} maxLength={30} required inputMode="numeric" />
      <Field id="apply-contact" label="Your name" value={form.contactName} onChange={set('contactName')} maxLength={80} required autoComplete="name" />
      <Field id="apply-phone" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} maxLength={30} required autoComplete="tel" />
      <Field id="apply-email" label="Email" type="email" inputMode="email" value={form.email} onChange={set('email')} maxLength={120} required autoComplete="email"
        disabled={Boolean(user)} hint={user ? 'You are signed in with this address.' : 'You will sign in with this, and confirm it before we review.'} />
      {!user && (
        <Field id="apply-password" label="Choose a password" type="password" value={form.password} onChange={set('password')} required autoComplete="new-password"
          hint="At least 8 characters." />
      )}
      {error && (
        <ErrorNote>
          {error}{hasAccount && <> <Link href="/login?returnTo=/sell" className="font-bold underline underline-offset-2">Sign in</Link></>}
        </ErrorNote>
      )}
      <Button type="submit" busy={busy} className="w-full">Send application</Button>
      {!user && (
        <p className="text-sm text-slate-600 text-center">
          Already have an account? <Link href="/login?returnTo=/sell" className="font-bold text-primary underline underline-offset-2">Sign in</Link>
        </p>
      )}
    </form>
  )
}
