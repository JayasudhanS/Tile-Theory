import { useState, lazy, Suspense } from 'react'
import { repository, API_BASE } from '../data/repository'
import { ModuleHeader } from '../components/ModuleHeader'
import { CountBadge } from '../components/CountBadge'
import { TileImage } from '../components/TileImage'
import { VideoPlayer } from '../components/VideoPlayer'
import { SceneArt } from '../components/SceneArt'
import { StatBar, EyeIcon, DownloadIcon, BookmarkIcon } from '../components/ui'

/* pdf.js is large and only needed once a catalogue is actually opened. Loading
   it on demand keeps the app's first paint fast on the iPad. */
const PdfViewer = lazy(() =>
  import('../components/PdfViewer').then((m) => ({ default: m.PdfViewer })),
)
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import type { Catalogue, Video } from '../data/types'
import './IShelf.css'

/*
  iSHELF — catalogues and videos (spec §8, diagram §8).

  "Do you have a brochure on that?" has to be answered on screen in three
  seconds. Two tabs, each carrying its own count in the tab itself (spec §13a),
  and everything opens INSIDE Tile Theory.

  Both viewers surface "products in this catalogue / video", so the conversation
  can go from a brochure page straight to the Product Information Panel and on
  into any other module.
*/

export function IShelf() {
  const [tab, setTab] = useState<'catalogues' | 'videos'>('catalogues')
  const [openCatalogue, setOpenCatalogue] = useState<Catalogue | null>(null)
  const [openVideo, setOpenVideo] = useState<Video | null>(null)

  /*
    The category shown in the rail. 'all', or a catalogue kind
    ('collection' | 'full'), or a collection id when the Videos tab is open.

    One piece of state for both tabs, reset whenever the tab changes — the two
    tabs use different category vocabularies, so carrying a collection id over
    into the Catalogues tab would filter everything away and leave the owner
    looking at an empty shelf mid-sentence.
  */
  const [category, setCategory] = useState<string>('all')

  const selectTab = (next: 'catalogues' | 'videos') => {
    setTab(next)
    setCategory('all')
  }

  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)
  const push = useToastStore((s) => s.push)

  const catalogues = repository.allCatalogues()
  const videos = repository.allVideos()

  /* What the rail is actually filtering down to. The unfiltered lists stay
     available above, because the rail's own counts must keep showing the whole
     shelf rather than counting what is already filtered. */
  const shownCatalogues = category === 'all'
    ? catalogues
    : catalogues.filter((c) => c.kind === category)

  const shownVideos = category === 'all'
    ? videos
    : videos.filter((v) => v.collectionId === category)

  if (openCatalogue) {
    return (
      <>
        <Suspense fallback={<div className="shelf__loading">Opening catalogue…</div>}>
          <PdfViewer
            url={`${API_BASE}/api/catalogues/${openCatalogue.id}/file`}
            title={openCatalogue.title}
            onClose={() => setOpenCatalogue(null)}
            onShare={() => openShare({ kind: 'catalogue', catalogueId: openCatalogue.id })}
          />
        </Suspense>
        <RelatedRail
          label={`Products in ${openCatalogue.title}`}
          productIds={openCatalogue.productIds}
          onPick={(id) => openProduct(id, 'ishelf')}
        />
      </>
    )
  }

  if (openVideo) {
    return (
      <VideoPlayer
        video={openVideo}
        onClose={() => setOpenVideo(null)}
        onShare={() => {
          // A video is not itself a PDF section — share its collection instead,
          // which is what the client actually wants to take away.
          openShare({ kind: 'collection', collectionId: openVideo.collectionId })
          push('Collection added to share')
        }}
        related={
          <RelatedStrip
            label="Products in this video"
            productIds={openVideo.productIds}
            onPick={(id) => openProduct(id, 'ishelf')}
          />
        }
      />
    )
  }

  return (
    <div className="shelf">
      <ModuleHeader
        title="TT Shelf"
        kicker="Catalogues & videos"
        count={
          <CountBadge
            count={tab === 'catalogues' ? shownCatalogues.length : shownVideos.length}
            noun={tab === 'catalogues'
              ? (shownCatalogues.length === 1 ? 'catalogue' : 'catalogues')
              : (shownVideos.length === 1 ? 'video' : 'videos')}
          />
        }
      />

      <div className="shelf__body">
        {!presentMode && (
          <aside className="shelf__rail">
            <div className="shelf__tabs">
              <button className={`shelf__tab ${tab === 'catalogues' ? 'is-on' : ''}`}
                onClick={() => selectTab('catalogues')}>Catalogues</button>
              <button className={`shelf__tab ${tab === 'videos' ? 'is-on' : ''}`}
                onClick={() => selectTab('videos')}>Videos</button>
            </div>

            <div className="shelf__railsec">
              <span className="shelf__railhead">Categories</span>
              <button
                className={`shelf__cat ${category === 'all' ? 'is-on' : ''}`}
                onClick={() => setCategory('all')}
                aria-pressed={category === 'all'}
              >
                All {tab === 'catalogues' ? 'catalogues' : 'videos'}
                <em>{tab === 'catalogues' ? catalogues.length : videos.length}</em>
              </button>
              {tab === 'catalogues' ? (
                <>
                  <button
                    className={`shelf__cat ${category === 'collection' ? 'is-on' : ''}`}
                    onClick={() => setCategory('collection')}
                    aria-pressed={category === 'collection'}
                  >
                    Collection catalogue <em>{catalogues.filter((c) => c.kind === 'collection').length}</em>
                  </button>
                  <button
                    className={`shelf__cat ${category === 'full' ? 'is-on' : ''}`}
                    onClick={() => setCategory('full')}
                    aria-pressed={category === 'full'}
                  >
                    Full range <em>{catalogues.filter((c) => c.kind === 'full').length}</em>
                  </button>
                </>
              ) : (
                repository.allCollections()
                  .filter((col) => videos.some((v) => v.collectionId === col.id))
                  .map((col) => (
                    <button
                      className={`shelf__cat ${category === col.id ? 'is-on' : ''}`}
                      key={col.id}
                      onClick={() => setCategory(col.id)}
                      aria-pressed={category === col.id}
                    >
                      {col.name} <em>{videos.filter((v) => v.collectionId === col.id).length}</em>
                    </button>
                  ))
              )}
            </div>

            <div className="shelf__promo">
              <SceneArt kind="library" seed={4} className="shelf__promoart" />
              <div className="shelf__promoveil" />
              <div className="shelf__promotext">
                <strong>All your catalogues, always at hand.</strong>
                <span>Browse, present and share without leaving Tile Theory.</span>
              </div>
            </div>
          </aside>
        )}

        <main className="shelf__main scroll">
          {tab === 'catalogues' ? (
            <>
              <div className="shelf__sechead">
                <h2><b>{shownCatalogues.length}</b> {shownCatalogues.length === 1 ? 'Catalogue' : 'Catalogues'}</h2>
                <span className="shelf__hint">Browse, view and present</span>
              </div>
              {/*
                THE BOOKCASE — brochures standing on wooden shelves, as the
                reference presents them (REFERENCE.md §6). The plinth label in
                the reference reads "iShelf — PDF & Video", so the shelf is not
                our metaphor to invent or drop; it is the module's name.

                The ledge is drawn on the CONTAINER as a repeating gradient at
                the row pitch, not on each cover. Per-cover borders would break
                at every column gap and read as separate blocks rather than one
                continuous plank — and it stays responsive, because the number
                of covers per shelf is whatever fits.
              */}
              <div className="bookcase scroll">
                {shownCatalogues.map((c, i) => {
                  const cover = repository.productsIn(c.productIds)[0]
                  return (
                    <article key={c.id} className="book" style={{ animationDelay: `${i * 45}ms` }}>
                      <button className="book__coverbtn" onClick={() => setOpenCatalogue(c)}
                        title={`Open ${c.title}`}>
                        <span className="book__cover">
                          {cover && <TileImage product={cover} />}
                          <span className="book__veil" />
                          {/* The spine, so it stands as an object rather than
                              lying flat like a card. */}
                          <span className="book__spine" />
                          <span className="book__covertext">
                            <strong>{c.title.split('—')[0].trim()}</strong>
                            <em>{c.kind === 'collection' ? 'Collection' : 'Full range'}</em>
                          </span>
                          <span className="book__badge">PDF</span>
                        </span>
                      </button>

                      <span className="book__label">
                        <strong>{c.title.split('—')[0].trim()}</strong>
                        <em>{c.productIds.length} products</em>
                      </span>

                      {/* Reveal on hover — a shelf of covers should read as
                          covers, not as a grid of button clusters. */}
                      <span className="book__acts">
                        <button onClick={() => setOpenCatalogue(c)} title="Open" aria-label={`Open ${c.title}`}><EyeIcon /></button>
                        <button onClick={() => window.open(`${API_BASE}/api/catalogues/${c.id}/file`, '_blank')} title="Download" aria-label={`Download ${c.title}`}><DownloadIcon /></button>
                        <button onClick={() => openShare({ kind: 'catalogue', catalogueId: c.id })} title="Add to share" aria-label={`Add ${c.title} to the share tray`}><BookmarkIcon /></button>
                      </span>
                    </article>
                  )
                })}
              </div>
            </>
          ) : (
            <>
              <div className="shelf__sechead">
                <h2><b>{shownVideos.length}</b> {shownVideos.length === 1 ? 'Video' : 'Videos'}</h2>
                <span className="shelf__hint">Watch and share</span>
              </div>
              {/*
                THE FILMS STAND ON THE SAME SHELF.

                They used to sit in a plain horizontal rail, which made the one
                tab look like a website and the other like a bookcase — in a
                module whose own name is "PDF & Video", the two halves cannot
                belong to different applications.

                Same `.bookcase` and the same `.book` parts, so the plank is the
                one repeating gradient already drawn on the container and runs
                unbroken beneath a row of films exactly as it does under covers.
                Only the geometry differs: a film is landscape, a book portrait.
              */}
              <div className="bookcase bookcase--film scroll">
                {shownVideos.map((v, i) => {
                  const thumb = repository.productsIn(v.productIds)[0]
                  return (
                    <article key={v.id} className="book" style={{ animationDelay: `${i * 45}ms` }}>
                      <button className="book__coverbtn" onClick={() => setOpenVideo(v)}
                        title={`Play ${v.title}`}>
                        <span className="book__cover">
                          {thumb && <TileImage product={thumb} />}
                          <span className="book__veil" />
                          <span className="book__play" aria-hidden>
                            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z" /></svg>
                          </span>
                          <span className="book__dur">{v.durationLabel}</span>
                          <span className="book__badge book__badge--film">FILM</span>
                        </span>
                      </button>

                      <span className="book__label">
                        <strong>{v.title.split('—')[0].trim()}</strong>
                        <em>{v.productIds.length} products featured</em>
                      </span>

                      <span className="book__acts">
                        <button onClick={() => setOpenVideo(v)} title="Play" aria-label={`Play ${v.title}`}><EyeIcon /></button>
                        <button onClick={() => openShare({ kind: 'collection', collectionId: v.collectionId })}
                          title="Add to share" aria-label={`Add ${v.title} to the share tray`}><BookmarkIcon /></button>
                      </span>
                    </article>
                  )
                })}
              </div>
            </>
          )}

              {/* Sits under the row as a closing action, like the reference. */}
              <div className="shelf__viewall">
                <button onClick={() => selectTab(tab === "catalogues" ? "videos" : "catalogues")}>
                  {tab === "catalogues" ? "VIEW ALL VIDEOS" : "VIEW ALL CATALOGUES"}
                </button>
              </div>
        </main>
      </div>

      {!presentMode && (
        <StatBar
          stats={[
            { label: 'Catalogues', value: String(catalogues.length) },
            { label: 'Videos', value: String(videos.length) },
            { label: 'Products covered', value: String(new Set(catalogues.flatMap((c) => c.productIds)).size) },
          ]}
          tip="Documents and videos open inside Tile Theory — the app never bounces out to a browser in front of a client."
        />
      )}
    </div>
  )
}

/* Floating rail over the PDF viewer — keeps the document the main event. */
function RelatedRail({ label, productIds, onPick }: {
  label: string; productIds: string[]; onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const products = repository.productsIn(productIds)
  return (
    <div className={`relrail ${open ? 'is-open' : ''}`}>
      <button className="relrail__toggle" onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide' : 'Products'} <span className="relrail__n">{products.length}</span>
      </button>
      {open && (
        <div className="relrail__strip scroll">
          <span className="relrail__label">{label}</span>
          <div className="relrail__items">
            {products.slice(0, 40).map((p) => (
              <button key={p.id} className="relrail__item" onClick={() => onPick(p.id)}>
                <div className="relrail__face"><TileImage product={p} /></div>
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function RelatedStrip({ label, productIds, onPick }: {
  label: string; productIds: string[]; onPick: (id: string) => void
}) {
  const products = repository.productsIn(productIds)
  if (products.length === 0) return null
  return (
    <>
      <span className="relrail__label">{label} · {products.length}</span>
      <div className="relrail__items">
        {products.map((p) => (
          <button key={p.id} className="relrail__item" onClick={() => onPick(p.id)}>
            <div className="relrail__face"><TileImage product={p} /></div>
            <span>{p.name}</span>
          </button>
        ))}
      </div>
    </>
  )
}
