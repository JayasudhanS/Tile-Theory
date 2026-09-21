import { useEffect, useState } from 'react'
import { Routes, Route, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { api } from '../../data/apiClient'
import { useAuthStore } from '../../store/useAuthStore'
import { openAccountSheet } from '../../components/AccountSheet'
import { ThemeToggle } from '../../components/ThemeToggle'
import { AdminOverview } from './AdminOverview'
import { AdminUsers } from './AdminUsers'
import { AdminSessions } from './AdminSessions'
import { AdminCatalogue } from './AdminCatalogue'
import { AdminMockups } from './AdminMockups'
import { AdminPanoramas } from './AdminPanoramas'
import { AdminTiles } from './AdminTiles'
import { AdminActivity } from './AdminActivity'
import './AdminPortal.css'

/*
  The administrator's side of HYBRID.

  Deliberately a separate shell rather than more items in the showroom sidebar:
  the showroom is the thing a client sees over the owner's shoulder, and it
  stays uncluttered by work that has nothing to do with the conversation in
  front of them. Denser than the showroom, because this is a workbench — but
  the same ground, the same gold, the same restraint.

  THE GUARD HERE IS UX ONLY. Every endpoint behind these screens enforces
  requireAdmin independently; hiding a link has never protected anything.
*/

/*
  How many people are waiting to be let in, for the badge on Users. Asked again
  on every move inside the portal, so approving someone clears it at once.
*/
function usePendingRequests(enabled: boolean) {
  const { pathname } = useLocation()
  const [pending, setPending] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void api<{ users: { pending?: number } }>('/api/auth/stats').then((res) => {
      if (live && res.ok) setPending(res.data.users.pending ?? 0)
    })
    return () => { live = false }
  }, [enabled, pathname])
  return pending
}

export function AdminPortal() {
  const user = useAuthStore((s) => s.user)
  const status = useAuthStore((s) => s.status)
  const navigate = useNavigate()
  const pending = usePendingRequests(user?.role === 'admin')

  /* 'unknown' means restore() has not finished. Rendering the locked state now
     would flash "sign in" at an administrator who is already signed in. */
  if (status === 'unknown') {
    return <div className="ap ap--waiting"><p>Checking your account…</p></div>
  }

  /*
    OFFLINE IS NOT SIGNED OUT.

    `restore()` keeps a token it could not validate and leaves status 'authed'
    with a null user, which is right — the session is probably fine and the
    server is simply unreachable. But this gate only asked `!user`, so an
    administrator whose backend had stopped was told to SIGN IN, with a button
    that opens a form their credentials would fail against for the same reason.

    Naming the actual problem is the difference between "I am locked out" and
    "the server is down", which are very different afternoons.
  */
  if (!user && status === 'authed') {
    return (
      <Gate
        title="Cannot reach the Tile Theory server"
        body="You are still signed in on this iPad. The admin portal needs the server to load the catalogue and accounts, so it cannot open until the connection is back. The showroom keeps working from its local catalogue."
        action={<button className="ap__gatebtn" onClick={() => navigate('/')}>Back to the showroom</button>}
      />
    )
  }

  if (!user) {
    return (
      <Gate
        title="Sign in to continue"
        body="The admin portal manages the catalogue, photography and accounts, so it needs a signed-in administrator."
        action={<button className="ap__gatebtn" onClick={openAccountSheet}>Sign in</button>}
      />
    )
  }

  if (user.role !== 'admin') {
    return (
      <Gate
        title="Administrator access only"
        body={`You are signed in as ${user.name}, a User. Tiles, mockups, moodboards and accounts are looked after by an Admin.`}
        action={<button className="ap__gatebtn" onClick={() => navigate('/')}>Back to the showroom</button>}
      />
    )
  }

  return (
    <div className="ap">
      <aside className="ap__rail">
        <header className="ap__brand">
          <span className="ap__mark">[TT]</span>
          <span className="ap__wordmark">Tile Theory</span>
          <span className="ap__admin">Admin</span>
        </header>

        <nav className="ap__nav">
          <Item to="/admin" end>Overview</Item>
          {/* Who changed what, and why — every admin reads the same history. */}
          <Item to="/admin/activity">Activity</Item>

          {/*
            Grouped by WHAT IT FEEDS, not by what it is.

            A flat list of data types said nothing about where anything ended up
            — someone uploading a brochure had no way to know it appears in
            iShelf, and a panorama's only home was a tab called "Everything
            else". Every item now carries the module it lands in.
          */}
          {/* Tiles is ONE place: add, edit, photograph, hide. Products and
              Photography used to split that across two screens. */}
          <span className="ap__group">Catalogue</span>
          <Item to="/admin/products" feeds="Portfolio · photos">Tiles</Item>
          <Item to="/admin/collections" feeds="TT Collections">Collections</Item>

          <span className="ap__group">Library</span>
          <Item to="/admin/brochures" feeds="TT Shelf">Brochures</Item>
          <Item to="/admin/videos" feeds="TT Shelf">Videos</Item>

          <span className="ap__group">Showroom</span>
          <Item to="/admin/mockups" feeds="TTMockup">Mockups</Item>

          {/* Kept apart so an optional file never sits beside a required one. */}
          <span className="ap__group">Optional extras</span>
          <Item to="/admin/panoramas" feeds="360° viewer">360° panoramas</Item>

          <span className="ap__group">Accounts</span>
          <Item to="/admin/users" count={pending}>Users</Item>
          <Item to="/admin/sessions">Sessions</Item>
        </nav>

        <footer className="ap__foot">
          <div className="ap__footrow">
            <button className="ap__exit" onClick={() => navigate('/')}>
              Back to showroom
            </button>
            <ThemeToggle className="ap__theme" />
          </div>
          <div className="ap__whoami">
            <span className="ap__avatar">{user.name.slice(0, 1).toUpperCase()}</span>
            <span className="ap__who">
              <strong>{user.name}</strong>
              <em>Admin</em>
            </span>
          </div>
        </footer>
      </aside>

      <main className="ap__main scroll">
        {/*
          A second way out, at the top of the content where the eye lands first.
          The footer button alone was easy to miss — the owner asked where it
          was — and a way back to the showroom is the one control an admin
          screen must never make anyone hunt for.
        */}
        <button className="ap__home" onClick={() => navigate('/')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Showroom
        </button>

        <Routes>
          <Route index element={<AdminOverview />} />
          <Route path="activity" element={<AdminActivity />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="sessions" element={<AdminSessions />} />
          {/*
            The existing product and photography screens are reused as-is rather
            than rebuilt. They already work and already carry their own guards;
            wrapping them would have been churn for no gain.
          */}
          <Route path="products" element={<AdminTiles />} />
          <Route path="collections" element={<AdminCatalogue kind="collections" />} />
          <Route path="brochures" element={<AdminCatalogue kind="catalogues" />} />
          <Route path="videos" element={<AdminCatalogue kind="videos" />} />
          <Route path="mockups" element={<AdminMockups />} />
          {/* The page's old address, for bookmarks and links still using it. */}
          <Route path="rooms" element={<Navigate to="/admin/mockups" replace />} />
          <Route path="panoramas" element={<AdminPanoramas />} />
          {/* Photography now lives inside Tiles; old links still land there. */}
          <Route path="assets" element={<Navigate to="/admin/products" replace />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  )
}

function Item({ to, end, feeds, count, children }: {
  to: string
  end?: boolean
  /** Something waiting here — requests to join. */
  count?: number
  /** The showroom module this section feeds, shown under the label. */
  feeds?: string
  children: React.ReactNode
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `ap__item ${feeds ? 'ap__item--feeds' : ''} ${isActive ? 'is-on' : ''}`}
    >
      <span className="ap__itemlabel">
        {children}
        {count ? <span className="ap__count" aria-label={`${count} waiting`}>{count}</span> : null}
      </span>
      {feeds && <span className="ap__feeds">{feeds}</span>}
    </NavLink>
  )
}

/* A refusal that still offers a way forward — never a wall (spec §14.2). */
function Gate({ title, body, action }: { title: string; body: string; action: React.ReactNode }) {
  return (
    <div className="ap ap--gate">
      <div className="ap__gatecard">
        <span className="ap__gatebrand">H Y B R I D</span>
        <h1>{title}</h1>
        <p>{body}</p>
        {action}
      </div>
    </div>
  )
}
