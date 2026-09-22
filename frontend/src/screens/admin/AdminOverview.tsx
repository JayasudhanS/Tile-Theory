import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../data/apiClient'
import { repository } from '../../data/repository'
import { AdminPage } from './AdminPage'
import { ActivityLine, type ActivityEntry } from './AdminActivity'
import './AdminActivity.css'
import './AdminScreens.css'

/*
  What an administrator wants on arrival is not a scoreboard. It is: WHAT IS
  UNFINISHED, AND WHERE DO I GO TO FINISH IT.

  The old version answered the first half and none of the second — five small
  cards of counts in the top-left corner, using 297px of an 820px screen and
  leading nowhere in particular. Rewritten around three questions:

    1. How ready is this showroom to be shown?  → the readiness bar
    2. What is standing in the way?             → Needs attention, each row a
                                                   link to the screen that fixes
                                                   it, ordered by how much it
                                                   costs to leave undone
    3. What have the other admins just done?     → Latest activity
    4. What else is here?                       → the tiles, at the foot

  Every figure is read from the server or derived from the catalogue the app
  already holds. Nothing is hardcoded and nothing is invented: a dashboard that
  lies is worse than no dashboard, because it is believed.
*/

type CatalogueStats = { published: number; drafts: number; missingTextures: number }
type Coverage = {
  products: { total: number; images: number; textures: number }
  rooms: { total: number; panoramas: number; renders: number }
}
type AccountStats = {
  users: { total: number; admins: number; owners: number; disabled: number; active: number; pending?: number }
  sessions: { active: number }
}

interface Task {
  /** Higher runs first: what it costs to leave this undone. */
  weight: number
  what: string
  why: string
  done: number
  total: number
  to: string
  cta: string
}

export function AdminOverview() {
  const navigate = useNavigate()
  const [cat, setCat] = useState<CatalogueStats | null>(null)
  const [cov, setCov] = useState<Coverage | null>(null)
  const [acct, setAcct] = useState<AccountStats | null>(null)
  const [shares, setShares] = useState<{ active: number; total: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [recent, setRecent] = useState<ActivityEntry[] | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const [a, b, c, d, e] = await Promise.all([
        api<CatalogueStats>('/api/admin/stats'),
        api<Coverage>('/api/assets/coverage'),
        api<AccountStats>('/api/auth/stats'),
        api<{ id: string; revokedAt: string | null }[]>('/api/shares'),
        api<{ entries: ActivityEntry[] }>('/api/admin/activity?limit=6'),
      ])
      if (!alive) return
      if (a.ok) setCat(a.data)
      if (b.ok) setCov(b.data)
      if (c.ok) setAcct(c.data)
      setRecent(e.ok ? e.data.entries : [])
      if (d.ok) setShares({ active: d.data.filter((s) => !s.revokedAt).length, total: d.data.length })
      if (!a.ok && !b.ok && !c.ok) setFailed(true)
    })()
    return () => { alive = false }
  }, [])

  const products = repository.totalCount()
  const collections = repository.allCollections().length
  const brochures = repository.allCatalogues().length
  const films = repository.allVideos().length

  /*
    THE TASK LIST.

    Only unfinished things appear. A row that says "12 of 12 done" is a row
    nobody needs to read, and a list that never empties is a list people stop
    looking at.
  */
  const tasks: Task[] = []
  if (cov) {
    if (cov.products.images < cov.products.total) {
      tasks.push({
        weight: 100,
        what: 'Product photography',
        why: 'Without a photograph the wall draws a generated face. It is the first thing a client looks at.',
        done: cov.products.images, total: cov.products.total,
        to: '/admin/products', cta: 'Add photos',
      })
    }
    /*
      Mockup PICTURES, not panoramas: TTMockup shows a flat picture, and the
      360° panorama is an optional extra for the panorama viewer.
    */
    if (cov.rooms.renders < cov.rooms.total) {
      tasks.push({
        weight: 85,
        what: 'Mockup pictures',
        why: 'A mockup is its picture. Until it has one, TTMockup leaves it out.',
        done: cov.rooms.renders, total: cov.rooms.total,
        to: '/admin/mockups', cta: 'Open TTMockup',
      })
    }
  }
  const waiting = acct?.users.pending ?? 0
  if (waiting > 0) {
    tasks.push({
      weight: 120,
      what: waiting === 1 ? 'Someone is waiting to join' : `${waiting} people are waiting to join`,
      why: 'They asked for an account and cannot sign in until an admin approves them.',
      done: 0, total: waiting,
      to: '/admin/users', cta: 'Review requests',
    })
  }
  if (cat && cat.drafts > 0) {
    tasks.push({
      weight: 90,
      what: 'Unpublished drafts',
      why: 'Drafts are invisible in the showroom until they are published.',
      done: cat.published, total: cat.published + cat.drafts,
      to: '/admin/products', cta: 'Review drafts',
    })
  }
  tasks.sort((a, b) => b.weight - a.weight)

  /*
    READINESS: how much of the work that has a denominator is actually done.
    One number, and it is honest — it counts every asset slot the app can use.
  */
  const slots = cov
    ? [
      /* Only what the app REQUIRES. Textures and 360° panoramas are optional
         extras, and counting them made a finished showroom read as unfinished. */
      [cov.products.images, cov.products.total],
      [cov.rooms.renders, cov.rooms.total],
    ] as const
    : null
  const filled = slots ? slots.reduce((n, [d]) => n + d, 0) : 0
  const capacity = slots ? slots.reduce((n, [, t]) => n + t, 0) : 0
  const readiness = capacity > 0 ? Math.round((filled / capacity) * 100) : null

  return (
    <AdminPage
      kicker="Admin"
      title="Overview"
      lede="What this showroom is holding, and what is still standing between it and a finished one."
    >
      {failed && (
        <p className="ascr__warn">
          Could not reach the Tile Theory server, so these figures are unavailable.
          The showroom keeps working from its local catalogue.
        </p>
      )}

      {/* ------------------------------------------------------- readiness */}
      <section className="ovr">
        <div className="ovr__num">
          <strong>{readiness === null ? '—' : readiness}</strong>
          <span>%</span>
        </div>
        <div className="ovr__body">
          <h2>Showroom readiness</h2>
          <p>
            {readiness === null
              ? 'Waiting for the server.'
              : `${filled} of ${capacity} product photos, room photographs and masks are in place.`}
          </p>
          <div className="ovr__bar" role="img"
            aria-label={readiness === null ? 'Unknown' : `${readiness} per cent complete`}>
            <i style={{ width: `${readiness ?? 0}%` }} />
          </div>
        </div>
      </section>

      {/* --------------------------------------------- what is unfinished */}
      <section className="ovt">
        <h2 className="ovt__h">
          Needs attention
          {tasks.length > 0 && <em>{tasks.length}</em>}
        </h2>

        {cov && tasks.length === 0 ? (
          <p className="ovt__clear">
            Nothing outstanding. Every room and product has the assets it can use.
          </p>
        ) : (
          <ul className="ovt__list">
            {tasks.map((t) => {
              const pct = t.total > 0 ? Math.round((t.done / t.total) * 100) : 0
              return (
                <li key={t.what} className="ovt__row">
                  <div className="ovt__gauge" aria-hidden>
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="ovt__text">
                    <strong>{t.what}</strong>
                    <span>{t.why}</span>
                  </div>
                  <div className="ovt__count">
                    <b>{t.total - t.done}</b>
                    <em>to go</em>
                  </div>
                  <button className="ovt__go" onClick={() => navigate(t.to)}>{t.cta}</button>
                </li>
              )
            })}
            {!cov && <li className="ovt__row ovt__row--wait">Reading the catalogue…</li>}
          </ul>
        )}
      </section>

      {/* --------------------------------------------- what others just did */}
      <section className="ovt">
        <h2 className="ovt__h">Latest activity</h2>
        {recent === null ? (
          <p className="ovt__clear">Reading the history…</p>
        ) : recent.length === 0 ? (
          <p className="ovt__clear">Nothing has been added, changed or removed yet.</p>
        ) : (
          <ol className="act__list">
            {recent.map((entry) => <ActivityLine key={entry.id} entry={entry} compact />)}
          </ol>
        )}
        <button className="ovt__go ovt__all" onClick={() => navigate('/admin/activity')}>See all activity</button>
      </section>

      {/* ------------------------------------------------- what else is here */}
      <section className="ovg">
        <Tile n={cat ? cat.published : products} label="Products live" to="/admin/products" onGo={navigate} />
        <Tile n={collections} label="Collections" to="/admin/collections" onGo={navigate} />
        <Tile n={brochures} label="Brochures" to="/admin/brochures" onGo={navigate} />
        <Tile n={films} label="Films" to="/admin/videos" onGo={navigate} />
        <Tile n={cov?.rooms.total} label="TTMockup mockups" to="/admin/mockups" onGo={navigate} />
        <Tile n={cov?.rooms.panoramas} label="360° panoramas · optional" to="/admin/panoramas" onGo={navigate} />
        <Tile n={acct?.users.active} label="Active accounts" to="/admin/users" onGo={navigate} />
        <Tile n={acct?.sessions.active} label="Signed-in devices" to="/admin/sessions" onGo={navigate} />
        <Tile n={shares?.active} label="Live share links" />
      </section>
    </AdminPage>
  )
}

function Tile({ n, label, to, onGo }: {
  n: number | undefined
  label: string
  to?: string
  onGo?: (to: string) => void
}) {
  const Tag = to ? 'button' : 'div'
  return (
    <Tag className={`ovtile ${to ? 'ovtile--link' : ''}`} onClick={to && onGo ? () => onGo(to) : undefined}>
      {/* An em dash means "not loaded", never zero. Showing 0 for a figure that
          failed to arrive would read as a fact. */}
      <strong>{n === undefined ? '—' : n}</strong>
      <span>{label}</span>
    </Tag>
  )
}
