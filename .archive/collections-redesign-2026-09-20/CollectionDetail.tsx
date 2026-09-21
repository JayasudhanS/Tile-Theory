import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import { ModuleHeader } from '../components/ModuleHeader'
import { CountBadge } from '../components/CountBadge'
import { ProductCard } from '../components/ProductCard'
import { TileImage } from '../components/TileImage'
import { useUiStore } from '../store/useUiStore'
import './CollectionDetail.css'

/*
  COLLECTION PAGE (spec §6, §10): full-width hero, the story of the collection,
  a gallery, available sizes, then every product as a grid.

  Tapping a product opens the SAME Product Information Panel used everywhere else
  — there is deliberately no second product-detail UI (spec §32).
*/

export function CollectionDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const [within, setWithin] = useState<{
    colour: string | null; finish: string | null; size: string | null
  }>({ colour: null, finish: null, size: null })

  const collection = repository.getCollection(id)
  const items = repository.productsInCollection(id)

  if (!collection) {
    return (
      <div className="cdet">
        <ModuleHeader title="Collection not found" onBack={() => navigate('/collections')} backLabel="Collections" />
      </div>
    )
  }

  const hero = items[0]
  const gallery = items.slice(1, 6)

  const narrowed = Boolean(within.colour || within.finish || within.size)
  const shown = items.filter((p) =>
    (!within.colour || p.colour === within.colour) &&
    (!within.finish || p.finish === within.finish) &&
    (!within.size || p.size === within.size))

  return (
    <div className="cdet">
      <ModuleHeader
        title={collection.name}
        kicker="iCollection"
        onBack={() => navigate('/collections')}
        backLabel="Collections"
        count={<CountBadge count={items.length} noun="products" />}
      />

      <div className="cdet__scroll scroll">
        <section className="cdet__hero">
          {hero && <TileImage product={hero} className="cdet__heroimg" />}
          <div className="cdet__heroveil">
            <h2 className="cdet__heroname">{collection.name}</h2>
          </div>
        </section>

        {!presentMode && (
          <>
            <section className="cdet__story">
              <div className="cdet__storytext">
                <span className="caps">The collection</span>
                <p>{collection.story}</p>
              </div>
              <div className="cdet__sizes">
                <span className="caps">Available sizes</span>
                <div className="cdet__sizelist">
                  {collection.sizes.map((s) => (
                    <span className="sizepill" key={s}>{s.replace('x', ' × ')} mm</span>
                  ))}
                </div>
              </div>
            </section>

            {gallery.length > 0 && (
              <section className="cdet__gallery scroll">
                {gallery.map((p) => (
                  <div className="cdet__gitem" key={p.id}><TileImage product={p} /></div>
                ))}
              </section>
            )}
          </>
        )}

        <section className="cdet__products">
          {!presentMode && (
            <div className="cdet__prodhead">
              <span className="caps">Products in this collection</span>
              <CountBadge
                count={shown.length}
                total={narrowed ? items.length : undefined}
                noun="products"
              />
            </div>
          )}

          {/* Filter within the collection (diagram §6) — scoped to this family,
              offering only the values this collection actually contains. */}
          {!presentMode && (
            <div className="cdet__filters">
              {(['colour', 'finish', 'size'] as const).map((facet) => {
                const values = [...new Set(items.map((p) => p[facet]))].sort()
                if (values.length < 2) return null
                return (
                  <div className="cdet__facet" key={facet}>
                    <span className="cdet__facetlabel">{facet}</span>
                    {values.map((v) => (
                      <button
                        key={v}
                        className={`cdet__fbtn ${within[facet] === v ? 'is-on' : ''}`}
                        onClick={() => setWithin((w) => ({ ...w, [facet]: w[facet] === v ? null : v }))}
                      >
                        {facet === 'size' ? v.replace('x', '×') : v}
                      </button>
                    ))}
                  </div>
                )
              })}
              {narrowed && (
                <button className="cdet__fclear" onClick={() => setWithin({ colour: null, finish: null, size: null })}>
                  Clear
                </button>
              )}
            </div>
          )}

          {shown.length > 0 ? (
            <div className="cdet__grid">
              {shown.map((p) => (
                <ProductCard key={p.id} product={p} origin="icollection" />
              ))}
            </div>
          ) : (
            <div className="cdet__zero">
              <strong>0 of {items.length}</strong>
              <p>Nothing in {collection.name} matches that combination.</p>
              <button className="btn btn--ghost" onClick={() => setWithin({ colour: null, finish: null, size: null })}>
                Clear filters
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
