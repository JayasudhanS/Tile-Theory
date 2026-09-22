import { useEffect, useState, useCallback } from 'react'
import { api } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { useAuthStore } from '../../store/useAuthStore'
import { useToastStore } from '../../store/useToastStore'
import './AdminScreens.css'

/*
  Staff accounts.

  Two rules shape everything here:

  · NOTHING SECRET IS EVER SHOWN. There is no password to reveal — the database
    holds a scrypt hash and nothing can read one back out. "Reset password"
    issues a one-time link; it never displays or sets a credential.

  · THE SERVER IS AUTHORITATIVE. The last-admin guard, the duplicate-email
    check and every permission live in the API. This screen mirrors them so the
    UI is honest, but it never assumes a check here is the one that matters.

  People ask to join from the sign-in sheet; their request waits at the top of
  this screen until an admin approves it — as a User or as an Admin — or
  declines it with a reason. Every change to an account asks why, and the
  answer is kept in Activity.
*/

/* The database calls a showroom account an "owner"; people call it a User. */
export const roleLabel = (role: string) => (role === 'admin' ? 'Admin' : 'User')

type User = {
  id: string
  email: string
  name: string
  role: 'owner' | 'admin'
  status?: 'active' | 'pending'
  disabledAt: string | null
  lastLoginAt: string | null
  createdAt: string
}

type Filter = 'all' | 'admin' | 'owner' | 'disabled'

export function AdminUsers() {
  const me = useAuthStore((s) => s.user)
  const push = useToastStore((s) => s.push)

  const [users, setUsers] = useState<User[] | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [inviting, setInviting] = useState(false)
  const [selected, setSelected] = useState<User | null>(null)

  const load = useCallback(async () => {
    const res = await api<User[]>('/api/auth/users')
    if (res.ok) setUsers(res.data)
    else { setUsers([]); push(res.error) }
  }, [push])

  useEffect(() => { void load() }, [load])

  /* Keep the open drawer in step with the list it came from. */
  useEffect(() => {
    if (!selected || !users) return
    const fresh = users.find((u) => u.id === selected.id)
    if (!fresh) setSelected(null)
    else if (fresh !== selected) setSelected(fresh)
  }, [users, selected])

  const requests = (users ?? []).filter((u) => u.status === 'pending')
  const accounts = (users ?? []).filter((u) => u.status !== 'pending')

  const q = query.trim().toLowerCase()
  const shown = accounts.filter((u) => {
    if (q && !`${u.name} ${u.email}`.toLowerCase().includes(q)) return false
    if (filter === 'admin') return u.role === 'admin'
    if (filter === 'owner') return u.role === 'owner'
    if (filter === 'disabled') return Boolean(u.disabledAt)
    return true
  })

  const activeAdmins = accounts.filter((u) => u.role === 'admin' && !u.disabledAt).length

  const [deciding, setDeciding] = useState<string | null>(null)
  async function approve(u: User, role: 'owner' | 'admin') {
    setDeciding(u.id)
    const res = await api(`/api/auth/users/${u.id}/approve`, { method: 'POST', body: { role } })
    setDeciding(null)
    if (!res.ok) { push(res.error); return }
    push(`${u.name} can now sign in as ${role === 'admin' ? 'an Admin' : 'a User'}`)
    await load()
  }
  async function decline(u: User) {
    const reason = await askReason({
      verb: 'decline', what: `${u.name}'s request`, confirm: 'Decline request', danger: true,
      detail: 'Their request is removed. They can ask again.',
    })
    if (!reason) return
    setDeciding(u.id)
    const res = await api(`/api/auth/users/${u.id}/decline`, { method: 'POST', reason })
    setDeciding(null)
    if (!res.ok) { push(res.error); return }
    push(`${u.name}'s request declined`)
    await load()
  }

  return (
    <div className="ascr">
      <header className="ascr__head">
        <div>
          <span className="ascr__kicker">Admin</span>
          <h1 className="ascr__title">Users</h1>
        </div>
        <button className="ascr__primary" onClick={() => setInviting(true)}>+ New user</button>
      </header>

      {requests.length > 0 && (
        <section className="ureq" aria-label="Requests to join">
          <h2 className="ureq__title">
            Waiting for approval <span>{requests.length}</span>
          </h2>
          {requests.map((u) => (
            <article key={u.id} className="ureq__row">
              <span className="utab__avatar">{u.name.slice(0, 1).toUpperCase()}</span>
              <span className="utab__names">
                <strong>{u.name}</strong>
                <small>{u.email} · asked {ago(u.createdAt)?.toLowerCase()}</small>
              </span>
              <span className="ureq__acts">
                <button className="ureq__ok" disabled={deciding === u.id} onClick={() => void approve(u, 'owner')}>
                  Approve as User
                </button>
                <button disabled={deciding === u.id} onClick={() => void approve(u, 'admin')}>
                  Approve as Admin
                </button>
                <button className="ureq__no" disabled={deciding === u.id} onClick={() => void decline(u)}>
                  Decline
                </button>
              </span>
            </article>
          ))}
        </section>
      )}

      <div className="ascr__controls">
        <input name="user-search" autoComplete="off"
          className="ascr__search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or email"
          aria-label="Search users"
        />
        <div className="ascr__seg" role="group" aria-label="Filter users">
          {([['all', 'All'], ['admin', 'Admins'], ['owner', 'Users'], ['disabled', 'Disabled']] as const)
            .map(([key, label]) => (
              <button key={key} className={`ascr__segbtn ${filter === key ? 'is-on' : ''}`}
                onClick={() => setFilter(key)} aria-pressed={filter === key}>{label}</button>
            ))}
        </div>
      </div>

      {users === null ? (
        <div className="ascr__skeleton">{[0, 1, 2, 3].map((i) => <span key={i} />)}</div>
      ) : shown.length === 0 ? (
        <p className="ascr__empty">
          {q ? `No user matches “${query}”.`
            : filter !== 'all' ? 'No accounts in this group.'
              : 'No accounts yet. Create the first one to get started.'}
        </p>
      ) : (
        <div className="utab" role="table" aria-label="Users">
          <div className="utab__head" role="row">
            <span role="columnheader">Name</span>
            <span role="columnheader">Role</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Last active</span>
            <span role="columnheader" className="utab__sr">Open</span>
          </div>
          {shown.map((u) => (
            <button key={u.id} className="utab__row" role="row" onClick={() => setSelected(u)}>
              <span className="utab__who" role="cell">
                <span className="utab__avatar">{u.name.slice(0, 1).toUpperCase()}</span>
                <span className="utab__names">
                  <strong>{u.name}{u.id === me?.id && <em> · you</em>}</strong>
                  <small>{u.email}</small>
                </span>
              </span>
              <span role="cell">
                <span className={`upill upill--${u.role}`}>{roleLabel(u.role)}</span>
              </span>
              <span role="cell">
                <span className={`ustat ${u.disabledAt ? 'is-off' : 'is-on'}`}>
                  {u.disabledAt ? 'Disabled' : 'Active'}
                </span>
              </span>
              <span className="utab__when" role="cell">{ago(u.lastLoginAt) ?? 'Never signed in'}</span>
              <span className="utab__chev" role="cell" aria-hidden>›</span>
            </button>
          ))}
        </div>
      )}

      {inviting && (
        <InviteDrawer onClose={() => setInviting(false)} onDone={() => { setInviting(false); void load() }} />
      )}
      {selected && (
        <UserDrawer
          user={selected}
          isMe={selected.id === me?.id}
          lastAdmin={selected.role === 'admin' && !selected.disabledAt && activeAdmins <= 1}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  )
}

/* ------------------------------------------------------------- invitation */

function InviteDrawer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const push = useToastStore((s) => s.push)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'owner' | 'admin'>('owner')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<
    {
      user: { name: string; email: string; role: string }
      delivered: boolean
      /* Which mail driver handled it — "console" means none is configured, any
         other name means one is and it refused. Different words, different fix. */
      driver: string
      setupLink: string | null
    } | null
  >(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    const res = await api<typeof result>('/api/auth/users/invite', {
      method: 'POST',
      body: { name: name.trim(), email: email.trim().toLowerCase(), role },
    })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    setResult(res.data)
    push('Account created')
  }

  return (
    <Drawer title={result ? 'Account created' : 'New user'} onClose={result ? onDone : onClose}>
      {result ? (
        <div className="adrw__done">
          <p className="adrw__doneline"><strong>{result.user.name}</strong></p>
          <p className="adrw__doneline">{result.user.email}</p>
          <span className={`upill upill--${result.user.role}`}>
            {roleLabel(result.user.role)}
          </span>

          {result.delivered ? (
            <p className="adrw__note">An invitation email is on its way.</p>
          ) : (
            <>
              {/*
                Nothing was sent, and the UI says exactly that rather than
                claiming an invitation is on its way. WHY it wasn't sent decides
                the next step, so the two cases are worded apart: with no
                provider there is nothing to investigate and relaying the link is
                simply how this works, whereas a configured provider that
                refused is a fault with a cause waiting in the log.
              */}
              <p className="adrw__note">
                {result.driver === 'console'
                  ? 'No email provider is configured, so nothing has been sent.'
                  : 'The email could not be sent — the reason is in the server log and in your Resend dashboard.'}
                {' '}Copy this one-time setup link and give it to them directly.
                It expires in seven days and works once.
              </p>
              <div className="adrw__link">
                <code>{result.setupLink}</code>
                <button onClick={() => {
                  void navigator.clipboard?.writeText(result.setupLink ?? '')
                  push('Setup link copied')
                }}>Copy</button>
              </div>
            </>
          )}
          <button className="adrw__primary" onClick={onDone}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit} className="adrw__form">
          <label className="adrw__field">
            <span>Full name</span>
            <input name="invite-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
              maxLength={120} required autoFocus />
          </label>
          <label className="adrw__field">
            <span>Email</span>
            <input name="invite-email" autoComplete="off" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              maxLength={200} required placeholder="them@company.com" />
          </label>

          <fieldset className="adrw__roles">
            <legend>Role</legend>
            <label className={`adrw__role ${role === 'owner' ? 'is-on' : ''}`}>
              <input type="radio" name="role" checked={role === 'owner'}
                onChange={() => setRole('owner')} />
              <strong>User</strong>
              <small>Presents to clients, makes Free Style boards and shares.</small>
            </label>
            <label className={`adrw__role ${role === 'admin' ? 'is-on' : ''}`}>
              <input type="radio" name="role" checked={role === 'admin'}
                onChange={() => setRole('admin')} />
              <strong>Admin</strong>
              <small>Everything a User can do, plus tiles, mockups, moodboards and accounts.</small>
            </label>
          </fieldset>

          <p className="adrw__note">
            No password is set here. They choose their own through a one-time
            setup link, so no credential is ever passed along by hand.
          </p>

          {error && <div className="adrw__error" role="alert">{error}</div>}

          <button className="adrw__primary" type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create account'}
          </button>
        </form>
      )}
    </Drawer>
  )
}

/* ------------------------------------------------------------- user drawer */

function UserDrawer({ user, isMe, lastAdmin, onClose, onChanged }: {
  user: User
  isMe: boolean
  lastAdmin: boolean
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const push = useToastStore((s) => s.push)
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [role, setRole] = useState(user.role)
  const [error, setError] = useState<string | null>(null)
  /* Set only when the mail did NOT go out — the server withholds the link once
     a provider is carrying it. The driver comes with it so the note below can
     say whether there was no provider or whether one refused. */
  const [resetLink, setResetLink] = useState<string | null>(null)
  const [resetDriver, setResetDriver] = useState<string>('console')

  useEffect(() => { setName(user.name); setEmail(user.email); setRole(user.role) }, [user])

  const run = async (label: string, fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label); setError(null)
    const res = await fn()
    setBusy(null)
    if (!res.ok) { setError(res.error ?? 'That did not work.'); return false }
    await onChanged()
    return true
  }

  const patch = (body: Record<string, unknown>, reason: string) =>
    api(`/api/auth/users/${user.id}`, { method: 'PATCH', body, reason })

  const ask = (verb: string, confirm: string, quick: string[], detail?: string, danger = false) =>
    askReason({ verb, what: user.name, confirm, quick, detail, danger })

  async function disable() {
    const reason = await ask('disable', 'Disable account', ['Left the company', 'On long leave', 'Device lost'],
      'They are signed out everywhere. Their boards and shares are kept.', true)
    if (!reason) return
    await run('disable', async () => {
      const res = await patch({ disabled: true }, reason)
      if (res.ok) push('Account disabled')
      return { ok: res.ok, error: res.ok ? undefined : res.error }
    })
  }

  async function enable() {
    const reason = await ask('enable', 'Enable account', ['Back at work', 'Disabled by mistake'])
    if (!reason) return
    await run('enable', async () => {
      const res = await patch({ disabled: false }, reason)
      if (res.ok) push('Account enabled')
      return { ok: res.ok, error: res.ok ? undefined : res.error }
    })
  }

  async function remove() {
    const reason = await ask('delete', 'Delete account', ['Left the company', 'Duplicate account', 'Made by mistake'],
      'This cannot be undone. To only stop them signing in, disable the account instead.', true)
    if (!reason) return
    const ok = await run('delete', async () => {
      const res = await api(`/api/auth/users/${user.id}`, { method: 'DELETE', reason })
      if (res.ok) push('Account deleted')
      return { ok: res.ok, error: res.ok ? undefined : res.error }
    })
    if (ok) onClose()
  }

  async function resetPassword() {
    const reason = await ask('reset the password of', 'Send reset',
      ['Forgot their password', 'Password may be known to others', 'New device'],
      'They choose a new one through a one-time link, and are signed out everywhere.')
    if (!reason) return
    setBusy('reset')
    const res = await api<{ delivered: boolean; driver: string; resetLink: string | null }>(
      `/api/auth/users/${user.id}/reset-password`, { method: 'POST', reason },
    )
    setBusy(null)
    if (!res.ok) { setError(res.error); return }
    setResetLink(res.data.resetLink)
    setResetDriver(res.data.driver)
    push(res.data.delivered ? 'Reset email sent' : 'Reset link created')
    await onChanged()
  }

  return (
    <Drawer title="User" onClose={onClose}>
      <div className="adrw__id">
        <span className="adrw__avatar">{user.name.slice(0, 1).toUpperCase()}</span>
        <div>
          <h3>{user.name}</h3>
          <p>{user.email}</p>
        </div>
      </div>

      {lastAdmin && (
        <p className="adrw__guard">
          This is the only enabled administrator. Tile Theory must always have one, so
          this account cannot be demoted, disabled or deleted.
        </p>
      )}

      {editing ? (
        <form className="adrw__form" onSubmit={async (e) => {
          e.preventDefault()
          const body = { name: name.trim(), email: email.trim().toLowerCase(), role }
          if (body.name === user.name && body.email === user.email && body.role === user.role) {
            setEditing(false); return
          }
          const reason = await ask('edit', 'Save changes', ['Name spelled wrong', 'New role', 'New username'])
          if (!reason) return
          const ok = await run('save', async () => {
            const res = await patch(body, reason)
            return { ok: res.ok, error: res.ok ? undefined : res.error }
          })
          if (ok) { setEditing(false); push('User updated') }
        }}>
          <label className="adrw__field">
            <span>Full name</span>
            <input name="edit-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
          </label>
          {/* An account signs in with a username OR an address, so this cannot
              be type="email" — that would refuse to submit a username. */}
          <label className="adrw__field">
            <span>Username</span>
            <input name="edit-username" autoComplete="off" type="text" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} required />
          </label>
          <label className="adrw__field">
            <span>Role</span>
            <select name="edit-role" autoComplete="off" value={role} onChange={(e) => setRole(e.target.value as 'owner' | 'admin')}
              disabled={lastAdmin}>
              <option value="owner">User</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          {error && <div className="adrw__error" role="alert">{error}</div>}
          <div className="adrw__row">
            <button className="adrw__primary" type="submit" disabled={busy === 'save'}>
              {busy === 'save' ? 'Saving…' : 'Save changes'}
            </button>
            <button className="adrw__ghost" type="button" onClick={() => { setEditing(false); setError(null) }}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <dl className="adrw__facts">
            <div><dt>Role</dt><dd><span className={`upill upill--${user.role}`}>{roleLabel(user.role)}</span></dd></div>
            <div><dt>Status</dt><dd><span className={`ustat ${user.disabledAt ? 'is-off' : 'is-on'}`}>{user.disabledAt ? 'Disabled' : 'Active'}</span></dd></div>
            <div><dt>Last active</dt><dd>{ago(user.lastLoginAt) ?? 'Never signed in'}</dd></div>
            <div><dt>Created</dt><dd>{fmtDate(user.createdAt)}</dd></div>
          </dl>

          {error && <div className="adrw__error" role="alert">{error}</div>}

          {resetLink && (
            <div className="adrw__linkbox">
              <p className="adrw__note">
                {resetDriver === 'console'
                  ? 'No email provider is configured, so nothing was sent.'
                  : 'The email could not be sent — the reason is in the server log and in your Resend dashboard.'}
                {' '}Give them this one-time link — it expires in an hour. Their
                sessions have been signed out.
              </p>
              <div className="adrw__link">
                <code>{resetLink}</code>
                <button onClick={() => { void navigator.clipboard?.writeText(resetLink); push('Reset link copied') }}>Copy</button>
              </div>
            </div>
          )}

          <div className="adrw__actions">
            <button onClick={() => setEditing(true)}>Edit user</button>

            <button onClick={() => void resetPassword()} disabled={busy !== null}>
              {busy === 'reset' ? 'Working…' : 'Reset password'}
            </button>

            <button onClick={() => run('revoke', async () => {
              const res = await api(`/api/auth/users/${user.id}/revoke-sessions`, { method: 'POST' })
              if (res.ok) push('Signed out of every device')
              return { ok: res.ok, error: res.ok ? undefined : res.error }
            })} disabled={busy !== null}>
              {busy === 'revoke' ? 'Working…' : 'Sign out all devices'}
            </button>

            {user.disabledAt ? (
              <button onClick={() => void enable()} disabled={busy !== null}>
                {busy === 'enable' ? 'Working…' : 'Enable account'}
              </button>
            ) : (
              <button className="is-danger" onClick={() => void disable()}
                disabled={busy !== null || lastAdmin || isMe}>
                Disable account
              </button>
            )}

            <button className="is-danger" onClick={() => void remove()}
              disabled={busy !== null || lastAdmin || isMe}>
              Delete account
            </button>
          </div>

          {isMe && (
            <p className="adrw__note">
              This is the account you are signed in with, so it cannot be
              disabled or deleted from here.
            </p>
          )}
        </>
      )}

    </Drawer>
  )
}

/* ---------------------------------------------------------------- pieces */

export function Drawer({ title, onClose, children }: {
  title: string; onClose: () => void; children: React.ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="adrw__scrim" onClick={onClose} />
      <aside className="adrw" role="dialog" aria-label={title}>
        <header className="adrw__head">
          <h2>{title}</h2>
          <button className="adrw__close" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        <div className="adrw__body scroll">{children}</div>
      </aside>
    </>
  )
}

/* ---------------------------------------------------------------- format */

export function ago(iso: string | null): string | null {
  if (!iso) return null
  const ms = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  const days = Math.floor(hrs / 24)
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`
  return fmtDate(iso)
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
