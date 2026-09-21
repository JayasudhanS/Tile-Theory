import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Product } from '../data/types'
import { repository, getCatalogueVersion } from '../data/repository'
import { useUiStore } from '../store/useUiStore'
import { useFavouritesStore } from '../store/useFavouritesStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { TileImage } from '../components/TileImage'
import { SearchField, HeartButton } from '../components/ui'
import './MaterialShelf.css'

/*
  THE MATERIAL SHELF — Decode Corner's library (REFERENCE.md §8a).

  The reference lays its materials out on WOODEN SHELVES as rounded swatch
  cards, and selecting one fills a panel on the left with its specification:

      FLICKER MUSTARD                    167
      Surface      Glossy, matt
      Size         800x3200, 1600x3200, 800x26…
      Collection   Fragmenta Collection
      Type         Terrazzo

  That layout is right and this keeps it. Three things are deliberately better:

  · THE SHELF FILTERS ITSELF. The reference offers a dropdown; here the facets
    that actually exist in the current results are shown as chips, so a filter
    that would empty the shelf is never offered in the first place.

  · THE PANEL IS ALWAYS ANSWERED. With nothing selected it shows what the shelf
    is holding rather than an empty box, so the screen never has a dead half.

  · A MATERIAL CAN LEAVE. The reference's library is a place to look; from here
    a material goes straight into a board, a room or the favourites, because
    looking at it was never the point.
*/

type Facet = { key: 'type' | 'finish' | 'colour'; label: string }
const FACETS: Facet[] = [
  { key: 'type', label: 'Material' },
  { key: 'finish', label: 'Finish' },
  { key: 'colour', label: 'Colour' },
]

export function MaterialShelf() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)

  const [query, setQuery] = useState('')
  const [facet, setFacet] = useState<Facet['key']>('type')
  const [value, setValue] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const version = getCatalogueVersion()
  const all = useMemo(() => repository.allProducts(), [version])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((p) => {
      if (value && p[facet] !== value) return false
      if (!q) return true
      return `${p.name} ${p.code} ${p.type}`.toLowerCase().includes(q)
    })
  }, [all, query, facet, value])

  /*
    Only the values still present in the unfiltered-by-this-facet set. Offering
    a chip that empties the shelf is offering a dead end.
  */
  const values = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q ? all.filter((p) => `${p.name} ${p.code} ${p.type}`.toLowerCase().includes(q)) : all
    const counts = new Map<string, number>()
    for (const p of base) counts.set(p[facet], (counts.get(p[facet]) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [all, facet, query])

  const selected = selectedId ? shown.find((p) => p.id === selectedId) ?? null : null

  return (
    <div className="msh">
      <ModuleHeader
        title="Materials"
        kicker="Decode Corner · library"
        onBack={() => navigate('/deco')}
        backLabel="Decode Corner"
        centre={
          !presentMode
            ? <SearchField value={query} onChange={setQuery} placeholder="Search materials by name, code or type…" />
            : undefined
        }
      />

      <div className="msh__body">
        {!presentMode && (
          <SpecPanel
            product={selected}
            total={shown.length}
            all={all.length}
            onOpen={(id) => openProduct(id, 'materials')}
            onClear={() => setSelectedId(null)}
          />
        )}

        <main className="msh__main">
          {!presentMode && (
            <div className="msh__filters">
              <div className="msh__facets" role="group" aria-label="Group by">
                {FACETS.map((f) => (
                  <button
                    key={f.key}
                    className={`msh__facet ${facet === f.key ? 'is-on' : ''}`}
                    onClick={() => { setFacet(f.key); setValue(null) }}
                    aria-pressed={facet === f.key}
                  >{f.label}</button>
                ))}
              </div>

              <div className="msh__values scroll">
                <button
                  className={`msh__val ${value === null ? 'is-on' : ''}`}
                  onClick={() => setValue(null)}
                >All <em>{shown.length}</em></button>
                {values.map(([v, n]) => (
                  <button
                    key={v}
                    className={`msh__val ${value === v ? 'is-on' : ''}`}
                    onClick={() => setValue(value === v ? null : v)}
                  >{v} <em>{n}</em></button>
                ))}
              </div>
            </div>
          )}

          <div className="msh__rack scroll">
            {shown.length === 0 ? (
              <div className="msh__zero">
                <strong>Nothing on the shelf</strong>
                <p>No material matches that. Clear the filter or search for something else.</p>
                <button onClick={() => { setQuery(''); setValue(null) }}>Clear everything</button>
              </div>
            ) : (
              /*
                ONE grid, with the planks painted behind it at the row pitch.

                Chunking into rows of six in JavaScript looked simpler and was
                wrong: at a narrower window the grid drops to four columns, so a
                six-item chunk wraps onto two lines and one plank ends up
                holding both of them. Painting the planks as a repeating
                gradient means the shelves follow whatever the grid decides.
                Same fix as the iShelf bookcase.
              */
              <div className="msh__row">
                {shown.map((p) => (
                  <Swatch
                    key={p.id}
                    product={p}
                    selected={p.id === selectedId}
                    onSelect={() => setSelectedId(p.id === selectedId ? null : p.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ swatch */

function Swatch({ product, selected, onSelect }: {
  product: Product
  selected: boolean
  onSelect: () => void
}) {
  const fav = useFavouritesStore((s) => s.ids.includes(product.id))
  const toggle = useFavouritesStore((s) => s.toggle)

  return (
    <div
      className={`swatch ${selected ? 'is-on' : ''}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}
      title={product.name}
    >
      <span className="swatch__face">
        <TileImage product={product} />
      </span>
      <span className="swatch__heart">
        <HeartButton on={fav} onClick={() => toggle(product.id)} label={`Favourite ${product.name}`} />
      </span>
      <span className="swatch__name">{product.name}</span>
    </div>
  )
}

/* -------------------------------------------------------------- spec panel */

function SpecPanel({ product, total, all, onOpen, onClear }: {
  product: Product | null
  total: number
  all: number
  onOpen: (id: string) => void
  onClear: () => void
}) {
  const navigate = useNavigate()

  /*
    Nothing selected is a STATE, not a gap. The reference leaves this half of
    the screen empty until something is picked; showing what the shelf is
    holding costs nothing and means the panel is never dead.
  */
  if (!product) {
    return (
      <aside className="mspec mspec--idle">
        <span className="mspec__kicker">The shelf</span>
        <strong className="mspec__idlenum">{total}</strong>
        <p className="mspec__idletext">
          {total === all
            ? 'materials in the library'
            : <>of <b>{all}</b> materials showing</>}
        </p>
        <p className="mspec__hint">Tap any swatch to read its specification.</p>
      </aside>
    )
  }

  const collection = repository.getCollection(product.collectionId)

  return (
    <aside className="mspec">
      <div className="mspec__face">
        <TileImage product={product} detail />
      </div>

      <div className="mspec__head">
        <h2>{product.name}</h2>
        <span className="mspec__code">{product.code}</span>
      </div>

      <dl className="mspec__rows">
        <div><dt>Finish</dt><dd>{product.finish}</dd></div>
        <div><dt>Size</dt><dd>{product.size.replace('x', ' × ')} mm</dd></div>
        <div><dt>Collection</dt><dd>{collection?.name ?? '—'} Collection</dd></div>
        <div><dt>Type</dt><dd>{product.type}</dd></div>
        <div><dt>Colour</dt><dd>{product.colour}</dd></div>
      </dl>

      {/*
        A material can LEAVE the library. This is the part the reference does
        not have, and the reason the screen exists: nobody browses a sample
        shelf for its own sake.
      */}
      <div className="mspec__acts">
        <button className="mspec__primary" onClick={() => onOpen(product.id)}>Full details</button>
        <button onClick={() => navigate('/mockup')}>Room mockups</button>
        <button onClick={() => navigate('/deco/moodboard?edit=1')}>Add to a board</button>
      </div>

      <button className="mspec__clear" onClick={onClear}>Clear selection</button>
    </aside>
  )
}
