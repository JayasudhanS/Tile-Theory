import { useEffect, useState } from 'react'
import { useUiStore } from '../store/useUiStore'
import { repository } from '../data/repository'
import { AVAILABILITY_LABEL, type Product } from '../data/types'
import { TileImage, assetUrl } from './TileImage'
import './ProductInfoPanel.css'
import { sizeLabel } from '../data/trayLayout'

/*
  THE TILE, EXAMINED — the Product Portfolio's detail panel (spec §5, §9).

  It is NOT a page. One panel, rendered at app root, opened over whatever
  module the owner is already in; dismissing it returns them exactly where they
  were. Every module opens THIS component (spec §32).

  ── WHY IT LOOKS LIKE A RUN OF TILES ───────────────────────────────────────

  A single photograph cannot answer the question a client actually asks about a
  patterned tile: does the face repeat, or does every tile differ? So the panel
  opens on the tile laid DOWN THE PAGE — the photographs stacked flush, each
  cell in the tile's own proportions, seams showing. An endless face runs on
  through the seams; a random one changes at each. The tag says which in words,
  the run shows it.

  It replaced a 4:3 hero with three fake "views" beside it, all generated from
  the same procedural face — so uploading a second photograph changed nothing
  on screen, and the one photograph there was got cropped to a shape no tile
  has.
*/

/* How many cells the run shows when the tile has fewer photographs than that:
   two seams is the fewest that can show a repeat. */
const RUN = 3

export function ProductInfoPanel() {
  const productId = useUiStore((s) => s.panelProductId)
  const close = useUiStore((s) => s.closeProduct)


  /* Which photograph is open full-bleed, if any. */
  const [zoomAt, setZoomAt] = useState<number | null>(null)


  useEffect(() => { setZoomAt(null) }, [productId])

  useEffect(() => {
    if (!productId) return
    /* Escape steps back one level: out of the photograph first, then out of
       the panel. Closing both at once would lose the owner's place. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (zoomAt !== null) setZoomAt(null)
      else close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [productId, close, zoomAt])

  if (!productId) return null
  const product = repository.getProduct(productId)
  if (!product) return null

  const collection = repository.getCollection(product.collectionId)

  /* The main photograph first, then the rest in the order the admin set. */
  const photos = [product.imageKey, ...(product.images ?? [])]
    .filter((k): k is string => Boolean(k))

  /*
    The cells of the run. With no photographs at all it falls back to the
    generated face, which is what every other screen shows for that tile —
    never an empty box in front of a client.
  */
  const cellCount = Math.min(Math.max(RUN, photos.length), 4)
  const cells = Array.from({ length: cellCount }, (_, i) =>
    photos.length > 0 ? photos[i % photos.length] : null)

  const sizes = product.sizes?.length ? product.sizes : [product.size]
  const finishes = product.finishes?.length ? product.finishes : (product.finish ? [product.finish] : [])

  /*
    What the portfolio states, each set by the admin and none derived. An
    unset field says "—" rather than hiding, so a half-finished tile reads as
    half-finished instead of as a tile without a brand.
  */
  const facts: [string, string][] = [
    ['Brand', product.brand || '—'],
    ['Category', product.category || '—'],
    ['Finish', product.finish],
    ['Collection', collection?.name ?? '—'],
    ['Thickness', product.thickness],
  ]
  if (product.price != null) {
    facts.push(['Price', `₹${product.price.toLocaleString('en-IN')} / ${priceUnit(product.priceUnit)}`])
  }

  return (
    <>
      <div className="pip__scrim" onClick={close} />

      {zoomAt !== null && (
        <div
          className="pip__zoomlayer"
          role="dialog"
          aria-label={`${product.name}, full size`}
          onClick={() => setZoomAt(null)}
        >
          <div className="pip__zoomart">
            {cells[zoomAt]
              ? <img src={assetUrl(cells[zoomAt] as string, 'full')} alt={product.name} />
              : <TileImage product={product} detail />}
          </div>
          <div className="pip__zoommeta">
            <strong>{product.name}</strong>
            <span>{product.code} · {fmtSize(product.size)} · {product.finish}</span>
          </div>
          <button className="pip__zoomclose" onClick={() => setZoomAt(null)} aria-label="Close full size view">
            Close
          </button>
        </div>
      )}

      <aside className="pip pdp" role="dialog" aria-label={`${product.name} details`}>
        <header className="pdp__head">
          <div className="pdp__ident">
            <h2 className="pdp__name">{product.name}</h2>
            <p className="pdp__code">
              {product.code}<span aria-hidden>/</span>{collection?.name ?? 'No collection'}
            </p>
          </div>
          <button className="pdp__close" onClick={close} aria-label="Close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        <div className="pdp__body scroll">
          {/* ---- the run: the tile laid down the page ---- */}
          <div className="pdp__run" style={{ ['--cell' as string]: aspectOf(product.size) }}>
            {cells.map((key, i) => (
              <button
                key={i}
                className="pdp__cell"
                onClick={() => setZoomAt(i)}
                aria-label={`${product.name}, photograph ${i + 1} of ${cells.length} — open full size`}
              >
                {key
                  ? <img src={assetUrl(key, 'full')} alt="" loading={i > 1 ? 'lazy' : undefined} />
                  : <TileImage product={product} detail={i > 0} />}
              </button>
            ))}
            <span className="pdp__runedge" aria-hidden />
          </div>

          <div className="pdp__reads">
            <PatternTag pattern={product.pattern} photos={photos.length} />

            <div className="pdp__chips">
              {product.availability && (
                <span className={`stock stock--${product.availability}`}>
                  {AVAILABILITY_LABEL[product.availability]}
                  {product.availabilityNote && <em>{product.availabilityNote}</em>}
                </span>
              )}
            </div>

            {/* ---- what it is ---- */}
            <dl className="pdp__specs">
              {facts.map(([label, value]) => (
                <div className="pdp__row" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>

            {/* ---- every format AND face it is made in ---- */}
            {/* The one this row IS wears the accent, so a client can see at a
                glance which of the lot they are holding. */}
            <section className="pdp__sect">
              <h3 className="pdp__label">Also available in</h3>
              <div className="pdp__sizes">
                {sizes.map((sz) => (
                  <span key={sz} className={`pdp__size ${sz === product.size ? 'is-on' : ''}`}>
                    {fmtSize(sz)}
                  </span>
                ))}
              </div>
              {finishes.length > 1 && (
                <div className="pdp__sizes pdp__sizes--finish">
                  {finishes.map((f) => (
                    <span key={f} className={`pdp__size ${f === product.finish ? 'is-on' : ''}`}>{f}</span>
                  ))}
                </div>
              )}
            </section>

            {product.description && (
              <section className="pdp__sect">
                <h3 className="pdp__label">Description</h3>
                <p className="pdp__desc">{product.description}</p>
              </section>
            )}

            {/* The room shot is a photograph of the tile INSTALLED, so it does
                not belong in a run of faces — it answers a different question
                and gets its own frame. */}
            {product.applicationKey && (
              <section className="pdp__sect">
                <h3 className="pdp__label">In a room</h3>
                <img
                  className="pdp__room"
                  src={assetUrl(product.applicationKey, 'full')}
                  alt={`${product.name} installed`}
                  loading="lazy"
                />
              </section>
            )}

          </div>
        </div>
      </aside>
    </>
  )
}

/*
  The tag, and what it means in a sentence.

  "Endless" and "random" are trade words; a client hears them for the first
  time in the showroom. The sentence beside the tag says what they will see.
*/
function PatternTag({ pattern, photos }: { pattern?: string; photos: number }) {
  if (pattern !== 'endless' && pattern !== 'random') return null
  const endless = pattern === 'endless'
  return (
    <p className={`pdp__pattern ${endless ? 'is-endless' : 'is-random'}`}>
      <span className="pdp__patterntag">{endless ? 'Endless' : 'Random'}</span>
      <span>
        {endless
          ? 'The face runs on across tiles — no repeat to spot.'
          : 'Every tile is different, so a floor never repeats itself.'}
        {photos < 2 && ' One photograph so far.'}
      </span>
    </p>
  )
}

/* 600x1200 → "2 × 4 ft (600 × 1200 mm)": feet first, the showroom's default unit. */
const fmtSize = sizeLabel

/* The tile's own proportions, so a cell of the run is the shape of the tile
   rather than a shape the panel picked. */
function aspectOf(size: string): string {
  const [w, h] = size.split('x').map((n) => parseInt(n, 10))
  if (!w || !h) return '3 / 2'
  return `${w} / ${h}`
}

function priceUnit(unit: Product['priceUnit']): string {
  if (unit === 'sqft') return 'sq ft'
  if (unit === 'sqm') return 'sq m'
  return 'panel'
}
