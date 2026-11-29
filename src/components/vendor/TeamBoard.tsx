'use client'

import { useState, type FormEvent } from 'react'
import { Crown, Mail, Trash2, UserPlus } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, Field, Loading, OkNote, PageHeader, Pill, useLoad, when } from '@/components/vendor/ui'

type Role = 'MANAGER' | 'PACKER'
interface Grant { shopId: string | null; role: Role }
interface Shop { id: string; name: string }
interface Member { id: string; profileId: string; isOwner: boolean; isYou: boolean; viaAdmin: boolean; name: string | null; email: string; grants: Grant[] }
interface Invite { id: string; email: string; grants: Grant[]; expiresAt: string }
interface Team { members: Member[]; invites: Invite[]; shops: Shop[] }

const ROLE_WORD: Record<Role, string> = { MANAGER: 'Manager', PACKER: 'Packer' }
const ROLE_HINT: Record<Role, string> = {
  MANAGER: 'Sees orders, products and the sync log, and edits shop details.',
  PACKER: 'Sees orders only.',
}
const describe = (grants: Grant[], shops: Shop[]) =>
  grants.length === 0 ? 'No shop access'
    : grants.map(g => `${ROLE_WORD[g.role]} of ${g.shopId === null ? 'all shops' : shops.find(s => s.id === g.shopId)?.name ?? 'a removed shop'}`).join(', ')

const selectClass = 'min-h-11 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 cursor-pointer focus:border-primary focus:outline-2 focus:outline-primary/20'

/** Pick one role for every shop, or a role shop by shop. */
function GrantsEditor({ shops, value, onChange }: { shops: Shop[]; value: Grant[]; onChange: (g: Grant[]) => void }) {
  const all = value.find(g => g.shopId === null)
  const mode = all || shops.length <= 1 ? 'all' : 'each'
  const roleFor = (shopId: string) => value.find(g => g.shopId === shopId)?.role ?? ''
  const setShop = (shopId: string, role: string) =>
    onChange([...value.filter(g => g.shopId !== null && g.shopId !== shopId), ...(role ? [{ shopId, role: role as Role }] : [])])

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-bold text-slate-800">Access</legend>
      {shops.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {([['all', 'Same role in all shops'], ['each', 'Choose shop by shop']] as const).map(([m, label]) => (
            <button key={m} type="button" aria-pressed={mode === m}
              onClick={() => onChange(m === 'all' ? [{ shopId: null, role: all?.role ?? 'PACKER' }] : [])}
              className={`min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${mode === m ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {mode === 'all' ? (
        <div className="space-y-2">
          {(['PACKER', 'MANAGER'] as Role[]).map(role => {
            const checked = (all?.role ?? value[0]?.role) === role
            return (
              <label key={role} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors duration-200 ${checked ? 'border-primary bg-primary-bg' : 'border-slate-200 hover:border-slate-300'}`}>
                <input type="radio" name="role-all" className="mt-1 w-4 h-4 accent-[var(--color-primary)]" checked={checked}
                  onChange={() => onChange([{ shopId: null, role }])} />
                <span><span className="block text-sm font-bold text-slate-900">{ROLE_WORD[role]}</span><span className="block text-sm text-slate-600">{ROLE_HINT[role]}</span></span>
              </label>
            )
          })}
          {shops.length > 1 && <p className="text-sm text-slate-500">Covers shops you add later too.</p>}
        </div>
      ) : (
        <ul className="space-y-2">
          {shops.map(s => (
            <li key={s.id} className="flex items-center justify-between gap-3">
              <label htmlFor={`grant-${s.id}`} className="min-w-0 text-sm font-semibold text-slate-900 break-words">{s.name}</label>
              <select id={`grant-${s.id}`} value={roleFor(s.id)} onChange={e => setShop(s.id, e.target.value)} className={selectClass}>
                <option value="">No access</option>
                <option value="PACKER">Packer</option>
                <option value="MANAGER">Manager</option>
              </select>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}

function InviteForm({ shops, onDone, onCancel }: { shops: Shop[]; onDone: (email: string) => void; onCancel: () => void }) {
  const [email, setEmail] = useState('')
  const [grants, setGrants] = useState<Grant[]>([{ shopId: null, role: 'PACKER' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!grants.length) return setError('Choose a role for at least one shop')
    setBusy(true); setError(null)
    try {
      await api('/api/vendor/team/invites', { method: 'POST', body: { email, grants } })
      onDone(email.trim())
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <Field id="invite-email" label="Email" type="email" inputMode="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required
        hint="They get a link that works for 7 days, and only for this address." />
      <GrantsEditor shops={shops} value={grants} onChange={setGrants} />
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onCancel}>Cancel</Button>
        <Button type="submit" busy={busy} icon={Mail}>Send invite</Button>
      </div>
    </form>
  )
}

function MemberForm({ member, shops, onDone, onCancel }: { member: Member; shops: Shop[]; onDone: (message: string) => void; onCancel: () => void }) {
  const [grants, setGrants] = useState<Grant[]>(member.grants)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const who = member.name || member.email

  async function run(key: string, call: () => Promise<unknown>, message: string) {
    setBusy(key); setError(null)
    try { await call(); onDone(message) } catch (err) { setError((err as Error).message) } finally { setBusy(null) }
  }
  const patch = (body: unknown) => api(`/api/vendor/team/members/${member.id}`, { method: 'PATCH', body })

  return (
    <div className="space-y-5">
      {member.isOwner ? (
        <p className="text-sm text-slate-700">{who} is an owner: full access to every shop, the team and this account.</p>
      ) : (
        <>
          <GrantsEditor shops={shops} value={grants} onChange={setGrants} />
          <div className="flex justify-end">
            <Button busy={busy === 'grants'} disabled={!grants.length} onClick={() => run('grants', () => patch({ grants }), `Updated ${who}'s access.`)}>Save access</Button>
          </div>
        </>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-2">
        {member.isOwner
          ? <Button variant="quiet" busy={busy === 'owner'} onClick={() => run('owner', () => patch({ isOwner: false }), `${who} is no longer an owner. Give them a role to restore shop access.`)}>Remove owner rights</Button>
          : <Button variant="quiet" icon={Crown} busy={busy === 'owner'} onClick={() => run('owner', () => patch({ isOwner: true }), `${who} is now an owner.`)}>Make owner</Button>}
        <Button variant="danger" icon={Trash2} busy={busy === 'remove'}
          onClick={() => run('remove', () => api(`/api/vendor/team/members/${member.id}`, { method: 'DELETE' }), `Removed ${who} from the team.`)}>
          Remove from team
        </Button>
        <Button variant="quiet" className="ml-auto" onClick={onCancel}>Close</Button>
      </div>
    </div>
  )
}

export default function TeamBoard() {
  const { data, error, reload } = useLoad<Team>('/api/vendor/team')
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function cancelInvite(invite: Invite) {
    setBusy(invite.id); setFailed(null)
    try {
      await api(`/api/vendor/team/invites/${invite.id}`, { method: 'DELETE' })
      setDone(`Cancelled the invite to ${invite.email}.`)
      reload()
    } catch (e) { setFailed((e as Error).message) } finally { setBusy(null) }
  }

  return (
    <div className="p-4 md:p-8 max-w-3xl space-y-6">
      <PageHeader title="Team" sub="People who can sign in to this account. Each gets their own login and a role per shop."
        action={data ? <Button icon={UserPlus} onClick={() => { setDone(null); setInviting(true) }}>Invite someone</Button> : undefined} />

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {failed && <ErrorNote>{failed}</ErrorNote>}
      {done && <OkNote>{done}</OkNote>}
      {!data && !error && <Loading rows={3} />}

      {data && (
        <>
          <section className={card} aria-labelledby="members-h">
            <h2 id="members-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Members</h2>
            <ul className="mt-3 divide-y divide-slate-100">
              {data.members.map(m => (
                <li key={m.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 break-words">{m.name || m.email}</span>
                      {m.isYou && <span className="text-sm text-slate-500">You</span>}
                      {m.isOwner && <Pill tone="info" icon={Crown}>Owner</Pill>}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600 break-words">
                      {m.name ? `${m.email}. ` : ''}{m.viaAdmin ? 'Platform admin' : m.isOwner ? 'Full access' : describe(m.grants, data.shops)}
                    </p>
                  </div>
                  {!m.viaAdmin && !m.isYou && <Button variant="quiet" onClick={() => { setDone(null); setEditing(m) }}>Change</Button>}
                </li>
              ))}
            </ul>
          </section>

          {data.invites.length > 0 && (
            <section className={card} aria-labelledby="invites-h">
              <h2 id="invites-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Waiting to accept</h2>
              <ul className="mt-3 divide-y divide-slate-100">
                {data.invites.map(i => (
                  <li key={i.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-bold text-slate-900 break-all">{i.email}</p>
                      <p className="mt-0.5 text-sm text-slate-600">{describe(i.grants, data.shops)}. Link works until {when(i.expiresAt)}.</p>
                    </div>
                    <Button variant="quiet" busy={busy === i.id} onClick={() => cancelInvite(i)}>Cancel invite</Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Dialog title="Invite someone" open={inviting} onClose={() => setInviting(false)}>
            <InviteForm shops={data.shops} onCancel={() => setInviting(false)}
              onDone={email => { setInviting(false); setDone(`Invite sent to ${email}.`); reload() }} />
          </Dialog>
          <Dialog title={editing ? editing.name || editing.email : ''} open={editing !== null} onClose={() => setEditing(null)}>
            {editing && <MemberForm key={editing.id} member={editing} shops={data.shops} onCancel={() => setEditing(null)}
              onDone={message => { setEditing(null); setDone(message); reload() }} />}
          </Dialog>
        </>
      )}
    </div>
  )
}
