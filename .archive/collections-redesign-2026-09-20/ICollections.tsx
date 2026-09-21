import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Collection, Product } from '../data/types'
import { repository, getCatalogueVersion } from '../data/repository'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { collectionColour } from '../data/collectionColours'
import { ModuleHeader } from '../components/ModuleHeader'
import { SceneArt } from '../components/SceneArt'
import { TileImage, assetUrl } from '../components/TileImage'
import { SearchField, SortSelect, ViewToggle, type ViewKind } from '../components/ui'
import './ICollections.css'

/*
  iCOLLECTION — Concept Based Studio.

  The screen has THREE independent scroll directions, and that is deliberate
  rather than accidental:

    · the collections scroll SIDEWAYS, as a carousel
    · the page scrolls DOWN, into the products of whichever is selected
    · the detail drawer scrolls DOWN on its own, without moving the page

  A grid of collections would have been simpler and would have lost the thing
  that matters: a customer is choosing between a handful of IDEAS, and swiping
  through them one at a time is how that choice is actually made. The partly
  visible card at the right edge is not a clipping bug — it is the only honest
  way to say "there are more" without a scrollbar.

  Everything numeric here is derived from the products in the collection —
  sizes, colours, finishes, the swatches. Nothing is authored twice.
*/

const SORTS = ['Newest first', 'Name A–Z', 'Most products']

interface CollectionFacts {
  products: Product[]
  sizes: string[]
  colours: string[]
  finishes: string[]
}

/* One pass over a collection's products answers every count on the card, in the
   drawer and in the filter chips. Computing them separately is how a card ends
   up saying "3 colours" beside a drawer saying four. */
function factsFor(collection: Collection): CollectionFacts {
  const products = repository.productsInCollection(collection.id)
  const uniq = (get: (p: Product) => string) =>
    [...new Set(products.map(get).filter(Boolean))]
  return {
    products,
    sizes: uniq((p) => p.size).sort((a, b) => area(a) - area(b)),
    colours: uniq((p) => p.colour).sort(),
    finishes: uniq((p) => p.finish).sort(),
  }
}

const area = (s: string) => {
  const [w, h] = s.split('x').map(Number)
  return (w || 0) * (h || 0)
}
const fmtSize = (s: string) => `${s.replace('x', ' × ')} mm`

export function ICollections() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)

  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(SORTS[0])
  const [view, setView] = useState<ViewKind>('grid')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [filters, setFilters] = useState<{ colour?: string; finish?: string; size?: string }>({})

  const rail = useRef<HTMLDivElement>(null)
  const [atIndex, setAtIndex] = useState(0)

  const version = getCatalogueVersion()
  const all = useMemo(() => repository.allCollections(), [version])
  const allIds = useMemo(() => all.map((c) => c.id), [all])

  const collections = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = all.filter((c) => !q || c.name.toLowerCase().includes(q))
    const sorted = [...list]
    if (sort === 'Name A–Z') sorted.sort((a, b) => a.name.localeCompare(b.name))
    if (sort === 'Most products') {
      sorted.sort((a, b) =>
        repository.productsInCollection(b.id).length - repository.productsInCollection(a.id).length)
    }
    return sorted
  }, [all, query, sort, version])

  /*
    Open on the first collection ONCE, on arrival — the drawer is a third of the
    screen and showing it blank is showing nothing twice.

    The ref stops it re-firing: a search that filters the selected collection
    out would otherwise silently jump the drawer to whatever now sits first,
    which is not what clearing a search should do.
  */
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || selectedId || collections.length === 0) return
    opened.current = true
    setSelectedId(collections[0].id)
  }, [collections, selectedId])

  const selected = collections.find((c) => c.id === selectedId) ?? null
  const facts = useMemo(() => (selected ? factsFor(selected) : null), [selected, version])

  /* Which card is under the left edge — drives the position indicator. */
  const onRailScroll = () => {
    const el = rail.current
    if (!el) return
    const card = el.querySelector<HTMLElement>('.ccard')
    if (!card) return
    const step = card.offsetWidth + 16
    setAtIndex(Math.round(el.scrollLeft / step))
  }

  const nudge = (dir: 1 | -1) => {
    const el = rail.current
    if (!el) return
    const card = el.querySelector<HTMLElement>('.ccard')
    const step = card ? (card.offsetWidth + 16) * 2 : 560
    el.scrollBy({ left: step * dir, behavior: 'smooth' })
  }

  /* Products of the selected collection, narrowed by the chips. */
  const products = useMemo(() => {
    if (!facts) return []
    return facts.products.filter((p) =>
      (!filters.colour || p.colour === filters.colour)
      && (!filters.finish || p.finish === filters.finish)
      && (!filters.size || p.size === filters.size))
  }, [facts, filters])

  useEffect(() => { setFilters({}) }, [selectedId])

  const chip = (key: keyof typeof filters, value: string | null) =>
    setFilters((f) => ({ ...f, [key]: value ?? undefined }))

  return (
    <div className="cols">
      <ModuleHeader
        title="iCollection"
        kicker="Explore a collection"
        centre={!presentMode
          ? <SearchField value={query} onChange={setQuery} placeholder="Search collections by name…" />
          : undefined}
      />

      <div className="cols__body">
        <main className="cols__main scroll">
          {!presentMode && (
            <div className="cols__toolbar">
              <div className="cols__count">
                <strong>{collections.length}</strong>
                <span>{collections.length === 1 ? 'collection' : 'collections'}</span>
              </div>
              <div className="cols__tools">
                <SortSelect value={sort} onChange={setSort} options={SORTS} />
                <ViewToggle view={view} onChange={setView} />
              </div>
            </div>
          )}

          {collections.length === 0 ? (
            <div className="cols__zero">
              <strong>{query ? `No collections match “${query}”` : 'No collections available'}</strong>
              {query && <button onClick={() => setQuery('')}>Clear search</button>}
            </div>
          ) : (
            <>
              {/* ---------------------------------------------- the carousel */}
              <div className="cols__stage">
                <button className="cols__nudge cols__nudge--l" onClick={() => nudge(-1)}
                  aria-label="Previous collections">‹</button>

                <div className={`cols__rail ${view === 'list' ? 'cols__rail--list' : ''}`}
                  ref={rail} onScroll={onRailScroll}>
                  {collections.map((c, i) => (
                    <CollectionCard
                      key={c.id}
                      collection={c}
                      allIds={allIds}
                      index={i}
                      list={view === 'list'}
                      active={selectedId === c.id}
                      onSelect={() => setSelectedId(c.id)}
                      onOpen={() => navigate(`/collection/${c.id}`)}
                    />
                  ))}
                </div>

                <button className="cols__nudge cols__nudge--r" onClick={() => nudge(1)}
                  aria-label="More collections">›</button>
              </div>

              {view === 'grid' && collections.length > 1 && (
                <div className="cols__ticks" aria-hidden>
                  {collections.map((c, i) => (
                    <span key={c.id} className={i === atIndex ? 'is-on' : ''} />
                  ))}
                </div>
              )}

              {/* ------------------------------------------- the products */}
              {selected && facts && !presentMode && (
                <section className="cols__products">
                  <h2 className="cols__sechead">Explore products in this collection</h2>

                  <div className="cols__filters">
                    <ChipRow label="Colour" values={facts.colours}
                      value={filters.colour ?? null} onPick={(v) => chip('colour', v)} />
                    <ChipRow label="Finish" values={facts.finishes}
                      value={filters.finish ?? null} onPick={(v) => chip('finish', v)} />
                    <ChipRow label="Size" values={facts.sizes} format={(v) => v.replace('x', '×')}
                      value={filters.size ?? null} onPick={(v) => chip('size', v)} />
                  </div>

                  {products.length === 0 ? (
                    <p className="cols__noproducts">
                      Nothing in {selected.name} matches that combination.
                      <button onClick={() => setFilters({})}>Clear filters</button>
                    </p>
                  ) : (
                    <div className="cols__grid">
                      {products.map((p) => (
                        <ProductCard key={p.id} product={p}
                          onOpen={() => openProduct(p.id, 'icollection')} />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>

        {selected && facts && !presentMode && (
          <CollectionDrawer
            collection={selected}
            facts={facts}
            allIds={allIds}
            onOpenProduct={(id) => openProduct(id, 'icollection')}
            onViewAll={() => navigate(`/collection/${selected.id}`)}
            onRoom={() => navigate('/mockup')}
            onShare={() => openShare({ kind: 'collection', collectionId: selected.id })}
          />
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------ filter chips */

function ChipRow({ label, values, value, onPick, format }: {
  label: string
  values: string[]
  value: string | null
  onPick: (v: string | null) => void
  format?: (v: string) => string
}) {
  if (values.length < 2) return null
  return (
    <div className="chiprow">
      <span className="chiprow__label">{label}</span>
      <div className="chiprow__set scroll">
        <button className={`chip ${value === null ? 'is-on' : ''}`} onClick={() => onPick(null)}>All</button>
        {values.map((v) => (
          <button key={v} className={`chip ${value === v ? 'is-on' : ''}`}
            onClick={() => onPick(value === v ? null : v)}>
            {format ? format(v) : v}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------- collection card */

function CollectionCard({ collection, allIds, index, list, active, onSelect, onOpen }: {
  collection: Collection
  allIds: string[]
  index: number
  list: boolean
  active: boolean
  onSelect: () => void
  onOpen: () => void
}) {
  const facts = useMemo(() => factsFor(collection), [collection])
  const colour = collectionColour(collection.id, allIds)

  /* Container, not a <button> — it carries its own favourite and arrow, and
     nesting buttons is invalid and swallows taps on iPad. */
  return (
    <article
      className={`ccard ${active ? 'is-active' : ''} ${list ? 'ccard--list' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms`, ['--tone' as string]: colour.bg }}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen() }
        if (e.key === ' ') { e.preventDefault(); onSelect() }
      }}
    >
      {/*
        A material scene tinted by the collection's own hue, not a flat colour
        block. The tone still carries the identity; the imagery stops four
        collections reading as four paint chips.
      */}
      <span className="ccard__scene" aria-hidden>
        <SceneArt kind="collection" products={facts.products.slice(0, 5)} seed={index * 13 + 7} />
        <span className="ccard__tone" />
      </span>

      <span className="ccard__count">{facts.products.length}</span>
      {active && <span className="ccard__tick" aria-hidden><TickIcon /></span>}

      <span className="ccard__title">
        <strong>{collection.name}</strong>
        <em>Collection</em>
      </span>

      {/* Real product faces — the evidence behind the name. */}
      <span className="ccard__swatches" aria-hidden>
        {facts.products.slice(0, 5).map((p) => (
          <span key={p.id} className="ccard__swatch"><TileImage product={p} /></span>
        ))}
      </span>

      <span className="ccard__meta">
        <span>
          {facts.sizes.length} size{facts.sizes.length === 1 ? '' : 's'}
          {' · '}{facts.colours.length} colour{facts.colours.length === 1 ? '' : 's'}
          {' · '}{facts.finishes.length} finish{facts.finishes.length === 1 ? '' : 'es'}
        </span>
        <button className="ccard__go" onClick={(e) => { e.stopPropagation(); onOpen() }}
          aria-label={`Open ${collection.name}`}>›</button>
      </span>
    </article>
  )
}

/* ------------------------------------------------------------ product card */

function ProductCard({ product, onOpen }: { product: Product; onOpen: () => void }) {
  return (
    <article className="pcard" role="button" tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}>
      <span className="pcard__face">
        <TileImage product={product} />
      </span>
      <span className="pcard__meta">
        <span className="pcard__top">
          <strong>{product.name}</strong>
          <em>{product.code}</em>
        </span>
        <span className="pcard__spec">{product.finish} · {fmtSize(product.size)}</span>
      </span>
    </article>
  )
}

/* --------------------------------------------------------------- the drawer */

function CollectionDrawer({ collection, facts, allIds, onOpenProduct, onViewAll, onRoom, onShare }: {
  collection: Collection
  facts: CollectionFacts
  allIds: string[]
  onOpenProduct: (id: string) => void
  onViewAll: () => void
  onRoom: () => void
  onShare: () => void
}) {
  const colour = collectionColour(collection.id, allIds)

  /* A real photograph when the catalogue has one — the widest image any product
     in this collection carries. Otherwise the generated scene, which is a
     placeholder that at least looks composed. */
  const hero = useMemo(() => {
    const shot = facts.products.find((p) => p.applicationKey)
    return shot?.applicationKey ? assetUrl(shot.applicationKey, 'full') : null
  }, [facts])

  return (
    <aside className="cdrw" style={{ ['--tone' as string]: colour.bg }}>
      <div className="cdrw__hero">
        {hero
          ? <img className="cdrw__heroart" src={hero} alt="" />
          : <SceneArt className="cdrw__heroart" kind="collection" products={facts.products.slice(0, 5)} seed={31} />}
        <span className="cdrw__herotone" />
        <div className="cdrw__title">
          <strong>{collection.name}</strong>
          <em>Collection</em>
        </div>
      </div>

      <div className="cdrw__scroll scroll">
        <p className="cdrw__story">{collection.story}</p>

        <dl className="cdrw__stats">
          <div><dt>Products</dt><dd>{facts.products.length}</dd></div>
          <div><dt>Sizes</dt><dd>{facts.sizes.length}</dd></div>
          <div><dt>Colours</dt><dd>{facts.colours.length}</dd></div>
          <div><dt>Finishes</dt><dd>{facts.finishes.length}</dd></div>
        </dl>

        <h3 className="cdrw__sec">Available sizes</h3>
        <div className="cdrw__pills">
          {facts.sizes.map((s) => <span key={s} className="cdrw__pill">{fmtSize(s)}</span>)}
        </div>

        <h3 className="cdrw__sec">Collection colours</h3>
        <div className="cdrw__colours">
          {facts.colours.map((c) => {
            /* A real face in that colour beats a swatch of flat paint — the
               customer is choosing a material, not a Pantone. */
            const sample = facts.products.find((p) => p.colour === c)
            return (
              <span key={c} className="cdrw__colour" title={c}>
                {sample ? <TileImage product={sample} /> : null}
                <em>{c}</em>
              </span>
            )
          })}
        </div>

        <h3 className="cdrw__sec cdrw__sec--row">
          Top products
          <button onClick={onViewAll}>View all</button>
        </h3>
        <div className="cdrw__top">
          {facts.products.slice(0, 4).map((p) => (
            <button key={p.id} className="cdrw__prod" onClick={() => onOpenProduct(p.id)}>
              <span className="cdrw__prodface"><TileImage product={p} /></span>
              <strong>{p.name}</strong>
              <em>{p.code}</em>
            </button>
          ))}
        </div>
      </div>

      {/* Fixed at the foot: these are the three things a collection is FOR. */}
      <footer className="cdrw__acts">
        <button onClick={onViewAll}><GridIcon /> View products</button>
        <button onClick={onRoom}><RoomIcon /> Room mockups</button>
        <button className="cdrw__primary" onClick={onShare}><ShareIcon /> Share / QR</button>
      </footer>
    </aside>
  )
}

/* ------------------------------------------------------------------ glyphs */

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function TickIcon() { return <svg viewBox="0 0 24 24" {...G}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
function GridIcon() { return <svg viewBox="0 0 24 24" {...G}><rect x="3.5" y="3.5" width="7" height="7" rx="1.3" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.3" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.3" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.3" /></svg> }
function RoomIcon() { return <svg viewBox="0 0 24 24" {...G}><rect x="2.5" y="4" width="19" height="13" rx="1.5" /><path d="M2.5 17l4-4 3 2.5 4-4.5 8 6" /><circle cx="8" cy="8.5" r="1.5" /></svg> }
function ShareIcon() { return <svg viewBox="0 0 24 24" {...G}><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
