import { useCallback, useEffect, useMemo, useState } from 'react'
import { repository } from '../data/repository'
import { api } from '../data/apiClient'
import { useDesignStore } from '../store/useDesignStore'
import { useShareStore } from '../store/useShareStore'
import './AccountTools.css'

/*
  THE ACCOUNT PANES — two of the items in the account menu.

  · Smart Report — how deep the catalogue is, what the owner has collected, and
    what is still missing. Every figure is counted live from the repository, so
    the report cannot flatter the app.
  · Dashboard — ADMINS ONLY: how many pictures the AI image model has generated
    (mockups and 360° views alike), today, this week, this month, this year and
    all time, with the last 30 days and the last 12 months. The numbers come
    from the server's own generation log (GET /api/admin/generations), which
    refuses anyone who is not an admin.
*/

export type Pane = 'report' | 'dashboard'

export function AccountPane({ pane, onBack }: { pane: Pane; onBack: () => void }) {
  return (
    <div className="atool">
      <button className="atool__back" onClick={onBack}>
        <Chevron /> Account
      </button>
      {pane === 'report' ? <SmartReport /> : <Dashboard />}
    </div>
  )
}

/* ------------------------------------------------------------------ report */

function SmartReport() {
  const saved = useDesignStore((s) => s.saved)
  const shareCount = useShareStore((s) => s.sections.length)

  const figures = useMemo(() => {
    const products = repository.allProducts()
    const mockups = repository.allMockups()
    const photographed = products.filter((p) => p.imageKey).length

    return {
      products: products.length,
      collections: repository.allCollections().length,
      brochures: repository.allCatalogues().length,
      films: repository.allVideos().length,
      mockups: mockups.length,
      sizes: repository.facetValues('size').length,
      finishes: repository.facetValues('finish').length,
      photographed,
    }
  }, [])

  const boards = saved.filter((d) => d.kind === 'moodboard').length
  const photoShare = figures.products === 0
    ? 0
    : Math.round((figures.photographed / figures.products) * 100)

  /*
    WHAT IS MISSING, stated plainly.

    A report that only counts what exists is a report that never asks anybody to
    do anything. These lines are the difference between a showroom that
    looks finished and one that is.
  */
  const gaps: string[] = []
  if (figures.photographed < figures.products) {
    gaps.push(
      `${figures.products - figures.photographed} of ${figures.products} products have no photograph — the wall draws a generated face for those.`,
    )
  }
  if (figures.films === 0) gaps.push('No films on the shelf.')

  return (
    <div className="atool__body scroll">
      <h3 className="atool__title">Smart Report</h3>
      <p className="atool__lede">Counted from the catalogue this iPad is showing right now.</p>

      <div className="atool__grid atool__grid--4">
        <Figure n={figures.products} label="Products" />
        <Figure n={figures.collections} label="Collections" />
        <Figure n={figures.sizes} label="Panel sizes" />
        <Figure n={figures.finishes} label="Finishes" />
        <Figure n={figures.brochures} label="Brochures" />
        <Figure n={figures.films} label="Films" />
        <Figure n={figures.mockups} label="Mockups" />
        <Figure n={`${photoShare}%`} label="Photographed" />
      </div>

      <h4 className="atool__sub">This showroom</h4>
      <dl className="atool__rows">
        <div><dt>Saved boards</dt><dd>{boards}</dd></div>
        <div><dt>In the share tray</dt><dd>{shareCount}</dd></div>
      </dl>

      {gaps.length > 0 && (
        <>
          <h4 className="atool__sub">Still to come</h4>
          <ul className="atool__gaps">
            {gaps.map((g) => <li key={g}>{g}</li>)}
          </ul>
        </>
      )}
    </div>
  )
}

function Figure({ n, label }: { n: number | string; label: string }) {
  return (
    <div className="atool__fig">
      <strong>{n}</strong>
      <span>{label}</span>
    </div>
  )
}

/* --------------------------------------------------------------- dashboard */

interface GenerationCounts {
  total: number
  today: number
  thisWeek: number
  thisMonth: number
  thisYear: number
  daily: { date: string; count: number }[]
  monthly: { month: string; count: number }[]
  timezone: string
  updatedAt: string
}

const fmt = (n: number) => n.toLocaleString('en-IN')
const monthName = (key: string) =>
  new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const dayName = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function Dashboard() {
  const [counts, setCounts] = useState<GenerationCounts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await api<GenerationCounts>('/api/admin/generations')
    if (res.ok) setCounts(res.data)
    else setError(res.offline ? 'Cannot reach the Tile Theory server.' : res.error)
    setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load])

  const peak = counts ? Math.max(1, ...counts.daily.map((d) => d.count)) : 1
  const months = counts ? [...counts.monthly].reverse() : []

  return (
    <div className="atool__body scroll">
      <h3 className="atool__title">Dashboard</h3>
      <p className="atool__lede">
        Pictures the AI image model has generated — mockups and 360° views, each one counted.
      </p>

      {error && (
        <p className="atool__error" role="alert">
          {error} <button className="atool__link" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {!counts && loading && <p className="atool__note">Counting…</p>}

      {counts && (
        <>
          <div className="atool__hero">
            <strong>{fmt(counts.total)}</strong>
            <span>images generated, all time</span>
          </div>

          <div className="atool__grid atool__grid--2">
            <Figure n={fmt(counts.today)} label="Today" />
            <Figure n={fmt(counts.thisWeek)} label="This week" />
            <Figure n={fmt(counts.thisMonth)} label="This month" />
            <Figure n={fmt(counts.thisYear)} label="This year" />
          </div>

          <h4 className="atool__sub">Last 30 days</h4>
          <div className="atool__bars" role="img"
            aria-label={`Images generated per day over the last 30 days; busiest day ${peak}`}>
            {counts.daily.map((d) => (
              <span key={d.date} className="atool__bar" title={`${dayName(d.date)} — ${d.count}`}>
                <i style={{ height: `${d.count === 0 ? 3 : Math.max(8, (d.count / peak) * 100)}%` }}
                  className={d.count === 0 ? 'is-zero' : ''} />
              </span>
            ))}
          </div>
          <div className="atool__axis">
            <span>{dayName(counts.daily[0]!.date)}</span>
            <span>{dayName(counts.daily[counts.daily.length - 1]!.date)}</span>
          </div>

          <h4 className="atool__sub">By month</h4>
          <dl className="atool__rows">
            {months.map((m) => (
              <div key={m.month}><dt>{monthName(m.month)}</dt><dd>{fmt(m.count)}</dd></div>
            ))}
          </dl>

          <p className="atool__note atool__note--foot">
            Days and months follow {counts.timezone}. Updated {new Date(counts.updatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.{' '}
            <button className="atool__link" onClick={() => void load()} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </p>
        </>
      )}
    </div>
  )
}

function Chevron() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}
