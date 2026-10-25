import type { ReactNode } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import './ModuleHeader.css'

/*
  The header every module wears: a title block on the left, an optional search or
  toolbar through the middle, and the standing actions on the right.

  Favourites and Share live here rather than inside each module, which is what
  makes rule §14.5 literal — whatever the owner is showing, the route to a PDF is
  one tap away from anywhere.

  In Present Mode the whole thing collapses to a single dot (spec §20).
*/

export function ModuleHeader({
  title, kicker, centre, count, onBack, backLabel, actions, plain = false,
}: {
  title: string
  kicker?: string
  /** Search field or toolbar occupying the middle of the header. */
  centre?: ReactNode
  count?: ReactNode
  onBack?: () => void
  backLabel?: string
  /** Module-specific buttons, placed before the standing actions. */
  actions?: ReactNode
  /** Leave out Share — a landing that is only doors, or a builder with its own. */
  plain?: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const presentMode = useUiStore((s) => s.presentMode)
  const openShare = useShareStore((s) => s.openShare)
  const shareCount = useShareStore((s) => s.sections.length)

  /*
    In Present Mode the header disappears entirely. The exit is no longer
    rendered here — it lives in PresentExit at shell level, because Home does
    not use this component and so had no way out at all.
  */
  if (presentMode) return null

  /*
    Inside the admin portal this header keeps its TITLE and drops its CHROME.

    Products and Photography are reused by the portal, and they were arriving
    with the full showroom header: a second "Home" button under the portal's own
    "Showroom" button, plus Favourites, Share and — worst — Present. Three ways
    back on one screen, and a control that strips every chrome in an area where
    nobody is presenting to anybody.

    The portal supplies its own navigation, so only the title belongs here.
  */
  const inAdmin = location.pathname.startsWith('/admin')

  return (
    <header className={`mhead ${inAdmin ? 'mhead--bare' : ''} ${plain ? 'mhead--plain' : ''}`}>
      <div className="mhead__left">
        {/* Home is always one tap away, and it always sits in the same place —
            the owner reaches for it mid-conversation without looking (spec §4). */}
        {!inAdmin && (
          <button className="mhead__back" onClick={onBack ?? (() => navigate('/'))}>
            <Chevron /> {onBack ? (backLabel ?? 'Back') : 'Home'}
          </button>
        )}
        <div className="mhead__titles">
          <h1 className="mhead__title">{title}</h1>
          {kicker && <p className="mhead__kicker">{kicker}</p>}
        </div>
        {count && <div className="mhead__count">{count}</div>}
      </div>

      {centre && <div className="mhead__centre">{centre}</div>}

      <div className="mhead__right">
        {actions}

        {!inAdmin && !plain && (
          <>
            <button className="pillbtn" onClick={() => openShare()}
              aria-label={shareCount > 0 ? `Share — ${shareCount} selected` : 'Share'}>
              <ShareIcon /> <span>Share</span>
              {shareCount > 0 && <em className="pillbtn__n pillbtn__n--accent">{shareCount}</em>}
            </button>

          </>
        )}
      </div>
    </header>
  )
}

const S = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}

function Chevron() {
  return <svg width="18" height="18" viewBox="0 0 24 24" {...S}><path d="M15 5l-7 7 7 7" /></svg>
}
function ShareIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" {...S}>
      <circle cx="18" cy="5.5" r="2.6" /><circle cx="6" cy="12" r="2.6" /><circle cx="18" cy="18.5" r="2.6" />
      <path d="M8.4 10.8l7.2-4M8.4 13.2l7.2 4" />
    </svg>
  )
}
