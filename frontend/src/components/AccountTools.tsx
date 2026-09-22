import { useMemo, useState } from 'react'
import { repository } from '../data/repository'
import { useDesignStore } from '../store/useDesignStore'
import { useShareStore } from '../store/useShareStore'
import './AccountTools.css'

/*
  SMART REPORT and MANAGE STORAGE — two of the four items the reference puts in
  its account menu (REFERENCE.md §9): Smart Report · Manage Storage ·
  All Data Sync · Logout · Delete Account.

  The recording never opens either one, so nothing here is copied from it. What
  they are is decided by what a showroom owner would actually want behind those
  two words, and by what this app can answer TRUTHFULLY:

  · Smart Report — how deep the catalogue is, what the owner has collected, and
    what is still missing. Every figure is counted live from the repository, so
    the report cannot flatter the app.
  · Manage Storage — what HYBRID is holding on THIS iPad and how much of it
    there is, with the one safe thing to clear. It does not offer to delete
    designs: those are the owner's work, and the place to delete one is beside
    the design.
*/

export type Pane = 'report' | 'storage'

export function AccountPane({ pane, onBack }: { pane: Pane; onBack: () => void }) {
  return (
    <div className="atool">
      <button className="atool__back" onClick={onBack}>
        <Chevron /> Account
      </button>
      {pane === 'report' ? <SmartReport /> : <ManageStorage />}
    </div>
  )
}

/* ------------------------------------------------------------------ report */

function SmartReport() {
  const saved = useDesignStore((s) => s.saved)
  const shareCount = useShareStore((s) => s.sections.length)

  const figures = useMemo(() => {
    const products = repository.allProducts()
    const rooms = repository.allRooms()
    const mockups = repository.allMockups()
    const photographed = products.filter((p) => p.imageKey).length
    const panoramas = rooms.filter((r) => r.panoKey).length

    return {
      products: products.length,
      collections: repository.allCollections().length,
      brochures: repository.allCatalogues().length,
      films: repository.allVideos().length,
      mockups: mockups.length,
      sizes: repository.facetValues('size').length,
      finishes: repository.facetValues('finish').length,
      photographed,
      panoramas,
    }
  }, [])

  const boards = saved.filter((d) => d.kind === 'moodboard').length
  const photoShare = figures.products === 0
    ? 0
    : Math.round((figures.photographed / figures.products) * 100)

  /*
    WHAT IS MISSING, stated plainly.

    A report that only counts what exists is a report that never asks anybody to
    do anything. These three lines are the difference between a showroom that
    looks finished and one that is.
  */
  const gaps: string[] = []
  if (figures.photographed < figures.products) {
    gaps.push(
      `${figures.products - figures.photographed} of ${figures.products} products have no photograph — the wall draws a generated face for those.`,
    )
  }
  if (figures.panoramas === 0) {
    gaps.push('No room has a 360° photograph yet, so TT Virtual Showroom has no positions to walk.')
  }
  if (figures.films === 0) gaps.push('No films on the shelf.')

  return (
    <div className="atool__body scroll">
      <h3 className="atool__title">Smart Report</h3>
      <p className="atool__lede">Counted from the catalogue this iPad is showing right now.</p>

      <div className="atool__grid">
        <Figure n={figures.products} label="Products" />
        <Figure n={figures.collections} label="Collections" />
        <Figure n={figures.sizes} label="Panel sizes" />
        <Figure n={figures.finishes} label="Finishes" />
        <Figure n={figures.brochures} label="Brochures" />
        <Figure n={figures.films} label="Films" />
        <Figure n={figures.mockups} label="Mockups" />
        <Figure n={photoShare} label="% photographed" />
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

function Figure({ n, label }: { n: number; label: string }) {
  return (
    <div className="atool__fig">
      <strong>{n}</strong>
      <span>{label}</span>
    </div>
  )
}

/* ----------------------------------------------------------------- storage */

/*
  Everything HYBRID writes to this iPad is prefixed, so the list is read off
  localStorage itself rather than from a hand-kept list of keys that would go
  stale the first time somebody added one.
*/
const PREFIX = 'hybrid.'

interface Held { key: string; label: string; bytes: number; clearable: boolean }

const LABELS: Record<string, string> = {
  'hybrid.designs.v1': 'Saved boards and designs',
  'hybrid.favourites': 'Favourites',
  'hybrid.auth.token': 'Sign-in token',
  'hybrid.device.id': 'This iPad’s identifier',
}

function readStorage(): Held[] {
  const out: Held[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(PREFIX)) continue
      const value = localStorage.getItem(key) ?? ''
      out.push({
        key,
        label: LABELS[key] ?? key.slice(PREFIX.length),
        /* UTF-16 in the store, but a byte count is what anybody reads it as. */
        bytes: new Blob([value]).size,
        /* The owner's work and their identity are not "cache" and are not
           offered here. */
        clearable: !(key in LABELS),
      })
    }
  } catch { /* private browsing: nothing is held, which is the honest answer */ }
  return out.sort((a, b) => b.bytes - a.bytes)
}

const size = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} kB` : `${(b / 1048576).toFixed(2)} MB`)

function ManageStorage() {
  const [held, setHeld] = useState<Held[]>(readStorage)
  const shareCount = useShareStore((s) => s.sections.length)
  const clearShare = useShareStore((s) => s.clear)

  const total = held.reduce((n, h) => n + h.bytes, 0)

  return (
    <div className="atool__body scroll">
      <h3 className="atool__title">Manage Storage</h3>
      <p className="atool__lede">
        What Tile Theory is holding on this iPad. The catalogue itself ships inside
        the app, so it costs nothing here and works with no connection at all.
      </p>

      <div className="atool__total">
        <strong>{size(total)}</strong>
        <span>held in {held.length} item{held.length === 1 ? '' : 's'}</span>
      </div>

      <ul className="atool__held">
        {held.map((h) => (
          <li key={h.key}>
            <span className="atool__heldname">{h.label}</span>
            <span className="atool__heldsize">{size(h.bytes)}</span>
          </li>
        ))}
        {held.length === 0 && (
          <li className="atool__empty">
            Nothing is stored — this browser is refusing local storage, so work
            lasts only until the tab closes.
          </li>
        )}
      </ul>

      <h4 className="atool__sub">Free some up</h4>
      <p className="atool__note">
        Boards, favourites and the sign-in are the owner’s and are never cleared
        from here — a board is deleted beside the board.
      </p>
      <button
        className="atool__clear"
        disabled={shareCount === 0}
        onClick={() => { clearShare(); setHeld(readStorage()) }}
      >
        Empty the share tray{shareCount > 0 ? ` (${shareCount})` : ''}
      </button>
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
