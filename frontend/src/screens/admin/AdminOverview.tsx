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

    1. What is standing in the way?          → Needs attention, each row a link
                                                to the screen that fixes it,
                                                ordered by how much it costs to
                                                leave undone
    2. What have the other admins just done? → Latest activity
    3. What else is here?                    → the tiles, at the foot

  There is deliberately no overall "readiness" percentage. It folded 243 tiles
  and 15 mockups into one score, so a catalogue still waiting for photography
  read as "8% ready" while the showroom worked perfectly — a number nobody could
  act on, sitting above the rows that say exactly what to do.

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
  users: { total: number; admins: number; owners: number; disabled: number; active: number }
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

  return (
    <AdminPage
      kicker="Admin"
      title="Overview"
      lede="What still needs doing in this showroom, and what has just changed."
    >
      {failed && (
        <p className="ascr__warn">
          Could not reach the Tile Theory server, so these figures are unavailable.
          The showroom keeps working from its local catalogue.
        </p>
      )}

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
                  <div className="ovt__text">
                    <strong>{t.what}</strong>
                    <span>{t.why}</span>
                    <div className="ovt__meter" role="img" aria-label={`${t.done} of ${t.total} done`}>
                      <i style={{ width: `${pct}%` }} />
                    </div>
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
