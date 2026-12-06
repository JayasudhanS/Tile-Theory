import { AVAILABILITY_LABEL, type Product } from '../data/types'
import { TileImage } from './TileImage'
import './ProductBoard.css'
import { feet } from '../data/trayLayout'

/*
  A PRODUCT BOARD, as the iPad recording actually draws one (REFERENCE.md §9).

  This supersedes CatalogueBoard for iPanel. That component was built from the
  older wall-display footage, where a board is a PAGE of a sample book showing a
  whole family. The iPad recording — a direct capture of the real app, every
  label readable — shows something different and simpler:

    · one board per PRODUCT, tall and narrow, hanging from the rail
    · the brand masthead (VARMORA TILES in the recording), then a rule
    · the product name
    · SURFACE on its own line
    · SIZE · THICKNESS · FINISH in small type
    · the tile itself filling everything below
    · a selection checkbox in the bottom-left corner

  CatalogueBoard is left in the tree, not deleted — it is the correct drawing of
  the OTHER reference, and iCollection may yet want it.

  The reference prints "RANDOM 5" in the spec line, meaning how many different
  faces exist in the run. Our catalogue does not record that, so the line shows
  FINISH instead — a real field rather than an invented number.
*/

export function ProductBoard({ product, index, onOpen, picked, onPick }: {
  product: Product
  index: number
  onOpen: () => void
  /** Ticked for sharing — and the handler that ticks it. Left out, there is no tick box. */
  picked?: boolean
  onPick?: () => void
}) {
  return (
    <article
      className={`pboard ${picked ? 'is-picked' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
    >
      {/* The two brass hooks it hangs from, wrapped round the rail. */}
      <span className="pboard__hook pboard__hook--l" aria-hidden />
      <span className="pboard__hook pboard__hook--r" aria-hidden />
      {/* The bolts that fix it to the rail, top and bottom. */}
      <span className="pboard__bolt pboard__bolt--tl" aria-hidden />
      <span className="pboard__bolt pboard__bolt--tr" aria-hidden />
      <span className="pboard__bolt pboard__bolt--bl" aria-hidden />
      <span className="pboard__bolt pboard__bolt--br" aria-hidden />

      <button className="pboard__sheet" onClick={onOpen} aria-label={`Open ${product.name}`}>
        <span className="pboard__masthead">
          {/* The tile's own brand — Bathware went with the Bathware module. */}
          <strong>{(product.brand || 'Varmora').toUpperCase()}</strong>
          <em>TILES</em>
        </span>

        <span className="pboard__name">{product.name}</span>

        <span className="pboard__surface">
          Finish <b>{product.finish}</b>
        </span>

        <span className="pboard__spec">
          <span>{feet(product.size)}</span>
          <span>Thickness <b>{product.thickness}</b></span>
        </span>

        <span className="pboard__face">
          <TileImage product={product} />
          {product.availability && (
            <span className={`stock stock--${product.availability} pboard__stock`}>
              {AVAILABILITY_LABEL[product.availability]}
            </span>
          )}
        </span>
      </button>
      {/* The tick box the reference draws in the bottom-left corner: select this tile to share. */}
      {onPick && (
        <button className="pboard__pick" role="checkbox" aria-checked={Boolean(picked)} onClick={onPick}
          aria-label={`${picked ? 'Remove' : 'Select'} ${product.code} ${picked ? 'from' : 'for'} sharing`}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </button>
      )}
    </article>
  )
}
