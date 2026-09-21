import { useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import { useFavouritesStore } from '../store/useFavouritesStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { CountBadge } from '../components/CountBadge'
import { ProductCard } from '../components/ProductCard'
import './Favourites.css'

/*
  FAVOURITES (diagram §5 — a door on the Product Information Panel action bar).

  The shortlist built during a visit. Its real job is the last step: send the
  whole shortlist to Share in one tap, so the client leaves with exactly the
  products the conversation settled on.
*/

export function Favourites() {
  const navigate = useNavigate()
  const ids = useFavouritesStore((s) => s.ids)
  const clear = useFavouritesStore((s) => s.clear)
  const openShare = useShareStore((s) => s.openShare)
  const add = useShareStore((s) => s.add)
  const push = useToastStore((s) => s.push)

  const products = repository.productsIn(ids)

  const shareAll = () => {
    products.forEach((p) => add({ kind: 'product', productId: p.id }))
    openShare()
    push(`${products.length} product${products.length === 1 ? '' : 's'} added to share`)
  }

  return (
    <div className="favs">
      <ModuleHeader
        title="Favourites"
        kicker="Shortlist for this visit"
        count={<CountBadge count={products.length} noun="saved" />}
      />

      {products.length === 0 ? (
        <div className="favs__empty">
          <p className="favs__emptybig">Nothing saved yet</p>
          <p className="favs__emptysub">
            Tap the star on any product to keep it here for the rest of the visit,
            then send the whole shortlist to the client in one step.
          </p>
          <button className="favs__cta" onClick={() => navigate('/panel')}>Find a product</button>
        </div>
      ) : (
        <>
          <div className="favs__bar">
            <button className="favs__share" onClick={shareAll}>
              Share all {products.length} as a PDF
            </button>
            <button className="favs__clear" onClick={clear}>Clear shortlist</button>
          </div>
          <div className="favs__grid scroll">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} origin="favourites" />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
