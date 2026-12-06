import { useMemo, useRef, useState } from 'react'
import type { Product, FacetKey } from '../data/types'
import { repository } from '../data/repository'
import { TileImage } from './TileImage'
import { useUiStore } from '../store/useUiStore'
import './MaterialLibrary.css'
import { feet } from '../data/trayLayout'

/*
  THE MATERIAL LIBRARY (spec §15, diagram §10).

  The same products as iPanel, shown as sample cards as if they were sitting on a
  shelf. It is one component used everywhere a material is chosen — Moodboard,
  Free Style, the laying planner and IVA — so the owner learns one set of
  filters, and the library can never drift from the catalogue.

  Colour reads as swatches, not a dropdown: the client is watching, and pointing
  at a colour is faster than reading a list (spec §15).

  Tap adds the material to the design. Tap-and-HOLD opens the Product
  Information Panel, which is how the owner answers "what actually is that?"
  without leaving the design (spec §15).
*/

const SWATCH: Record<string, string> = {
  Black: '#2b2824', Beige: '#d9c8a8', White: '#efece5', Grey: '#9d9993', Green: '#6f8467',
}

const FACETS: { key: FacetKey; label: string }[] = [
  { key: 'type', label: 'Type' },
  { key: 'collection', label: 'Collection' },
  { key: 'size', label: 'Size' },
]

export function MaterialLibrary({
  onPick,
  pool,
  title = 'Material Library',
  activeProductId,
  compact = false,
}: {
  onPick: (product: Product) => void
  /** Restrict the shelf to these materials instead of the whole catalogue. */
  pool?: Product[]
  title?: string
  activeProductId?: string | null
  compact?: boolean
}) {
  const [query, setQuery] = useState('')
  const [colour, setColour] = useState<string | null>(null)
  const [facet, setFacet] = useState<{ key: FacetKey; value: string } | null>(null)
  const [openFacet, setOpenFacet] = useState<FacetKey | null>(null)
  const openProduct = useUiStore((s) => s.openProduct)
  const holdRef = useRef<number>()

  const all = pool ?? repository.allProducts()

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((p) => {
      if (colour && p.colour !== colour) return false
      if (facet) {
        const v = facet.key === 'collection'
          ? repository.getCollection(p.collectionId)?.name
          : (p as unknown as Record<string, string>)[facet.key]
        if (v !== facet.value) return false
      }
      if (q && !`${p.name} ${p.code}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [all, query, colour, facet])

  const colours = useMemo(() => [...new Set(all.map((p) => p.colour))].sort(), [all])
  const filtered = Boolean(colour || facet || query.trim())

  return (
    <aside className={`mlib ${compact ? 'mlib--compact' : ''}`}>
      <div className="mlib__head">
        <div className="mlib__titlerow">
          <span className="caps">{title}</span>
          <span className="mlib__count">
            {filtered ? `${results.length} of ${all.length}` : `${all.length}`} materials
          </span>
        </div>

        <div className="mlib__search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" />
          </svg>
          <input name="material-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search materials"
            spellCheck={false}
            autoComplete="off"
          />
          {query && <button onClick={() => setQuery('')} aria-label="Clear">✕</button>}
        </div>

        {/* Colour as swatches — All, then one dot per colour in the pool. */}
        <div className="mlib__swatches">
          <button
            className={`mswatch ${colour === null ? 'is-on' : ''}`}
            onClick={() => setColour(null)}
          >
            <span className="mswatch__all">All</span>
          </button>
          {colours.map((c) => (
            <button
              key={c}
              className={`mswatch ${colour === c ? 'is-on' : ''}`}
              onClick={() => setColour(colour === c ? null : c)}
              title={c}
            >
              <span className="mswatch__dot" style={{ background: SWATCH[c] ?? '#bbb' }} />
              <span className="mswatch__name">{c}</span>
            </button>
          ))}
        </div>

        <div className="mlib__facets">
          {FACETS.map(({ key, label }) => {
            const on = facet?.key === key
            return (
              <div className="mfacet" key={key}>
                <button
                  className={`mfacet__btn ${on ? 'is-on' : ''}`}
                  onClick={() => setOpenFacet(openFacet === key ? null : key)}
                >
                  {on ? facet.value : label}
                  <Chevron open={openFacet === key} />
                </button>
                {openFacet === key && (
                  <div className="mfacet__menu">
                    <button onClick={() => { setFacet(null); setOpenFacet(null) }}>Any {label.toLowerCase()}</button>
                    {repository.facetValues(key).map((v) => (
                      <button
                        key={v}
                        className={facet?.key === key && facet.value === v ? 'is-on' : ''}
                        onClick={() => { setFacet({ key, value: v }); setOpenFacet(null) }}
                      >
                        {key === 'size' ? v.replace('x', ' × ') : v}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="mlib__shelf scroll">
        {results.length === 0 ? (
          <div className="mlib__zero">
            <p>No materials match.</p>
            <button onClick={() => { setQuery(''); setColour(null); setFacet(null) }}>Clear filters</button>
          </div>
        ) : (
          results.map((p) => (
            <button
              key={p.id}
              className={`mcardx ${activeProductId === p.id ? 'is-on' : ''}`}
              onClick={() => onPick(p)}
              onPointerDown={() => {
                holdRef.current = window.setTimeout(() => openProduct(p.id, 'library'), 550)
              }}
              onPointerUp={() => clearTimeout(holdRef.current)}
              onPointerLeave={() => clearTimeout(holdRef.current)}
              onContextMenu={(e) => { e.preventDefault(); openProduct(p.id, 'library') }}
              title={`${p.name} — tap to add, hold for details`}
            >
              <span className="mcardx__img"><TileImage product={p} /></span>
              <span className="mcardx__name">{p.name}</span>
              <span className="mcardx__meta">{feet(p.size)}</span>
            </button>
          ))
        )}
      </div>

      <p className="mlib__hint">Tap to add · hold for details</p>
    </aside>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
      style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .18s' }}>
      <path d="M5 9l7 7 7-7" />
    </svg>
  )
}
