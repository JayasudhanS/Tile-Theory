import type { Product } from '../data/types'
import { TileImage } from './TileImage'
import { useUiStore } from '../store/useUiStore'
import './ProductCard.css'

/*
  One product card, reused by the iPanel wall, iCollection grids and (later) the
  DECO COVER material library. Big picture, small quiet text underneath — the
  metadata must never compete with the image on a cast screen (spec §4, §24).
*/

export function ProductCard({ product, origin }: { product: Product; origin: string }) {
  const openProduct = useUiStore((s) => s.openProduct)
  const active = useUiStore((s) => s.panelProductId === product.id)

  return (
    <button
      className={`pcard ${active ? 'pcard--active' : ''}`}
      onClick={() => openProduct(product.id, origin)}
    >
      <div className="pcard__img">
        <TileImage product={product} />
      </div>
      <div className="pcard__meta">
        <div className="pcard__row">
          <span className="pcard__name">{product.name}</span>
          <span className="pcard__code">{product.code}</span>
        </div>
        <div className="pcard__sub">
          {product.finish} · {product.size.replace('x', '×')}
        </div>
      </div>
    </button>
  )
}
