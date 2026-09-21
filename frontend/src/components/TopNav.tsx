import { useNavigate, useLocation } from 'react-router-dom'
import { NAV, MarkIcon } from './AppSidebar'
import { useUiStore } from '../store/useUiStore'
import { useAuthStore } from '../store/useAuthStore'
import { openAccountSheet } from './AccountSheet'
import { WebIcon } from '../screens/SpiderGrid'
import { ThemeToggle } from './ThemeToggle'
import './TopNav.css'

/*
  THE TOP NAVIGATION — what replaced the docked left rail.

  The rail cost 172px of every screen permanently, on a device that is held in
  landscape and shows photographs. Moving it up gives the whole horizontal
  canvas back to the content, which is the entire point of the change.

  TWO ROWS, not one. Eight module buttons at the specified 44px height and 18px
  padding need roughly 1100px on their own; the logo, a 320px search pill and
  four utility buttons need another 700. On a 1180px iPad that is not a row, it
  is an overflow. Identity and session controls take the first line, navigation
  the second — which is also how the reference image reads.

  The list comes from the same NAV the old rail used. A second hand-written copy
  is how a module ends up in one navigation and missing from the other.
*/
export function TopNav() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const presentMode = useUiStore((s) => s.presentMode)
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')

  /* Showroom mode strips the interface to the material, as it always has. */
  if (presentMode) return null

  const isActive = (m: typeof NAV[number]) => {
    if (m.exact) return pathname === '/'
    if (pathname.startsWith(m.to)) return true
    return (m.match ?? []).some((p) => pathname.startsWith(p))
  }

  return (
    <header className="tnav">
      <div className="tnav__row">
        <button className="tnav__brand" onClick={() => navigate('/')} aria-label="Tile Theory home">
          <span className="tnav__mark"><MarkIcon /></span>
          <span className="tnav__word">Tile Theory</span>
        </button>

        {/* SpiderGrid sits beside the brand, as it does in the reference —
            a global tool rather than a module. */}
        <button className="tnav__round tnav__round--web" onClick={() => navigate('/spidergrid')}
          aria-label="SpiderGrid" title="SpiderGrid">
          <WebIcon />
        </button>

        <span className="tnav__grow" />

        {/*
          Read-only on purpose: it is a door, not a field. Focusing it hands
          straight over to iPanel, which owns the real search and its filters.
        */}
        <div className="tnav__search">
          <SearchGlyph />
          <input autoComplete="off"
            readOnly
            name="catalogue-search"
            placeholder="Search products, collections…"
            onFocus={(e) => { e.currentTarget.blur(); navigate('/panel') }}
            aria-label="Search the catalogue"
          />
        </div>

        <div className="tnav__utils">
          <ThemeToggle className="tnav__round" />
          {/*
            The admin door moved here with the rail's foot group. Without it,
            removing the rail would have left an administrator no way into the
            portal from anywhere in the showroom.
          */}
          {isAdmin && (
            <button className="tnav__round" onClick={() => navigate('/admin')} aria-label="Admin portal">
              <GearIcon />
            </button>
          )}
          <button className="tnav__round" onClick={openAccountSheet} aria-label="Account">
            <UserIcon />
          </button>
        </div>
      </div>

      <nav className="tnav__nav" aria-label="Modules">
        {NAV.map((m) => {
          const Icon = m.icon
          const on = isActive(m)
          return (
            <button
              key={m.to}
              className={`tnavbtn ${on ? 'is-on' : ''}`}
              /* The glyph carries the studio colour; the LABEL stays neutral.
                 Tinting both turned the row into a rainbow and destroyed the
                 only thing the colour is there to do — say where you are. */
              style={{ ['--icon' as string]: m.accent }}
              onClick={() => navigate(m.to)}
              aria-current={on ? 'page' : undefined}
            >
              <span className="tnavbtn__i"><Icon /></span>
              <span className="tnavbtn__t">{m.label}</span>
            </button>
          )
        })}
      </nav>
    </header>
  )
}

/* One weight, one style — the module glyphs these sit beside are drawn at 1.7. */
const U = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}

function SearchGlyph() { return <svg viewBox="0 0 24 24" {...U}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function UserIcon() { return <svg viewBox="0 0 24 24" {...U}><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" /></svg> }
function GearIcon() { return <svg viewBox="0 0 24 24" {...U}><circle cx="12" cy="12" r="3.2" /><path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.6 1.6 0 0 0 15 19.4a1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.09A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.77.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.09A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.33-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 1-1.47V3a2 2 0 1 1 4 0v.09A1.6 1.6 0 0 0 15 4.6a1.6 1.6 0 0 0 1.77-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 19.4 9v0a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.09a1.6 1.6 0 0 0-1.47 1z" /></svg> }
