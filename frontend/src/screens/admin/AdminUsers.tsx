import { useEffect, useRef, useState, useCallback } from 'react'
import { api } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { useAuthStore } from '../../store/useAuthStore'
import { useToastStore } from '../../store/useToastStore'
import { roleLabel, ROLE_LINES, type Role } from '../../data/roles'
import { LoadFailed } from './AdminPage'
import { useDialogFocus } from './useDialogFocus'
import './AdminScreens.css'

/*
  LOGINS. Nobody uses Tile Theory without one, and only an Admin makes them:
  a name, a username, a password and a role — Admin or Sales person. The
  Admin hands the username and password over; there is no sign-up, no request
  queue and no email. A forgotten password is set again here.

  The server is authoritative: the last-admin guard, the duplicate-username
  check and every permission live in the API, and passwords are stored only as
  hashes. Changing or removing a login asks why, and Activity keeps the answer.
*/

export { roleLabel }

type User = {
  id: string
  email: string
  name: string
  phone?: string
  role: 'owner' | 'admin'
  disabledAt: string | null
  lastLoginAt: string | null
  createdAt: string
}

type Filter = 'all' | 'admin' | 'owner' | 'disabled'

export function AdminUsers() {
  const me = useAuthStore((s) => s.user)

  const [users, setUsers] = useState<User[] | null>(null)
  /* Why the list could not be read — shown as that, never as "no logins". */
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<User | null>(null)

  const load = useCallback(async () => {
    const res = await api<User[]>('/api/auth/users')
    if (res.ok) { setUsers(res.data); setLoadError(null) }
    else setLoadError(res.error)
  }, [])

  useEffect(() => { void load() }, [load])

  /* Keep the open dialog in step with the list it came from. */
  useEffect(() => {
    if (!selected || !users) return
    const fresh = users.find((u) => u.id === selected.id)
    if (!fresh) setSelected(null)
    else if (fresh !== selected) setSelected(fresh)
  }, [users, selected])

  const accounts = users ?? []

  const q = query.trim().toLowerCase()
  const shown = accounts.filter((u) => {
    if (q && !`${u.name} ${u.email}`.toLowerCase().includes(q)) return false
    if (filter === 'admin') return u.role === 'admin'
    if (filter === 'owner') return u.role === 'owner'
    if (filter === 'disabled') return Boolean(u.disabledAt)
    return true
  })

  const activeAdmins = accounts.filter((u) => u.role === 'admin' && !u.disabledAt).length

  return (
    <div className="ascr">
      <header className="ascr__head">
        <div>
          <span className="ascr__kicker">Admin</span>
          <h1 className="ascr__title">Users</h1>
          <p className="ascr__lede">Every login is made here. Give the person their username and password.</p>
        </div>
        <button className="ascr__primary" onClick={() => setCreating(true)}>+ New login</button>
      </header>

      <div className="ascr__controls">
        <input name="user-search" autoComplete="off"
          className="ascr__search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or username"
          aria-label="Search users"
        />
        <div className="ascr__seg" role="group" aria-label="Filter users">
          {([['all', 'All'], ['admin', 'Admins'], ['owner', 'Sales people'], ['disabled', 'Disabled']] as const)
            .map(([key, label]) => (
              <button key={key} className={`ascr__segbtn ${filter === key ? 'is-on' : ''}`}
                onClick={() => setFilter(key)} aria-pressed={filter === key}>{label}</button>
            ))}
        </div>
      </div>

      {users !== null && loadError && (
        <p className="ascr__warn">Could not refresh the list — {loadError} What you see may be out of date.</p>
      )}
      {users === null && loadError ? (
        <LoadFailed what="the users" error={loadError} onRetry={() => void load()} />
      ) : users === null ? (
        <div className="ascr__skeleton">{[0, 1, 2, 3].map((i) => <span key={i} />)}</div>
      ) : shown.length === 0 ? (
        <p className="ascr__empty">
          {q ? `No user matches “${query}”.`
            : filter !== 'all' ? 'No accounts in this group.'
              : 'No logins yet. Make the first one to get started.'}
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

      {creating && (
        <NewLoginDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); void load() }} />
      )}
      {selected && (
        <UserDialog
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

/* -------------------------------------------------------------- new login */

function RolePicker({ role, onChange, disabled }: { role: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <fieldset className="adrw__roles" disabled={disabled}>
      <legend>Role</legend>
      {(['owner', 'admin'] as const).map((r) => (
        <label key={r} className={`adrw__role ${role === r ? 'is-on' : ''}`}>
          <input type="radio" name="role" checked={role === r} onChange={() => onChange(r)} />
          <strong>{roleLabel(r)}</strong>
          <small>{ROLE_LINES[r]}</small>
        </label>
      ))}
    </fieldset>
  )
}

function PasswordField({ value, onChange, label = 'Password', name }: {
  value: string; onChange: (v: string) => void; label?: string; name: string
}) {
  const [show, setShow] = useState(false)
  return (
    <label className="adrw__field">
      <span>{label}</span>
      <div className="adrw__pw">
        <input name={name} autoComplete="new-password" type={show ? 'text' : 'password'} value={value}
          onChange={(e) => onChange(e.target.value)} minLength={10} maxLength={200} required />
        <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {value.length > 0 && value.length < 10 && (
        <small className="adrw__hint">At least 10 characters — a short phrase is easiest to hand over.</small>
      )}
    </label>
  )
}

function NewLoginDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const push = useToastStore((s) => s.push)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('owner')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    const res = await api<User>('/api/auth/users', {
      method: 'POST',
      body: { name: name.trim(), email: username.trim().toLowerCase(), password, role, ...(phone.trim() ? { phone: phone.trim() } : {}) },
      passwordInBody: true,
    })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    push(`${res.data.name} can now sign in as ${roleLabel(res.data.role).toLowerCase() === 'admin' ? 'an Admin' : 'a Sales person'}`)
    onDone()
  }

  return (
    <Dialog title="New login" onClose={onClose}>
      <form onSubmit={submit} className="adrw__form">
        <label className="adrw__field">
          <span>Full name</span>
          <input name="new-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
            maxLength={120} required autoFocus />
        </label>
        <label className="adrw__field">
          <span>Phone number <em>printed on the PDFs they share</em></span>
          <input name="new-phone" autoComplete="off" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
            maxLength={24} placeholder="e.g. +91 98765 43210" />
        </label>
        <label className="adrw__field">
          <span>Username</span>
          <input name="new-username" autoComplete="off" autoCapitalize="none" spellCheck={false} value={username}
            onChange={(e) => setUsername(e.target.value)} maxLength={200} required placeholder="e.g. priya" />
        </label>
        <PasswordField name="new-password" value={password} onChange={setPassword} />
        <RolePicker role={role} onChange={setRole} />

        <p className="adrw__note">
          Give them the username and password yourself. They can change the
          password later under My account &amp; security.
        </p>

        {error && <div className="adrw__error" role="alert">{error}</div>}

        <button className="adrw__primary" type="submit" disabled={busy || password.length < 10}>
          {busy ? 'Creating…' : 'Create login'}
        </button>
      </form>
    </Dialog>
  )
}

/* ------------------------------------------------------------- user dialog */

function UserDialog({ user, isMe, lastAdmin, onClose, onChanged }: {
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
  const [phone, setPhone] = useState(user.phone ?? '')
  const [role, setRole] = useState(user.role)
  const [error, setError] = useState<string | null>(null)
  const [settingPassword, setSettingPassword] = useState(false)
  const [newPassword, setNewPassword] = useState('')

  useEffect(() => { setName(user.name); setEmail(user.email); setPhone(user.phone ?? ''); setRole(user.role) }, [user])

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

  async function setPassword(e: React.FormEvent) {
    e.preventDefault()
    const reason = await ask('set a new password for', 'Set password',
      ['Forgot their password', 'Password may be known to others', 'New device'],
      'They are signed out everywhere and sign in again with the new one.')
    if (!reason) return
    const ok = await run('password', async () => {
      const res = await api(`/api/auth/users/${user.id}`, { method: 'PATCH', body: { password: newPassword }, reason, passwordInBody: true })
      return { ok: res.ok, error: res.ok ? undefined : res.error }
    })
    if (ok) { setSettingPassword(false); setNewPassword(''); push('New password set — give it to them') }
  }

  return (
    <Dialog title="User" onClose={onClose}>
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
          const body = { name: name.trim(), email: email.trim().toLowerCase(), role, phone: phone.trim() }
          if (body.name === user.name && body.email === user.email && body.role === user.role && body.phone === (user.phone ?? '')) {
            setEditing(false); return
          }
          const reason = await ask('edit', 'Save changes', ['Name spelled wrong', 'New role', 'New username', 'New phone number'])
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
          <label className="adrw__field">
            <span>Phone number <em>printed on the PDFs they share</em></span>
            <input name="edit-phone" autoComplete="off" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={24} placeholder="e.g. +91 98765 43210" />
          </label>
          {/* An account signs in with a username OR an address, so this cannot
              be type="email" — that would refuse to submit a username. */}
          <label className="adrw__field">
            <span>Username</span>
            <input name="edit-username" autoComplete="off" type="text" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} required />
          </label>
          <RolePicker role={role} onChange={setRole} disabled={lastAdmin} />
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

          {settingPassword && (
            <form className="adrw__form adrw__pwform" onSubmit={setPassword}>
              <PasswordField name="set-password" label="New password" value={newPassword} onChange={setNewPassword} />
              <div className="adrw__row">
                <button className="adrw__primary" type="submit" disabled={busy !== null || newPassword.length < 10}>
                  {busy === 'password' ? 'Saving…' : 'Set password'}
                </button>
                <button className="adrw__ghost" type="button" onClick={() => { setSettingPassword(false); setNewPassword('') }}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="adrw__actions">
            <button onClick={() => setEditing(true)}>Edit login</button>

            <button onClick={() => { setSettingPassword(true); setError(null) }} disabled={busy !== null || settingPassword}>
              Set a new password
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

    </Dialog>
  )
}

/* ---------------------------------------------------------------- pieces */

/*
  THE ADMIN DIALOG: a card in the middle of the screen over a dimmed page. The
  Users and Catalogue forms all open in it, so every admin task reads the same.

  It behaves like a dialog, not just a box (useDialogFocus): focus moves in,
  Tab stays inside, Escape closes it, and focus goes back to whatever opened
  it. (The CSS class names keep their old `adrw` prefix.)
*/
export function Dialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: React.ReactNode
}) {
  const card = useRef<HTMLElement>(null)
  useDialogFocus(card, onClose)

  return (
    <>
      <div className="adrw__scrim" onClick={onClose} aria-hidden />
      <aside className="adrw" ref={card} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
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
