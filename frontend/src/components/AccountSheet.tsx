import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/useAuthStore'
import { useToastStore } from '../store/useToastStore'
import { repository, refreshCatalogue } from '../data/repository'
import { AccountPane, type Pane } from './AccountTools'
import './AccountSheet.css'

/*
  Sign-in and account status.

  This is NOT a gate. The app is fully usable signed out — the catalogue browses
  from the snapshot, favourites and designs persist locally. Signing in is a
  capability the owner turns on to back their work up to the server and see it
  across iPads (spec: owner drives, offline-first, no client logins).

  It opens from the account chip on Home and closes to exactly where the owner
  was, like every other overlay in HYBRID.
*/

let externalOpen: (() => void) | null = null
/** Lets any screen (the Home account chip) raise the sheet. */
export function openAccountSheet() { externalOpen?.() }

/*
  'signin'  — the ordinary case.
  'forgot'  — asking for a recovery link.
  'sent'    — the deliberately uninformative confirmation.
  'signup'  — asking for an account.
  'asked'   — the request is with the admins.
  'account' — signed in: who am I, and the doors that follow from it.
*/
type Mode = 'signin' | 'signup' | 'asked' | 'forgot' | 'sent' | 'account'

export function AccountSheet() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const {
    user, status, busy, error,
    login, logout, forgotPassword, signup, clearError, deleteAccount, refreshMe,
  } = useAuthStore()
  const push = useToastStore((s) => s.push)

  const [mode, setMode] = useState<Mode>('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  /*
    The account menu the reference carries: Smart Report · Manage Storage ·
    All Data Sync · Logout · Delete Account (REFERENCE.md §9). The first two
    open a pane in place rather than a route, so closing the sheet still leaves
    the owner exactly where they were in the showroom.
  */
  const [pane, setPane] = useState<Pane | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmPassword, setConfirmPassword] = useState('')

  useEffect(() => { externalOpen = () => setOpen(true); return () => { externalOpen = null } }, [])

  /* Never leave a typed password sitting in state behind a closed sheet — and
     never leave the sheet armed on the delete step for whoever opens it next. */
  useEffect(() => {
    if (!open) {
      setPassword(''); setConfirmPassword(''); setShowPassword(false)
      setMode('signin'); setPane(null); setConfirming(false); clearError()
    }
  }, [open, clearError])

  /* Escape closes, like every other overlay in HYBRID. */
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  const go = (next: Mode) => { clearError(); setMode(next) }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await login(email.trim(), password)
    if (ok) {
      push('Signed in — your work now syncs')
      setOpen(false)
    }
  }

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    const outcome = await signup(name, email, password)
    if (outcome === 'signed-in') {
      push('You are the first admin of this showroom')
      setOpen(false)
    } else if (outcome === 'pending') {
      setPassword('')
      setMode('asked')
    }
  }

  /*
    ALL DATA SYNC — the catalogue, then the account.

    refreshMe re-announces the signed-in user, which is what the favourites and
    design stores listen to in order to reconcile with the server. So the two
    calls together are a genuine full pull, not a spinner.
  */
  const syncAll = async () => {
    setSyncing(true)
    const fresh = await refreshCatalogue()
    await refreshMe()
    setSyncing(false)
    push(fresh
      ? `Synced — ${repository.allProducts().length} products, ${repository.allCollections().length} collections`
      : 'Could not reach the server — still showing the catalogue built into the app')
  }

  const submitDelete = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await deleteAccount(confirmPassword)
    if (ok) {
      push('Your account has been deleted. This iPad keeps its own work.')
      setOpen(false)
    }
  }

  const submitForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await forgotPassword(email)
    /* The confirmation is shown whether or not that account exists — saying
       anything more precise would turn this into a way to test which email
       addresses have HYBRID accounts. */
    if (ok) setMode('sent')
  }

  return (
    <>
      <div className="acct__scrim" onClick={() => setOpen(false)} />
      <aside className="acct" role="dialog" aria-label="Account">
        <button className="acct__close" onClick={() => setOpen(false)} aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>

        {status === 'authed' && user && pane ? (
          <AccountPane pane={pane} onBack={() => setPane(null)} />
        ) : status === 'authed' && user && confirming ? (
          /*
            DELETE ACCOUNT — the red item at the foot of the reference's menu.

            It asks for the password rather than for a typed confirmation
            phrase, because the server asks for it too and a second invented
            ritual would only teach the owner to click through rituals. What it
            takes and what it leaves are both stated: the account goes, the work
            on this iPad does not.
          */
          <form className="acct__body" onSubmit={submitDelete}>
            <h2 className="acct__title">Delete this account</h2>
            <p className="acct__lede">
              <strong>{user.email}</strong> will be removed from the Tile Theory
              server along with everything synced to it. Boards
              already on this iPad stay on this iPad. This cannot be undone.
            </p>

            <label className="acct__field">
              <span>Confirm with your password</span>
              <input name="confirm-password"
                type="password"
                autoComplete="current-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoFocus
              />
            </label>

            {error && <p className="acct__error">{error}</p>}

            <button className="acct__danger" type="submit" disabled={busy || confirmPassword.length === 0}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </button>
            <button
              className="acct__signout"
              type="button"
              onClick={() => { setConfirming(false); setConfirmPassword(''); clearError() }}
            >
              Cancel
            </button>
          </form>
        ) : status === 'authed' && user ? (
          <div className="acct__body">
            <div className="acct__avatar">{user.name.slice(0, 1).toUpperCase()}</div>
            <h2 className="acct__name">{user.name}</h2>
            <p className="acct__email">{user.email}</p>
            <span className={`acct__role acct__role--${user.role}`}>
              {user.role === 'admin' ? 'Admin' : 'User'}
            </span>

            <div className="acct__syncnote">
              <span className="acct__dot acct__dot--on" />
              Your favourites and designs are syncing to the server.
            </div>

            <nav className="acct__links">
              <button onClick={() => setPane('report')}>Smart Report</button>
              <button onClick={() => setPane('storage')}>Manage Storage</button>
              <button onClick={syncAll} disabled={syncing}>
                {syncing ? 'Fetching records…' : 'All Data Sync'}
              </button>
              <button onClick={() => { setOpen(false); navigate('/account') }}>
                My account &amp; security
              </button>
              {/* Admin only — an owner must not be shown a door they cannot open. */}
              {user.role === 'admin' && (
                <button onClick={() => { setOpen(false); navigate('/admin') }}>
                  Admin portal
                </button>
              )}
            </nav>

            <button className="acct__signout" onClick={async () => {
              await logout()
              push('Signed out — your work stays on this iPad')
              setOpen(false)
            }}>Sign out</button>

            {/* Last, red, and one step from happening rather than none. */}
            <button className="acct__delete" onClick={() => { clearError(); setConfirming(true) }}>
              Delete account
            </button>
          </div>
        ) : mode === 'signin' ? (
          <form className="acct__body" onSubmit={submit}>
            <div className="acct__brand">H Y B R I D</div>
            <h2 className="acct__title">Sign in</h2>
            <p className="acct__lede">Use the username and password your admin approved.</p>

            {/*
              A USERNAME, and `type="text"` so the browser accepts one.

              `type="email"` refused to submit anything without an @ before the
              request ever left the page, so relaxing the server alone would
              have changed nothing here.
            */}
            <label className="acct__field">
              <span>Username</span>
              <input name="username" type="text" autoComplete="username" value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="your username"
                autoFocus required />
            </label>
            <label className="acct__field">
              <span>Password</span>
              <div className="acct__pwwrap">
                <input name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••" required />
                <button type="button" className="acct__peek"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            <button type="button" className="acct__forgot" onClick={() => go('forgot')}>
              Forgot password?
            </button>

            {error && <div className="acct__error" role="alert">{error}</div>}

            <button className="acct__submit" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>

            <button type="button" className="acct__later" onClick={() => setOpen(false)}>
              Keep working without signing in
            </button>

            <p className="acct__note">
              New here?{' '}
              <button type="button" className="acct__inline" onClick={() => go('signup')}>
                Request access
              </button>
            </p>
          </form>
        ) : null}

        {status !== 'authed' && mode === 'signup' && (
          <form className="acct__body" onSubmit={submitSignup}>
            <div className="acct__brand">H Y B R I D</div>
            <h2 className="acct__title">Request access</h2>
            <p className="acct__lede">
              Choose a username and password. An admin approves new accounts —
              you can sign in as soon as they do.
            </p>

            <label className="acct__field">
              <span>Your name</span>
              <input name="name" value={name} onChange={(e) => setName(e.target.value)}
                autoComplete="name" maxLength={120} autoFocus required />
            </label>
            <label className="acct__field">
              <span>Username</span>
              <input name="username" type="text" autoComplete="username" value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="pick a username" required />
            </label>
            <label className="acct__field">
              <span>Password</span>
              <div className="acct__pwwrap">
                <input name="new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  minLength={10} required />
                <button type="button" className="acct__peek"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            {password.length > 0 && password.length < 10 && (
              <p className="acct__hint">
                Use at least 10 characters — a short phrase beats a short password.
              </p>
            )}

            {error && <div className="acct__error" role="alert">{error}</div>}

            <button className="acct__submit" type="submit"
              disabled={busy || password.length < 10}>
              {busy ? 'Sending…' : 'Send request'}
            </button>

            <button type="button" className="acct__later" onClick={() => go('signin')}>
              I already have an account
            </button>
          </form>
        )}

        {status !== 'authed' && mode === 'asked' && (
          <div className="acct__body">
            <div className="acct__brand">H Y B R I D</div>
            <div className="acct__waiting" aria-hidden>
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
              </svg>
            </div>
            <h2 className="acct__title">Request sent</h2>
            <p className="acct__lede">
              An admin will look at it soon. Once they approve it, sign in
              as <strong>{email.trim().toLowerCase()}</strong> with the password you chose.
            </p>
            <button type="button" className="acct__submit" onClick={() => go('signin')}>
              Back to sign in
            </button>
          </div>
        )}

        {status !== 'authed' && mode === 'forgot' && (
          <form className="acct__body" onSubmit={submitForgot}>
            <div className="acct__brand">H Y B R I D</div>
            <h2 className="acct__title">Reset your password</h2>
            {/*
              Recovery is the one path that still needs a real address, because
              it works by sending a link somewhere. Saying so here is the
              difference between a puzzling rejection and a clear next step.
            */}
            <p className="acct__lede">
              Enter the email address on your Tile Theory account. If you sign in
              with a username rather than an address, an administrator resets
              your password from Admin → Users instead.
            </p>

            <label className="acct__field">
              <span>Email</span>
              <input name="email" type="email" autoComplete="username" value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
                autoFocus required />
            </label>

            {error && <div className="acct__error" role="alert">{error}</div>}

            <button className="acct__submit" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
            <button type="button" className="acct__later" onClick={() => go('signin')}>
              Back to sign in
            </button>
          </form>
        )}

        {status !== 'authed' && mode === 'sent' && (
          <div className="acct__body">
            <div className="acct__brand">H Y B R I D</div>
            <h2 className="acct__title">Check your email</h2>
            <p className="acct__lede">
              If an account exists for that address, instructions to reset the
              password are on their way. The link is valid for one hour.
            </p>
            <p className="acct__note">
              Nothing arrived? Your administrator can send a new one.
            </p>
            <button type="button" className="acct__submit" onClick={() => go('signin')}>
              Back to sign in
            </button>
          </div>
        )}
      </aside>
    </>
  )
}
