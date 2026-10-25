import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import './AdminScreens.css'

/*
  ONE HEADER FOR EVERY ADMIN SCREEN.

  Seven of the nine already shared `.ascr__head` by copy and paste; Products and
  Photography wore the showroom's ModuleHeader instead, so moving between them
  changed the furniture under you. A component rather than a convention, because
  a convention is what let two of them drift in the first place.

  ── THE PART THAT MATTERS: `feeds` ──────────────────────────────────────────

  Every admin screen exists to put something into a module, and until now
  nothing said WHERE. You could upload eleven brochures and have no way to look
  at the shelf you had just filled without navigating out of the portal, back
  through the showroom, and finding it.

  `feeds` makes the destination a LINK. Upload, then press it, and you are
  looking at the thing you just changed. That is the whole loop, and it was
  missing.
*/

export interface Tally { label: string; value: ReactNode; of?: ReactNode }

export interface HeadProps {
  kicker: string
  title: string
  lede?: ReactNode
  /** The module this screen fills, and the route to go and look at it. */
  feeds?: { label: string; to: string; says?: string }
  tally?: Tally[]
}

export function AdminPage({
  actions, children, ...head
}: HeadProps & { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="ascr">
      <AdminHead {...head} />
      {actions && <div className="ascr__controls">{actions}</div>}
      {children}
    </div>
  )
}

/*
  THE HEADER ON ITS OWN.

  Products and Photography carry their own body layout — a dense editing table
  and an upload queue — whose CSS is keyed to their own wrappers. Swapping their
  shells for `.ascr` to get a consistent header would have meant restyling two
  large screens to fix a header, which is the wrong trade. They drop this in
  instead, and all nine now wear the same thing.
*/
export function AdminHead({ kicker, title, lede, feeds, tally }: HeadProps) {
  const navigate = useNavigate()

  return (
    <>
      <header className="ascr__head">
        <div className="ascr__headmain">
          <span className="ascr__kicker">{kicker}</span>
          <h1 className="ascr__title">{title}</h1>

          {feeds && (
            <button
              className="ascr__feeds"
              onClick={() => navigate(feeds.to)}
              title={`Open ${feeds.label} in the showroom`}
            >
              <span className="ascr__feedslabel">Appears in</span>
              <strong>{feeds.label}</strong>
              {feeds.says && <em>{feeds.says}</em>}
              <Arrow />
            </button>
          )}

          {lede && <p className="ascr__lede">{lede}</p>}
        </div>

        {tally && tally.length > 0 && (
          <dl className="ascr__tally">
            {tally.map((t) => (
              <div key={t.label}>
                <dt>{t.label}</dt>
                <dd>
                  {t.value}
                  {t.of !== undefined && <i>/{t.of}</i>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </header>
    </>
  )
}

/*
  A LIST THAT COULD NOT BE READ. Said as that, with a way to try again — never
  as an empty list, which would tell an administrator there are no accounts or
  no devices when the truth is only that the server did not answer.
*/
export function LoadFailed({ what, error, onRetry }: { what: string; error: string; onRetry: () => void }) {
  return (
    <div className="ascr__failed" role="alert">
      <strong>Could not load {what}</strong>
      <p>{error}</p>
      <button className="ascr__primary" onClick={onRetry}>Try again</button>
    </div>
  )
}

function Arrow() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12h13M13 6l6 6-6 6" />
    </svg>
  )
}
