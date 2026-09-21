import { useNavigate, useLocation } from 'react-router-dom'
import { availableModules } from '../data/modules'
import { ICONS, HomeIcon } from './AppSidebar'
import './StudioRail.css'

/*
  THE FLOATING STUDIO RAIL.

  TTMockup drops the app's docked sidebar — a labelled column beside full-bleed
  photography is the app talking over the material. But dropping it left the
  screen with one way out and no way across, so this puts the studios back as
  icons floating ON the photograph instead of beside it.

  It is driven by the SAME registry and the SAME icon map as the docked rail.
  A second hand-written list of modules is how a studio ends up existing in one
  navigation and not the other — the registry says so at the top of its own
  file, and an icon map is a list.

  Only available studios appear. A rail navigates, and a button that lands on a
  dead route is worse than no button.
*/
export function StudioRail() {
  const navigate = useNavigate()
  const { pathname } = useLocation()

  const items = [
    { to: '/', label: 'Home', Icon: HomeIcon, exact: true },
    ...availableModules().map((m) => ({
      to: m.route,
      label: m.name,
      Icon: ICONS[m.id],
      exact: false,
    })),
  ]

  return (
    <nav className="srail" aria-label="Studios">
      {items.map(({ to, label, Icon, exact }) => {
        const on = exact ? pathname === to : pathname.startsWith(to)
        return (
          <button
            key={to}
            className={`srail__btn ${on ? 'is-on' : ''}`}
            onClick={() => navigate(to)}
            aria-label={label}
            aria-current={on ? 'page' : undefined}
            title={label}
          >
            <Icon />
            <span className="srail__label">{label}</span>
          </button>
        )
      })}
    </nav>
  )
}
