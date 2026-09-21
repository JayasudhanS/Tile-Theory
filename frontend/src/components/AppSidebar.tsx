import { useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/useAuthStore'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useFavouritesStore } from '../store/useFavouritesStore'
import { availableModules, type ModuleId } from '../data/modules'
import './AppSidebar.css'

/*
  THE MODULE RAIL.

  Home plus all six modules, always on screen, each with the one line that says
  what it is for. The spec only requires a Home button in every module (§4), but
  the owner jumps between modules mid-sentence while a client is talking — one
  tap to any module beats two through Home, and the sub-labels mean they never
  have to remember which invented name does what.

  Below a divider sit the standing actions that belong to the session rather than
  to a module: the visit shortlist, the share tray, Present Mode.

  The whole rail disappears in Present Mode, like all other chrome.
*/

/*
  Icons per module. The NAMES, SUB-LINES AND ROUTES are not repeated here — they
  come from the registry in data/modules.ts, because this list had already
  drifted from Home's: the rail said "DECO COVER" while the reference (and now
  Home) calls it "Decode Corner". Two hand-kept copies of one list is two
  chances to disagree, and the user sees both on the same screen.

  Only icons live here, because an icon is genuinely presentation and has no
  business in a data module.
*/
/* Exported: the floating studio rail on TTMockup renders the same set. The
   registry warns against a second copy of this list, and an icon map is a
   list. */
export const ICONS: Record<ModuleId, () => JSX.Element> = {
  ipanel: PanelIcon,
  icollection: CollectionIcon,
  imockup: MockupIcon,
  ishelf: ShelfIcon,
  decode: DecoIcon,
  imeta: MockupIcon,
}

/* Which other paths count as "inside" a module, for the active state. */
const ALSO: Partial<Record<ModuleId, string[]>> = {
  icollection: ['/collection'],
}

/* Exported: TopNav renders the same list horizontally. One definition, so a
   module cannot appear in one navigation and be missing from the other. */
export const NAV = [
  { to: '/', label: 'HOME', sub: 'Begin your journey', icon: HomeIcon, exact: true, match: [] as string[], accent: '#D8A72B' },
  /* Pending studios are deliberately absent: the rail navigates, and a rail
     button that lands on a dead route is worse than no button. */
  ...availableModules().map((m) => ({
    to: m.route,
    /* Not uppercased: the lowercase 'i' IS the naming convention — "iPanel",
       not "IPANEL". */
    label: m.name,
    sub: m.studio,
    icon: ICONS[m.id],
    exact: false,
    match: ALSO[m.id] ?? [],
    /* The studio's own hue, carried so the top nav can tint just the GLYPH.
       It comes from the registry, so a colour cannot be right on a card and
       wrong on the button that leads to it. */
    accent: m.accent,
  })),
]

export function AppSidebar() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const presentMode = useUiStore((s) => s.presentMode)
  const togglePresentMode = useUiStore((s) => s.togglePresentMode)
  const openShare = useShareStore((s) => s.openShare)
  const shareCount = useShareStore((s) => s.sections.length)
  const favCount = useFavouritesStore((s) => s.ids.length)

  if (presentMode) return null

  const isActive = (m: typeof NAV[number]) => {
    if (m.exact) return pathname === '/'
    if (pathname.startsWith(m.to)) return true
    return (m.match ?? []).some((p) => pathname.startsWith(p))
  }

  return (
    <nav className="rail" aria-label="Modules">
      <button className="rail__brand" onClick={() => navigate('/')}>
        <span className="rail__mark"><MarkIcon /></span>
        <span className="rail__word">Tile Theory</span>
      </button>

      <div className="rail__group">
        {NAV.map((m) => {
          const Icon = m.icon
          const on = isActive(m)
          return (
            <button
              key={m.to}
              className={`railbtn ${on ? 'is-on' : ''}`}
              onClick={() => navigate(m.to)}
              aria-current={on ? 'page' : undefined}
            >
              <span className="railbtn__icon"><Icon /></span>
              <span className="railbtn__text">
                <strong>{m.label}</strong>
                <em>{m.sub}</em>
              </span>
            </button>
          )
        })}
      </div>

      {/* Session actions, not modules — separated by a gold hairline. */}
      <div className="rail__foot">
        <button className="railmini" onClick={() => navigate('/favourites')}>
          <StarIcon /> <span>FAVOURITES</span>
          {favCount > 0 && <em>{favCount}</em>}
        </button>
        <button className="railmini" onClick={() => openShare()}>
          <ShareIcon /> <span>SHARE</span>
          {shareCount > 0 && <em>{shareCount}</em>}
        </button>
        <button className="railmini" onClick={togglePresentMode}>
          <PresentIcon /> <span>PRESENT MODE</span>
        </button>
        {/* One admin door. Catalogue, photography, users and sessions all
            live inside the portal, so the showroom rail stays uncluttered by
            work that has nothing to do with the client in front of you. */}
        {isAdmin && (
          <button className="railmini" onClick={() => navigate('/admin')}>
            <SettingsIcon /> <span>ADMIN</span>
          </button>
        )}
      </div>
    </nav>
  )
}

/* Line icons at a single weight, so the rail reads as one set. */
const S = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}

/* The wordmark's H, drawn inside a bracketed frame. */
export function MarkIcon() {
  return (
    <svg viewBox="0 0 24 24" {...S} strokeWidth={1.4}>
      <path d="M4 3.5h-1.2v17H4M20 3.5h1.2v17H20" />
      <path d="M6 6.5h6.5M9.25 6.5v11M11.5 10h6.5M14.75 10v7.5" />
    </svg>
  )
}
export function HomeIcon() {
  return <svg viewBox="0 0 24 24" {...S}><path d="M3 10.5 12 3.5l9 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5.5h4V20" /></svg>
}
function PanelIcon() {
  return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="7.5" height="7.5" rx="1.4" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.4" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.4" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.4" /></svg>
}
function CollectionIcon() {
  return <svg viewBox="0 0 24 24" {...S}><path d="M12 3.2l8.5 4.3-8.5 4.3-8.5-4.3z" /><path d="M3.5 12l8.5 4.3 8.5-4.3" /><path d="M3.5 16.4l8.5 4.3 8.5-4.3" /></svg>
}
function MockupIcon() {
  return <svg viewBox="0 0 24 24" {...S}><rect x="2.8" y="4" width="18.4" height="13" rx="1.6" /><path d="M2.8 13.5l5-4 4 3.2 3.5-2.8 5.9 4.4" /><circle cx="8.6" cy="8.4" r="1.5" /><path d="M8.5 20.5h7" /></svg>
}
function ShelfIcon() {
  return <svg viewBox="0 0 24 24" {...S}><path d="M12 6.6C10.4 5.2 7.8 4.6 4.5 5v13c3.3-.4 5.9.2 7.5 1.6" /><path d="M12 6.6c1.6-1.4 4.2-2 7.5-1.6v13c-3.3-.4-5.9.2-7.5 1.6" /><path d="M12 6.6v13" /></svg>
}
function DecoIcon() {
  return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="8.5" height="8.5" rx="1.4" /><rect x="14" y="3" width="7" height="5.5" rx="1.4" /><rect x="14" y="11" width="7" height="10" rx="1.4" /><rect x="3" y="14" width="8.5" height="7" rx="1.4" /></svg>
}
function StarIcon() {
  return <svg viewBox="0 0 24 24" {...S}><path d="M12 3.8l2.5 5.3 5.7.8-4.2 4 1 5.7L12 16.9 7 19.6l1-5.7-4.2-4 5.7-.8z" /></svg>
}
function ShareIcon() {
  return <svg viewBox="0 0 24 24" {...S}><circle cx="17.5" cy="5.5" r="2.4" /><circle cx="6.5" cy="12" r="2.4" /><circle cx="17.5" cy="18.5" r="2.4" /><path d="M8.7 10.8l6.6-3.9M8.7 13.2l6.6 3.9" /></svg>
}
function PresentIcon() {
  return <svg viewBox="0 0 24 24" {...S}><rect x="2.6" y="4" width="18.8" height="12.5" rx="1.5" /><path d="M12 16.5v3.8M8.6 20.3h6.8" /></svg>
}
function SettingsIcon() {
  return <svg viewBox="0 0 24 24" {...S}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2.1" /><circle cx="9" cy="17" r="2.1" /></svg>
}
