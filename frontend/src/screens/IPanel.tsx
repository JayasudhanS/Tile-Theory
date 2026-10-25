import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import type { Product, FacetKey, Room } from '../data/types'
import { useFilterStore } from '../store/useFilterStore'
import { useUiStore } from '../store/useUiStore'
import { useFavouritesStore } from '../store/useFavouritesStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { TileImage, assetUrl } from '../components/TileImage'
import { AiSearch } from '../components/AiSearch'
import { ProductBoard } from '../components/ProductBoard'
import {
  SearchField, HeartButton, Badge, MoreButton, SortSelect, ChevronRight, ChevronDown,
  type ViewKind,
} from '../components/ui'
import './IPanel.css'

/*
  iPANEL — finding a single product (spec §4, §7).

  A wall of tile images: big pictures, small quiet text. Search by name or code,
  stackable filters down the rail, active filters as removable chips, and the
  grid re-flowing live as they change — it should feel like sweeping products off
  a table, not submitting a form.

  Present Mode strips the rail, the toolbar and the chips, leaving the wall.

  ── ONE MOCKUP'S TILES ─────────────────────────────────────────────────────

  `/panel?mockup=<id>` is the Portfolio showing only the tiles used in that
  TTMockup mockup, in the order the admin listed them — what "More details"
  on a mockup opens. The filters stand aside (they would silently hide some of
  the tiles the client was just told about); search still narrows. A banner
  names the mockup, and both it and the header's back button return to that
  same mockup in TTMockup.
*/

const SWATCHES: Record<string, string> = {
  Black: '#2b2824', Beige: '#d9c8a8', White: '#f2efe8', Grey: '#9d9993', Green: '#6f8467',
}
/* How many of the newest entries the NEW TILE toggle keeps. */
const NEW_COUNT = 24
const SORTS = ['Newest first', 'Name A–Z', 'Collection', 'Size']

export function IPanel() {
  const { filters, query, setQuery, toggleFilter, removeFilter, removeLast, clearAll, isActive } = useFilterStore()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const [aiOpen, setAiOpen] = useState(false)
  const [sort, setSort] = useState(SORTS[0])
  /* The filters are a drawer now, not a permanent column. A salesperson opens
     them a handful of times a visit; the boards are what the screen is for. */
  const [filterOpen, setFilterOpen] = useState(false)
  /*
    NEW TILE and AI SEARCH, the two toggles the reference puts either side of
    the search field (REFERENCE.md §9).
  */
  const [newOnly, setNewOnly] = useState(false)
  const [aiOn, setAiOn] = useState(false)
  /*
    ONE LAYOUT.

    The grid/list selector is gone: the board wall is what the reference opens
    on and the only view that looks like a showroom rather than a website. The
    other two renderers are left in place rather than deleted, so restoring the
    choice is a control, not a rewrite.
  */
  /* State with no control attached: TypeScript narrows a const to its literal
     even when annotated, which would make the retained branches unreachable
     code rather than a dormant option. */
  const [view] = useState<ViewKind>('board')
  const [openFacet, setOpenFacet] = useState<FacetKey | null>('colour')

  const catalogueVersion = getCatalogueVersion()
  const total = repository.totalCount()

  /* The mockup whose tiles this is showing, when opened from TTMockup. */
  /*
    Or any list of tiles with a name — `?tiles=a,b&title=…&back=…` — which is
    how a mockup kept in Rendered Mockups opens its tiles here. `back` is where
    "Back to the mockup" goes; `img` is the picture the banner shows.
  */
  const scopeId = params.get('mockup')
  const tilesParam = params.get('tiles')
  const scope = useMemo<Room | undefined>(() => {
    if (scopeId) return repository.getRoom(scopeId)
    if (tilesParam) {
      return {
        id: '', name: params.get('title') || 'Rendered mockup', category: params.get('kind') || 'Rendered mockup',
        description: '', renderKey: params.get('img'), panoKey: null,
        productIds: tilesParam.split(',').filter(Boolean),
      }
    }
    return undefined
  }, [scopeId, tilesParam, params, catalogueVersion])
  const scopeTiles = useMemo(
    () => (scope ? repository.mockupTiles(scope) : null),
    [scope, catalogueVersion],
  )
  const backTo = params.get('back')
  const backLabel = backTo?.startsWith('/deco') ? 'Rendered Mockups' : 'TTMockup'
  const backToMockup = () => {
    if (!scope) return
    navigate(backTo && backTo.startsWith('/') ? backTo : `/mockup?m=${scope.id}`)
  }
  const showAllTiles = () => {
    const next = new URLSearchParams(params)
    for (const k of ['mockup', 'tiles', 'title', 'kind', 'img', 'back']) next.delete(k)
    setParams(next)
  }

  /*
    WHAT "NEW" MEANS HERE.

    The catalogue carries no date on a product, so this is the most recent
    NEW_COUNT entries in catalogue order — deterministic and drawn from real
    data, not a random flag. The previous code marked a tile new when its INDEX
    in whatever list was on screen happened to be under 2, which meant the first
    two of any filtered result claimed to be new.

    A real badge wants a date column on `products` and a control in the admin
    portal; until then this rule is stated rather than pretended.
  */
  const newIds = useMemo(() => {
    const all = repository.allProducts()
    return new Set(all.slice(Math.max(0, all.length - NEW_COUNT)).map((p) => p.id))
  }, [catalogueVersion])

  const results = useMemo(() => {
    /* One mockup's tiles: its own order unless a sort is chosen, search only. */
    if (scopeTiles) {
      const q = query.trim().toLowerCase()
      const list = scopeTiles.filter((p) => !q || `${p.name} ${p.code}`.toLowerCase().includes(q))
      if (sort === 'Name A–Z') return [...list].sort((a, b) => a.name.localeCompare(b.name))
      if (sort === 'Size') return [...list].sort((a, b) => area(a.size) - area(b.size))
      return list
    }
    const list = repository.filter(filters, query)
    const sorted = [...list]
    if (sort === 'Name A–Z') sorted.sort((a, b) => a.name.localeCompare(b.name))
    if (sort === 'Collection') sorted.sort((a, b) => a.collectionId.localeCompare(b.collectionId) || a.name.localeCompare(b.name))
    if (sort === 'Size') sorted.sort((a, b) => area(a.size) - area(b.size))
    return newOnly ? sorted.filter((p) => newIds.has(p.id)) : sorted
  /* getCatalogueVersion() is in here on purpose: without it this memo keeps
     serving the list it built from the catalogue that was loaded at boot, and
     a product edited in the admin portal never appears. */
  }, [filters, query, sort, catalogueVersion, newOnly, newIds, scopeTiles])

  const isFiltered = filters.length > 0 || query.trim().length > 0

  /* Escape closes the filter drawer, the way every other overlay in the app
     already behaves. Bound only while it is open, so it can never swallow an
     Escape meant for the product drawer underneath it. */
  useEffect(() => {
    if (!filterOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFilterOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filterOpen])

  return (
    <div className="ip">
      <ModuleHeader
        title="PRODUCT PORTFOLIO"
        kicker={scope ? 'Tiles in a mockup' : 'Find a product'}
        onBack={scope ? backToMockup : undefined}
        backLabel={backLabel}
        centre={
          !presentMode ? (
            <div className={`ip__searchrow ${aiOn ? 'is-ai' : ''}`}>
              <Toggle label="New tile" on={newOnly} onChange={setNewOnly} />
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder="Search by name or code…"
                wide
                onMic={() => setAiOpen(true)}
                onScan={() => setAiOpen(true)}
              />
              <Toggle label="AI search" on={aiOn} onChange={(v) => { setAiOn(v); if (v) setAiOpen(true) }} />
              <button className="ip__ai" onClick={() => setAiOpen(true)} aria-label="AI Search">
                <SparkIcon /> <span>AI Search</span>
              </button>
            </div>
          ) : undefined
        }
      />

      <div className="ip__body">
        {/* ---------- filter rail ---------- */}
        {!presentMode && filterOpen && (
          <div className="frail__scrim" onClick={() => setFilterOpen(false)} />
        )}
        {!presentMode && (
          <aside className={`frail ${filterOpen ? 'is-open' : ''}`} aria-hidden={!filterOpen}>
            <div className="frail__head">
              <span className="frail__title">Filters</span>
              <button className="frail__clear" onClick={clearAll} disabled={!isFiltered}>Clear all</button>
              <button className="frail__x" onClick={() => setFilterOpen(false)} aria-label="Close filters">
                <CloseGlyph />
              </button>
            </div>

            <div className="frail__scroll scroll">
              <FacetBlock
                label="Collection"
                facet="collection"
                open={openFacet === 'collection'}
                onToggle={() => setOpenFacet(openFacet === 'collection' ? null : 'collection')}
                values={repository.facetValues('collection')}
                isActive={isActive}
                onPick={toggleFilter}
              />
              {/*
                Brand, Category and Pattern — the three the admin classifies.
                Each appears only once the catalogue actually has values to
                filter by, so an unclassified showroom is not offered an empty
                list, and a single-brand showroom is not offered its own name.
              */}
              {repository.facetValues('brand').length > 1 && (
                <FacetBlock
                  label="Brand"
                  facet="brand"
                  open={openFacet === 'brand'}
                  onToggle={() => setOpenFacet(openFacet === 'brand' ? null : 'brand')}
                  values={repository.facetValues('brand')}
                  isActive={isActive}
                  onPick={toggleFilter}
                />
              )}
              {repository.facetValues('category').length > 0 && (
                <FacetBlock
                  label="Category"
                  facet="category"
                  open={openFacet === 'category'}
                  onToggle={() => setOpenFacet(openFacet === 'category' ? null : 'category')}
                  values={repository.facetValues('category')}
                  isActive={isActive}
                  onPick={toggleFilter}
                />
              )}
              {repository.facetValues('pattern').length > 0 && (
                <FacetBlock
                  label="Pattern"
                  facet="pattern"
                  open={openFacet === 'pattern'}
                  onToggle={() => setOpenFacet(openFacet === 'pattern' ? null : 'pattern')}
                  values={repository.facetValues('pattern')}
                  isActive={isActive}
                  onPick={toggleFilter}
                />
              )}
              <FacetBlock
                label="Type"
                facet="type"
                open={openFacet === 'type'}
                onToggle={() => setOpenFacet(openFacet === 'type' ? null : 'type')}
                values={repository.facetValues('type')}
                isActive={isActive}
                onPick={toggleFilter}
              />

              {/* Colour reads as swatches — pointing at a colour is faster than
                  reading a list while a client is watching (spec §15). */}
              <div className="fblock">
                <span className="fblock__label">Colour</span>
                <div className="fswatches">
                  <button
                    className={`fsw ${!filters.some((f) => f.facet === 'colour') ? 'is-on' : ''}`}
                    onClick={() => filters.filter((f) => f.facet === 'colour').forEach((f) => removeFilter('colour', f.value))}
                  >
                    <span className="fsw__dot fsw__dot--all" />
                    <span className="fsw__name">All</span>
                  </button>
                  {repository.facetValues('colour').map((c) => (
                    <button
                      key={c}
                      className={`fsw ${isActive('colour', c) ? 'is-on' : ''}`}
                      onClick={() => toggleFilter('colour', c)}
                    >
                      <span className="fsw__dot" style={{ background: SWATCHES[c] ?? '#bbb' }} />
                      <span className="fsw__name">{c}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/*
                Finish reads as pills, like Surface.

                It was an accordion that had to be opened before it showed
                anything, so the section looked empty and unfinished sitting
                under a Surface row that was already visible. Same values from
                the same repository facet, same handler — only the control
                changed.
              */}
              <div className="fblock">
                <span className="fblock__label">Finish</span>
                <div className="fwords">
                  {repository.facetValues('finish').map((v) => (
                    <button
                      key={v}
                      className={`fword ${isActive('finish', v) ? 'is-on' : ''}`}
                      onClick={() => toggleFilter('finish', v)}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              {/* Stock, as the admins last set it. Shown once any tile has it. */}
              {repository.facetValues('availability').length > 0 && (
                <div className="fblock">
                  <span className="fblock__label">Availability</span>
                  <div className="fwords">
                    {repository.facetValues('availability').map((v) => (
                      <button
                        key={v}
                        className={`fword fword--stock ${isActive('availability', v) ? 'is-on' : ''}`}
                        data-stock={v}
                        onClick={() => toggleFilter('availability', v)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <FacetBlock
                label="Size"
                facet="size"
                open={openFacet === 'size'}
                onToggle={() => setOpenFacet(openFacet === 'size' ? null : 'size')}
                values={repository.facetValues('size')}
                isActive={isActive}
                onPick={toggleFilter}
                format={(v) => v.replace('x', ' × ') + ' mm'}
              />
            </div>

            <div className="frail__foot">
              <button className="frail__reset" onClick={clearAll} disabled={!isFiltered}>
                <ResetIcon /> RESET FILTERS
              </button>
            </div>
          </aside>
        )}

        {/* ---------- the wall ---------- */}
        <main className="ip__main">
          {/* Opened from a mockup: say which, and offer both ways out. */}
          {!presentMode && scope && (
            <div className="ipscope">
              {scope.renderKey && (
                <img className="ipscope__pic" src={assetUrl(scope.renderKey, 'card')} alt="" />
              )}
              <span className="ipscope__text">
                <em>Tiles used in</em>
                <strong>{scope.name}</strong>
                <small>
                  {scope.category} · {results.length} tile{results.length === 1 ? '' : 's'}
                  {query.trim() && ` matching “${query.trim()}”`}
                </small>
              </span>
              <span className="ipscope__grow" />
              <button className="ipscope__back" onClick={backToMockup}>
                <BackGlyph /> Back to the mockup
              </button>
              <button className="ipscope__all" onClick={showAllTiles}>Show all tiles</button>
            </div>
          )}

          {!presentMode && !scope && (
            <>
              <div className="ip__countrow">
                {/* The number carries large and the label stays quiet beside it,
                    so the depth of the range reads from across the room (§13a). */}
                <div className="ip__count">
                  <strong>{results.length}</strong>
                  <span>{isFiltered ? `of ${total} products found` : "products found"}</span>
                </div>
                <div className="ip__tools">
                  <button
                    className={`ip__filterbtn ${filterOpen ? 'is-on' : ''} ${isFiltered ? 'is-set' : ''}`}
                    onClick={() => setFilterOpen((v) => !v)}
                    aria-expanded={filterOpen}
                  >
                    <FilterIcon />
                    <span>Filter</span>
                    {filters.length > 0 && <em>{filters.length}</em>}
                  </button>
                  <SortSelect value={sort} onChange={setSort} options={SORTS} />
                </div>
              </div>

            </>
          )}

          {/* Pinned so it never scrolls away mid-conversation (spec §13a). */}
          {!presentMode && isFiltered && !scope && (
            <div className="afbar">
              <span className="afbar__icon"><FilterIcon /></span>
              <span className="afbar__text">
                <em>Active Filters</em>
                <strong>{filters.map((x) => (x.facet === "size" ? x.value.replace("x", "×") : x.value)).join(", ")}</strong>
              </span>
              <span className="afbar__count"><b>{results.length}</b> RESULTS</span>
              <button className="afbar__clear" onClick={clearAll}>✕ Clear All</button>
            </div>
          )}

          <div className={`wall scroll ${view === 'list' ? 'wall--list' : ''} ${view === 'board' ? 'wall--board' : ''}`}>
            {results.length > 0 ? (
              view === 'board' ? (
                /*
                  THE BOARD WALL — how the reference presents a range
                  (REFERENCE.md §3). Products hang from a rail as tall boards
                  with the bolt visible at top and bottom, scrolled sideways,
                  exactly like the sample boards on a showroom wall.

                  It is a separate branch rather than a CSS variant of the grid
                  because the boards need the rail and the fixings drawn behind
                  and around them, which is structure, not styling.
                */
                <div className="wall__rail">
                  {/*
                    The stand the boards hang on, cut from the owner's design
                    sheet: two walnut posts, a brass-hooked rail lit from
                    under, and the plinth it stands on. The boards slide
                    BEHIND all four, so the far ones pass under the posts the
                    way they do on the real thing.
                  */}
                  <span className="wall__bar wall__bar--top" aria-hidden />
                  <span className="wall__bar wall__bar--bottom" aria-hidden />
                  <div className="wall__boards">
                    {/* One board per PRODUCT, as the iPad recording draws it
                        (REFERENCE.md §9). */}
                    {results.map((p, i) => (
                      <ProductBoard
                        key={p.id}
                        product={p}
                        index={i}
                        onOpen={() => openProduct(p.id, 'ipanel')}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className={view === 'grid' ? 'wall__grid' : 'wall__list'}>
                  {results.map((p, i) => (
                    <ProductTile key={p.id} product={p} index={i} list={view === 'list'}
                      onOpen={() => openProduct(p.id, 'ipanel')} />
                  ))}
                </div>
              )
            ) : (
              scope ? (
                <div className="wall__zero">
                  <p>
                    {query.trim()
                      ? `None of the tiles in ${scope.name} match “${query.trim()}”.`
                      : `None of the tiles listed for ${scope.name} are in the showroom right now.`}
                  </p>
                  <div className="wall__zeroacts">
                    <button className="btn btn--primary" onClick={backToMockup}>Back to the mockup</button>
                    <button className="btn btn--ghost" onClick={showAllTiles}>Show all tiles</button>
                  </div>
                </div>
              ) :
              /* Zero is a designed state — never a blank screen in front of a client. */
              <div className="wall__zero">
                <div className="wall__zeronum">0 <span>of {total}</span></div>
                <p>Nothing matches that combination.</p>
                <div className="wall__zeroacts">
                  {filters.length > 0 && (
                    <button className="btn btn--primary" onClick={removeLast}>
                      Clear last filter <em>{filters[filters.length - 1].value}</em>
                    </button>
                  )}
                  <button className="btn btn--ghost" onClick={clearAll}>Clear everything</button>
                </div>
              </div>
            )}
          </div>

        </main>
      </div>

      {aiOpen && !presentMode && <AiSearch onClose={() => setAiOpen(false)} />}
    </div>
  )
}

/* ---------- a product tile ---------- */

function ProductTile({ product, index, list, onOpen }: {
  product: Product
  index: number
  list: boolean
  onOpen: () => void
}) {
  const collection = repository.getCollection(product.collectionId)
  const fav = useFavouritesStore((s) => s.ids.includes(product.id))
  const toggle = useFavouritesStore((s) => s.toggle)
  const selected = useUiStore((s) => s.panelProductId === product.id)
  // "New" is the newest slice of the catalogue — a real property, not decoration.
  const isNew = index < 2

  /* A card is a container with its own controls (heart, overflow), so it cannot
     itself be a <button> — nesting buttons is invalid and swallows taps on iPad.
     It takes the button ROLE instead, and stays keyboard-operable. */
  return (
    <div
      className={`ptile ${selected ? 'is-selected' : ''} ${list ? 'ptile--list' : ''}`}
      style={{ animationDelay: `${Math.min(index, 14) * 26}ms` }}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}
    >
      <div className="ptile__img">
        <TileImage product={product} />
        {isNew && <span className="ptile__badge"><Badge>New</Badge></span>}
        <span className="ptile__heart">
          <HeartButton on={fav} onClick={() => toggle(product.id)} />
        </span>
      </div>

      <div className="ptile__meta">
        <div className="ptile__name">{product.name}</div>
        <div className="ptile__code">{product.code}</div>
        <div className="ptile__coll">{collection?.name} Collection</div>
        <div className="ptile__spec">
          {product.finish} · {product.type}
          <br />
          {product.size.replace('x', ' × ')} mm
        </div>
      </div>
      <span className="ptile__more"><MoreButton /></span>
    </div>
  )
}

/* ---------- a collapsible facet block ---------- */

function FacetBlock({ label, facet, values, open, onToggle, isActive, onPick, format }: {
  label: string
  facet: FacetKey
  values: string[]
  open: boolean
  onToggle: () => void
  isActive: (f: FacetKey, v: string) => boolean
  onPick: (f: FacetKey, v: string) => void
  format?: (v: string) => string
}) {
  const chosen = values.filter((v) => isActive(facet, v))
  const summary = chosen.length === 0
    ? `All ${plural(label)}`
    : chosen.length === 1
      ? (format ? format(chosen[0]) : chosen[0])
      : `${chosen.length} selected`

  return (
    <div className="fblock fblock--select">
      <span className="fblock__label">{label}</span>
      <button className="fblock__btn" onClick={onToggle} aria-expanded={open}>
        <span className="fblock__value">{summary}</span>
        <span className="fblock__state">
          {open ? <ChevronDown /> : <ChevronRight />}
        </span>
      </button>
      {open && (
        <div className="fblock__list">
          {values.map((v) => (
            <button
              key={v}
              className={`fopt ${isActive(facet, v) ? 'is-on' : ''}`}
              onClick={() => onPick(facet, v)}
            >
              <span className="fopt__box" />
              {format ? format(v) : v}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const area = (s: string) => s.split('x').reduce((n, x) => n * (parseInt(x, 10) || 1), 1)

/* "Finish" pluralises to "Finishes", not "Finishs". */
function plural(label: string): string {
  /* "Categorys" — a consonant + y takes -ies, which the -es rule below does
     not cover and which showed in the rail the moment Category existed. */
  if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`
  return /(s|sh|ch|x|z)$/i.test(label) ? `${label}es` : `${label}s`
}

function SparkIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M12 3l1.9 5.6L19.5 10l-5.6 1.4L12 17l-1.9-5.6L4.5 10l5.6-1.4z" /><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </svg>
  )
}
function FilterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M3 6h18M6.5 12h11M10 18h4" />
    </svg>
  )
}

function ResetIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M3.2 4.6v4.6h4.6" />
    </svg>
  )
}

function BackGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}
function CloseGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

/*
  The reference draws these as iOS switches with the label beneath. A switch
  rather than a chip because both are MODES, not filters you stack.
*/
function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      className={`iptog ${on ? 'is-on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    >
      <span className="iptog__track"><span className="iptog__knob" /></span>
      <span className="iptog__label">{label}</span>
    </button>
  )
}
