import type { Metadata } from 'next'
import Link from 'next/link'
import AcceptInvite from '@/components/vendor/AcceptInvite'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { previewInvite } from '@/lib/vendor/team'
import { getActiveTheme } from '@/lib/theme/server'
import { AuthCard } from '@/components/market/AuthCard'
import { Btn } from '@/components/market/ui'

type Invite = Awaited<ReturnType<typeof previewInvite>>

// An owner's claim link (the admin registered the seller) reads as claiming the shop, not joining
// a team: there is nobody there yet to have invited them, or to ask for a new link.
const titleOf = (invite: NonNullable<Invite>) => (invite.asOwner ? `Claim ${invite.vendorName}` : `Join ${invite.vendorName}`)
const askAgain = (invite: NonNullable<Invite>) => (invite.asOwner ? 'Contact us and we will send you a new one.' : `Ask ${invite.vendorName} to send you a new one.`)

function MarketInvite({ token, invite, email, returnTo }: { token: string; invite: Invite; email: string | null; returnTo: string }) {
  if (!invite) {
    return <AuthCard title="This invite link is not valid" lead={<p>Check that you opened the whole link from the email, or ask whoever invited you to send a new one.</p>} />
  }
  if (invite.used) {
    return (
      <AuthCard title="This invite has already been used" lead={<p>If that was you, your access is ready.</p>}>
        <Btn href="/vendor" variant="primary" size="lg" block>Open the seller panel</Btn>
      </AuthCard>
    )
  }
  if (invite.expired) {
    return <AuthCard title="This invite has expired" lead={<p>{askAgain(invite)}</p>} />
  }
  const role = invite.asOwner
    ? <p>We set up <b>{invite.vendorName}</b> for you. Claim it to become its owner and manage its shops.</p>
    : <p>You are invited as <b>{invite.roles}</b>.</p>
  if (!email) {
    return (
      <AuthCard title={titleOf(invite)}
        lead={<>{role}<p>Sign in as <b className="break-all">{invite.email}</b> to {invite.asOwner ? 'claim it' : 'accept'}. If you do not have an account yet, create one with that address and open this link again.</p></>}>
        <div className="mk-auth-acts">
          <Btn href={`/login?returnTo=${encodeURIComponent(returnTo)}`} variant="primary" size="lg" block>Sign in</Btn>
          <Btn href="/register" variant="secondary" block>Create account</Btn>
        </div>
      </AuthCard>
    )
  }
  if (email.toLowerCase() !== invite.email.toLowerCase()) {
    return (
      <AuthCard title="This invite was sent to a different email address"
        lead={<p>It is for <b className="break-all">{invite.email}</b>, and you are signed in as <b className="break-all">{email}</b>. Sign out, then sign in with the invited address.</p>} />
    )
  }
  return (
    <AuthCard title={titleOf(invite)} lead={role}>
      <AcceptInvite token={token} vendorName={invite.vendorName} asOwner={invite.asOwner} />
    </AuthCard>
  )
}

export const metadata: Metadata = { title: 'Team invite', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

const linkButton = 'inline-flex items-center justify-center min-h-11 px-5 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200'

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const [invite, user, active] = await Promise.all([previewInvite(token), getCurrentUser(), getActiveTheme()])
  // The address is read from the profile, not the session token, which can be days old.
  const email = user ? (await prisma.profile.findUnique({ where: { id: user.sub }, select: { email: true } }))?.email ?? null : null
  const returnTo = `/invite/${token}`

  // The Marketplace card: the sign-in card's shape, naming the shop that invites. The page is
  // rendered per request already (force-dynamic). The Classic page below is unchanged.
  if (active.theme.shell === 'marketplace') return <MarketInvite token={token} invite={invite} email={email} returnTo={returnTo} />

  let title: string
  let body: React.ReactNode
  const role = invite?.asOwner
    ? <p>We set up <span className="font-bold">{invite.vendorName}</span> for you. Claim it to become its owner and manage its shops.</p>
    : <p>You are invited as <span className="font-bold">{invite?.roles}</span>.</p>
  if (!invite) {
    title = 'This invite link is not valid'
    body = <p>Check that you opened the whole link from the email, or ask whoever invited you to send a new one.</p>
  } else if (invite.used) {
    title = 'This invite has already been used'
    body = <><p>If that was you, your access is ready.</p><Link href="/vendor" className={`${linkButton} bg-primary text-white hover:bg-primary-dark`}>Open the seller panel</Link></>
  } else if (invite.expired) {
    title = 'This invite has expired'
    body = <p>{askAgain(invite)}</p>
  } else if (!email) {
    title = titleOf(invite)
    body = (
      <>
        {role}
        <p>Sign in as <span className="font-bold break-all">{invite.email}</span> to {invite.asOwner ? 'claim it' : 'accept'}. If you do not have an account yet, create one with that address and open this link again.</p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} className={`${linkButton} bg-primary text-white hover:bg-primary-dark`}>Sign in</Link>
          <Link href="/register" className={`${linkButton} bg-white text-slate-700 border border-slate-200 hover:bg-slate-50`}>Create account</Link>
        </div>
      </>
    )
  } else if (email.toLowerCase() !== invite.email.toLowerCase()) {
    title = 'This invite was sent to a different email address'
    body = (
      <p>
        It is for <span className="font-bold break-all">{invite.email}</span>, and you are signed in as <span className="font-bold break-all">{email}</span>.
        Sign out, then sign in with the invited address.
      </p>
    )
  } else {
    title = titleOf(invite)
    body = (
      <>
        {role}
        <AcceptInvite token={token} vendorName={invite.vendorName} asOwner={invite.asOwner} />
      </>
    )
  }

  return (
    <div className="bg-slate-50 px-4 py-12 md:py-20">
      <div className="mx-auto w-full max-w-md bg-white rounded-3xl border border-slate-100 p-6 sm:p-8">
        <h1 className="font-heading font-extrabold text-2xl text-slate-900">{title}</h1>
        <div className="mt-3 space-y-4 text-slate-700 leading-relaxed">{body}</div>
      </div>
    </div>
  )
}
