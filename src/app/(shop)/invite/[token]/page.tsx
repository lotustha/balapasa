import type { Metadata } from 'next'
import Link from 'next/link'
import AcceptInvite from '@/components/vendor/AcceptInvite'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { previewInvite } from '@/lib/vendor/team'

export const metadata: Metadata = { title: 'Team invite', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

const linkButton = 'inline-flex items-center justify-center min-h-11 px-5 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200'

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const [invite, user] = await Promise.all([previewInvite(token), getCurrentUser()])
  // The address is read from the profile, not the session token, which can be days old.
  const email = user ? (await prisma.profile.findUnique({ where: { id: user.sub }, select: { email: true } }))?.email ?? null : null
  const returnTo = `/invite/${token}`

  let title: string
  let body: React.ReactNode
  if (!invite) {
    title = 'This invite link is not valid'
    body = <p>Check that you opened the whole link from the email, or ask whoever invited you to send a new one.</p>
  } else if (invite.used) {
    title = 'This invite has already been used'
    body = <><p>If that was you, your access is ready.</p><Link href="/vendor" className={`${linkButton} bg-primary text-white hover:bg-primary-dark`}>Open the seller panel</Link></>
  } else if (invite.expired) {
    title = 'This invite has expired'
    body = <p>Ask {invite.vendorName} to send you a new one.</p>
  } else if (!email) {
    title = `Join ${invite.vendorName}`
    body = (
      <>
        <p>You are invited as <span className="font-bold">{invite.roles}</span>.</p>
        <p>Sign in as <span className="font-bold break-all">{invite.email}</span> to accept. If you do not have an account yet, create one with that address and open this link again.</p>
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
    title = `Join ${invite.vendorName}`
    body = (
      <>
        <p>You are invited as <span className="font-bold">{invite.roles}</span>.</p>
        <AcceptInvite token={token} vendorName={invite.vendorName} />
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
