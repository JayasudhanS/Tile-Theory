import { useMemo, useState } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import type { Product } from '../data/types'
import { repository } from '../data/repository'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { TileImage, assetUrl } from '../components/TileImage'
import shelfImg from '../assets/scene/shelf-wood.webp'
import './CollectionDetail.css'

const COLS = 6

export function CollectionDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)
  const [detailId, setDetailId] = useState<string | null>(null)

  const collection = repository.getCollection(id)
  const everything = useMemo(() => repository.productsInCollection(id), [id])
  /* SIZE: the formats this collection's tiles come in; arriving from a size-filtered list keeps it. */
  const [params] = useSearchParams()
  const [size, setSize] = useState(params.get('size') ?? '')
  const sizes = useMemo(() => [...new Set(everything.flatMap((p) => [p.size, ...(p.sizes ?? [])]))]
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b)), [everything])
  const items = useMemo(
    () => (size && sizes.includes(size) ? everything.filter((p) => p.size === size || (p.sizes ?? []).includes(size)) : everything),
    [everything, size, sizes],
  )

  if (!collection) {
    return (
      <div className="cdet cols">
        <ModuleHeader title="Collection not found" onBack={() => navigate('/collections')} backLabel="Collections" />
      </div>
    )
  }

  const detail = detailId ? items.find((p) => p.id === detailId) ?? null : null

  const rows: Product[][] = []
  for (let i = 0; i < items.length; i += COLS) {
    rows.push(items.slice(i, i + COLS))
  }

  return (
    <div className="cdet cols">
      <ModuleHeader
        title={collection.name}
        kicker="TT Collections"
        onBack={() => navigate('/collections')}
        backLabel="Collections"
        plain
      />

      {sizes.length > 1 && (
        <div className="cols__sizes cdet__sizes" role="group" aria-label="Filter by tile size">
          <button className={!size ? 'is-on' : ''} onClick={() => setSize('')}>All sizes</button>
          {sizes.map((s) => (
            <button key={s} className={size === s ? 'is-on' : ''} onClick={() => setSize(size === s ? '' : s)}>
              {s.replace('x', ' × ')} mm
            </button>
          ))}
        </div>
      )}

      <div className="cdet__shelf scroll">
        {rows.map((row, ri) => (
          <div className="cdet__row" key={ri}>
            <img className="cdet__plank" src={shelfImg} alt="" aria-hidden draggable={false} />
            <div className="cdet__tiles">
              {row.map((p) => (
                <button
                  key={p.id}
                  className={`cdet__tile ${detailId === p.id ? 'is-on' : ''}`}
                  onClick={() => setDetailId(detailId === p.id ? null : p.id)}
                  aria-label={p.name}
                >
                  <span className="cdet__face">
                    <TileImage product={p} />
                  </span>
                  <span className="cdet__name">{p.name}</span>
                  <span className="cdet__code">{p.code}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        {items.length === 0 && (
          <div className="cdet__zero">
            <strong>No products in this collection</strong>
          </div>
        )}
      </div>

      {detail && (
        <div className="cdet__overlay" onClick={() => setDetailId(null)}>
          <section
            className="cdet__panel"
            onClick={(e) => e.stopPropagation()}
            key={detail.id}
          >
            <header className="cdet__panelhead">
              <div>
                <h2>{detail.name}</h2>
                <span className="cdet__panelcode">{detail.code} / {collection.name}</span>
              </div>
              <button className="cdet__panelclose" onClick={() => setDetailId(null)} aria-label="Close">
                <CloseIcon />
              </button>
            </header>

            <div className="cdet__panelbody scroll">
              <div className="cdet__panelface">
                <TileImage product={detail} />
              </div>

              <dl className="cdet__panelspecs">
                {detail.brand && <Row label="Brand" value={detail.brand} />}
                {detail.category && <Row label="Category" value={detail.category} />}
                {detail.finish && <Row label="Finish" value={detail.finish} />}
                {detail.size && <Row label="Size" value={detail.size.replace('x', ' × ') + ' mm'} />}
                {detail.colour && <Row label="Colour" value={detail.colour} />}
                {detail.thickness && <Row label="Thickness" value={detail.thickness} />}
                {detail.price != null && <Row label="Price" value={`₹${detail.price.toLocaleString('en-IN')} / ${priceUnit(detail.priceUnit)}`} />}
              </dl>

              {detail.description && (
                <p className="cdet__paneldesc">{detail.description}</p>
              )}

              {detail.applicationKey && (
                <div className="cdet__panelroom">
                  <img src={assetUrl(detail.applicationKey, 'full')} alt={`${detail.name} installed`} loading="lazy" />
                </div>
              )}
            </div>

            <footer className="cdet__panelacts">
              <button
                className="cdet__panelbtn"
                onClick={() => {
                  setDetailId(null)
                  openProduct(detail.id, 'icollection')
                }}
              >
                Explore
              </button>
              <button
                className="cdet__panelbtn cdet__panelbtn--share"
                onClick={() => openShare({ kind: 'collection', collectionId: collection.id })}
              >
                <ShareIcon /> Share
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="cdet__specrow">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function priceUnit(unit: Product['priceUnit']): string {
  if (unit === 'sqft') return 'sq ft'
  if (unit === 'sqm') return 'sq m'
  return 'panel'
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function CloseIcon() { return <svg viewBox="0 0 24 24" width="22" height="22" {...G}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg> }
function ShareIcon() { return <svg viewBox="0 0 24 24" width="16" height="16" {...G}><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
