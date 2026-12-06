import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/useAuthStore'
import { useToastStore } from '../store/useToastStore'
import { repository, refreshCatalogue } from '../data/repository'
import { AccountPane, type Pane } from './AccountTools'
import { roleLabel } from '../data/roles'
import './AccountSheet.css'

/*
  The account menu.

  Signing in happens on the sign-in page (LoginScreen), before the app opens at
  all — so this sheet only ever shows a signed-in person their account and the
  doors that follow from it. It opens from the account chip on Home and closes
  to exactly where they were, like every other overlay.
*/

let externalOpen: (() => void) | null = null
/** Lets any screen (the Home account chip) raise the sheet. */
export function openAccountSheet() { externalOpen?.() }

export function AccountSheet() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const { user, status, busy, error, logout, clearError, deleteAccount, refreshMe } = useAuthStore()
  const push = useToastStore((s) => s.push)

  /*
    The account menu: Smart Report · Dashboard (admins) · All Data Sync ·
    Logout · Delete Account. Report and Dashboard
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
      setConfirmPassword(''); setPane(null); setConfirming(false); clearError()
    }
  }, [open, clearError])

  /* Escape closes, like every other overlay. */
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open || status !== 'authed' || !user) return null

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
      push('Your account has been deleted.')
      setOpen(false)
    }
  }

  return (
    <>
      <div className="acct__scrim" onClick={() => setOpen(false)} />
      <aside className="acct" role="dialog" aria-label="Account">
        <button className="acct__close" onClick={() => setOpen(false)} aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>

        {pane ? (
          <AccountPane pane={pane} onBack={() => setPane(null)} />
        ) : confirming ? (
          /*
            DELETE ACCOUNT — the red item at the foot of the reference's menu.
            It asks for the password, because the server asks for it too.
          */
          <form className="acct__body" onSubmit={submitDelete}>
            <h2 className="acct__title">Delete this account</h2>
            <p className="acct__lede">
              <strong>{user.email}</strong> will be removed from the Tile Theory
              server along with everything synced to it. This cannot be undone —
              only an Admin can make a new login.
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
        ) : (
          <div className="acct__body">
            <div className="acct__avatar">{user.name.slice(0, 1).toUpperCase()}</div>
            <h2 className="acct__name">{user.name}</h2>
            <p className="acct__email">{user.email}</p>
            <span className={`acct__role acct__role--${user.role}`}>{roleLabel(user.role)}</span>

            <div className="acct__syncnote">
              <span className="acct__dot acct__dot--on" />
              Your designs are syncing to the server.
            </div>

            <nav className="acct__links">
              <button onClick={() => setPane('report')}>Smart Report</button>
              {/* Admin only — the AI image counts are not shown to a Sales person. */}
              {user.role === 'admin' && (
                <button onClick={() => setPane('dashboard')}>Dashboard</button>
              )}
              <button onClick={syncAll} disabled={syncing}>
                {syncing ? 'Fetching records…' : 'All Data Sync'}
              </button>
              <button onClick={() => { setOpen(false); navigate('/account') }}>
                My account &amp; security
              </button>
              {/* Admin only — a Sales person is not shown a door they cannot open. */}
              {user.role === 'admin' && (
                <button onClick={() => { setOpen(false); navigate('/admin') }}>
                  Admin portal
                </button>
              )}
            </nav>

            <button className="acct__signout" onClick={async () => {
              setOpen(false)
              await logout()
            }}>Sign out</button>

            {/* Last, red, and one step from happening rather than none. */}
            <button className="acct__delete" onClick={() => { clearError(); setConfirming(true) }}>
              Delete account
            </button>
          </div>
        )}
      </aside>
    </>
  )
}
