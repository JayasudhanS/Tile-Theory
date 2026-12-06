import { useMemo, useState } from 'react'
import { useShareStore } from '../store/useShareStore'
import { useUiStore } from '../store/useUiStore'
import { repository } from '../data/repository'
import { useStudioRooms } from '../data/studioRooms'
import { TileImage, assetUrl } from './TileImage'
import type { ShareSection, Design } from '../data/types'
import './ShareFlow.css'
import { feet } from '../data/trayLayout'

/*
  SHARE TO CLIENT — PDF DELIVERY (diagram §12).

  The diagram defines this as a numbered sequence, and it is built as one here so
  the owner performs the same ritual every time (spec §11: "it should look
  identical everywhere so it becomes a familiar ritual"):

    1. Share / QR      — entered from any module
    2. What to Include — products · collections · catalogues
    3. Preview         — everything in one place before it goes out
    4. Generate QR     — the code fills the cast screen; the client scans

  Steps 5–7 (client scans → page opens → PDF downloads) happen on the client's
  own phone, served by the backend.
*/

const STEPS: { key: 'include' | 'preview' | 'qr' | 'done'; n: number; label: string }[] = [
  { key: 'include', n: 1, label: 'What to include' },
  { key: 'preview', n: 2, label: 'Preview' },
  { key: 'qr', n: 3, label: 'Generate QR' },
  /* Done is a state the owner arrives at, never one they click into — it is
     reached when the client has scanned, so it stays inert in the stepper. */
  { key: 'done', n: 4, label: 'Done' },
]

export function ShareFlow() {
  const {
    open, step, sections, setStep, closeShare, remove, clear,
    clientName, projectName, setClientName, setProjectName,
    generate, generating, result, error, direct, shareNow, shareSelection,
  } = useShareStore()
  const presentMode = useUiStore((s) => s.presentMode)

  /* A one-tap share (TT Moodboards) carries its own sections and title. */
  const shown = direct?.sections ?? sections
  const resolved = useMemo(() => shown.map(describe).filter(Boolean) as Described[], [shown])
  const productTotal = resolved.reduce((n, r) => n + r.products.length, 0)

  if (!open) return null

  const title = direct?.title ?? buildTitle(resolved)

  return (
    <div className="share">
      {/* On the QR step the header disappears — the code owns the cast screen. */}
      {!(step === 'qr' && result) && !presentMode && (
        <header className="share__head">
          <button className="share__close" onClick={closeShare}>Close</button>
          <div className="share__steps">
            {STEPS.map((s) => (
              <button
                key={s.key}
                className={`share__step ${step === s.key ? 'is-on' : ''} ${stepIndex(step) > stepIndex(s.key) ? 'is-done' : ''}`}
                onClick={() => (s.key === 'qr' || s.key === 'done' ? null : setStep(s.key as 'include' | 'preview'))}
                disabled={s.key === 'qr' || s.key === 'done'}
              >
                <span className="share__stepnum">{s.n}</span>
                <span className="share__steplabel">{s.label}</span>
              </button>
            ))}
          </div>
          <div className="share__headcount">
            {sections.length} item{sections.length === 1 ? '' : 's'} · {productTotal} product{productTotal === 1 ? '' : 's'}
          </div>
        </header>
      )}

      {step === 'include' && (
        <IncludeStep resolved={resolved} onRemove={remove} onClear={clear}
          clientName={clientName} projectName={projectName}
          setClientName={setClientName} setProjectName={setProjectName}
          onNext={() => setStep('preview')} />
      )}

      {step === 'preview' && (
        <PreviewStep resolved={resolved} title={title}
          clientName={clientName} projectName={projectName}
          onBack={() => setStep('include')}
          onGenerate={() => generate(title)}
          generating={generating} error={error} />
      )}

      {step === 'qr' && (
        <QrStep result={result} title={title} productTotal={productTotal}
          generating={generating} error={error}
          onRetry={direct ? () => (direct.format ? shareSelection(direct.sections, direct.title, direct.format) : shareNow(direct.sections, direct.title)) : () => generate(title)}
          estimate={direct?.format === 'estimate'}
          backLabel={direct ? 'Close' : 'Back to preview'}
          onBack={direct ? closeShare : () => setStep('preview')} onDone={closeShare} />
      )}
    </div>
  )
}

/* ---------------- Step 2 — What to Include ---------------- */

function IncludeStep({ resolved, onRemove, onClear, clientName, projectName, setClientName, setProjectName, onNext }: {
  resolved: Described[]
  onRemove: (s: ShareSection) => void
  onClear: () => void
  clientName: string
  projectName: string
  setClientName: (v: string) => void
  setProjectName: (v: string) => void
  onNext: () => void
}) {
  const { clientPhone, clientAddress, setClientPhone, setClientAddress } = useShareStore()
  return (
    <div className="share__body scroll">
      <div className="share__lede">
        <h2>What should the client take away?</h2>
        <p>Everything gathered during the visit. Remove anything you don’t want in the PDF.</p>
      </div>

      {resolved.length === 0 ? (
        <div className="share__empty">
          <p className="share__emptybig">Nothing gathered yet</p>
          <p className="share__emptysub">
            Add products, rooms, boards or catalogues with the Share button in
            any module, then come back here.
          </p>
        </div>
      ) : (
        <div className="share__list">
          {/* Grouped by what it is, as the flow diagram lays out step 2. */}
          {GROUPS.map((group) => {
            const inGroup = resolved.filter((r) => groupOf(r.section) === group)
            if (inGroup.length === 0) return null
            return (
              <section className="sgroup" key={group}>
                <div className="sgroup__head">
                  <span className="caps">{group}</span>
                  <span className="sgroup__n">{inGroup.length}</span>
                </div>
                {inGroup.map((r) => (
                  <div className="sitem" key={keyOf(r.section)}>
                    <div className="sitem__face">
                      {r.image
                        ? <img src={r.image} alt="" />
                        : r.products[0] && <TileImage product={r.products[0]} />}
                    </div>
                    <div className="sitem__text">
                      <span className="caps">{r.kicker}</span>
                      <h3>{r.title}</h3>
                      <p>
                        {r.image
                          ? r.sub
                          : <>{r.products.length} product{r.products.length === 1 ? '' : 's'}{r.sub ? ` · ${r.sub}` : ''}</>}
                      </p>
                    </div>
                    <button className="sitem__remove" onClick={() => onRemove(r.section)} aria-label={`Remove ${r.title}`}>
                      Remove
                    </button>
                  </div>
                ))}
              </section>
            )
          })}
          <button className="share__clearall" onClick={onClear}>Clear everything</button>
        </div>
      )}

      {/* Optional client / project naming (spec §19) */}
      <div className="share__fields">
        <label className="sfield">
          <span className="caps">Client name <em>optional</em></span>
          <input name="client-name" autoComplete="off" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Meera Raghavan" />
        </label>
        <label className="sfield">
          <span className="caps">Project name <em>optional</em></span>
          <input name="project-name" autoComplete="off" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Lobby refit" />
        </label>
        <label className="sfield">
          <span className="caps">Client phone <em>optional</em></span>
          <input name="client-phone" type="tel" inputMode="tel" autoComplete="off" value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} placeholder="e.g. +91 98765 43210" />
        </label>
        <label className="sfield">
          <span className="caps">Client address <em>optional</em></span>
          <input name="client-address" autoComplete="off" value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} placeholder="e.g. 12 Lake View Road, Chennai" />
        </label>
      </div>

      <div className="share__foot">
        <button className="share__next" onClick={onNext} disabled={resolved.length === 0}>
          Preview <Arrow />
        </button>
      </div>
    </div>
  )
}

/* ---------------- Step 3 — Preview everything in one place ---------------- */

function PreviewStep({ resolved, title, clientName, projectName, onBack, onGenerate, generating, error }: {
  resolved: Described[]
  title: string
  clientName: string
  projectName: string
  onBack: () => void
  onGenerate: () => void
  generating: boolean
  error: string | null
}) {
  return (
    <div className="share__body scroll">
      <div className="share__lede">
        <h2>{title}</h2>
        <p>
          This is exactly what the client receives.
          {clientName && <> Prepared for <strong>{clientName}</strong>.</>}
          {projectName && <> Project: <strong>{projectName}</strong>.</>}
        </p>
      </div>

      {resolved.map((r) => (
        <section className="prev" key={keyOf(r.section)}>
          <div className="prev__head">
            <span className="caps">{r.kicker}</span>
            <h3>{r.title}</h3>
            <span className="prev__count">{r.products.length} product{r.products.length === 1 ? '' : 's'}</span>
          </div>
          <div className="prev__grid">
            {r.products.slice(0, 12).map((p) => (
              <div className="prev__card" key={p.id}>
                <div className="prev__face"><TileImage product={p} /></div>
                <div className="prev__name">{p.name}</div>
                <div className="prev__spec">{p.code} · {feet(p.size)}</div>
              </div>
            ))}
          </div>
          {r.products.length > 12 && (
            <p className="prev__more">+ {r.products.length - 12} more in the PDF</p>
          )}
        </section>
      ))}

      {error && <div className="share__error">{error}</div>}

      <div className="share__foot">
        <button className="share__back" onClick={onBack}>Back</button>
        <button className="share__next" onClick={onGenerate} disabled={generating}>
          {generating ? 'Generating…' : <>Generate QR <Arrow /></>}
        </button>
      </div>
    </div>
  )
}

/* ---------------- Step 4 — the QR fills the cast screen ---------------- */

function QrStep({ result, title, productTotal, generating, error, onRetry, backLabel, onBack, onDone, estimate }: {
  estimate?: boolean
  result: { url: string; qr: string } | null
  title: string
  productTotal: number
  generating: boolean
  error: string | null
  onRetry: () => void
  backLabel: string
  onBack: () => void
  onDone: () => void
}) {
  /*
    WHATSAPP — the same link as the QR, sent as a message. With a number it
    opens that chat; without one WhatsApp asks who to send it to. The page it
    links to carries the PDF download, so the client gets both.
  */
  const [phone, setPhone] = useState('')
  const digits = phone.replace(/[^\d]/g, '')

  if (!result) {
    return (
      <div className="share__body share__body--center">
        {error && !generating ? (
          <>
            <p className="share__emptybig">The share could not be made.</p>
            <p className="share__error" role="alert">{error}</p>
            <div className="qr__actions qr__actions--inline">
              <button className="qr__btn" onClick={onBack}>{backLabel}</button>
              <button className="qr__btn qr__btn--primary" onClick={onRetry}>Try again</button>
            </div>
          </>
        ) : (
          <>
            <p className="share__emptybig">Preparing the PDF and the code…</p>
            <button className="share__back" onClick={onBack}>{backLabel}</button>
          </>
        )}
      </div>
    )
  }

  const message = `${title} — from Tile Theory. Open to view and download the PDF:\n${result.url}`
  const whatsapp = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
  return (
    <div className="qr">
      <div className="qr__inner">
        <div className="qr__brand">H Y B R I D</div>
        <h2 className="qr__title">{title}</h2>
        <p className="qr__sub">{productTotal} product{productTotal === 1 ? '' : 's'} {estimate ? 'with the amount per square foot' : 'with full specifications'}</p>

        <div className="qr__code">
          <img src={result.qr} alt="QR code to open this selection" />
        </div>

        <p className="qr__instruction">Scan to view and download — or send it on WhatsApp</p>
        <p className="qr__url">{result.url}</p>

        <div className="qr__wa">
          <input
            name="whatsapp-number"
            autoComplete="off"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Client's number, with country code (optional)"
            aria-label="Client's WhatsApp number"
          />
          <a className="qr__wabtn" href={whatsapp} target="_blank" rel="noreferrer">
            <WhatsAppGlyph /> Send on WhatsApp
          </a>
        </div>
      </div>

      <div className="qr__actions">
        <button className="qr__btn" onClick={onBack}>{backLabel}</button>
        <a className="qr__btn qr__btn--ghost" href={result.url} target="_blank" rel="noreferrer">
          Open the client’s page
        </a>
        <button className="qr__btn qr__btn--primary" onClick={onDone}>Done</button>
      </div>
    </div>
  )
}

function WhatsAppGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden>
      <path d="M12 2.2a9.7 9.7 0 0 0-8.4 14.6L2.3 21.8l5.1-1.3A9.7 9.7 0 1 0 12 2.2zm0 17.7a8 8 0 0 1-4.1-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 19.9zm4.4-6c-.2-.1-1.4-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .1-1.2c0-.1-.2-.2-.4-.3z" />
    </svg>
  )
}

/* ---------------- helpers ---------------- */

interface Described {
  section: ShareSection
  kicker: string
  title: string
  sub?: string
  products: ReturnType<typeof repository.allProducts>
  /** A picture that stands for the entry instead of a tile — a mockup's. */
  image?: string
}

function describe(section: ShareSection): Described | null {
  if (section.kind === 'product') {
    const p = repository.getProduct(section.productId)
    if (!p) return null
    const c = repository.getCollection(p.collectionId)
    /* The CODE is the title, because the title becomes the PDF's cover and the
       message that goes out with the link — and a client is shown a tile by its
       code, never its name. The name stays as the caption in this preview only. */
    return { section, kicker: c?.name ?? 'Product', title: p.code, sub: p.name, products: [p] }
  }
  if (section.kind === 'collection') {
    const c = repository.getCollection(section.collectionId)
    if (!c) return null
    return { section, kicker: 'Collection', title: c.name, sub: `${c.sizes.length} sizes`, products: repository.productsInCollection(c.id) }
  }
  if (section.kind === 'catalogue') {
    const cat = repository.getCatalogue(section.catalogueId)
    if (!cat) return null
    return { section, kicker: 'Catalogue', title: cat.title, products: repository.productsIn(cat.productIds) }
  }
  if (section.kind === 'room') {
    /* A TTMockup mockup: its picture and its description travel, no tiles. */
    const room = repository.getRoom(section.roomId)
    if (!room) return null
    return {
      section, kicker: `Mockup · ${room.category}`, title: room.name,
      sub: 'Picture and description',
      products: [],
      image: room.renderKey ? assetUrl(room.renderKey, 'card') : undefined,
    }
  }
  if (section.kind === 'render') {
    return { section, kicker: 'Mockup', title: 'Rendered mockup', sub: 'Picture and tiles', products: [] }
  }
  if (section.kind === 'showroom') {
    /* A room from TT Virtual Showroom: its picture, and the tiles it was made from. */
    const room = useStudioRooms.getState().rooms.find((r) => r.id === section.roomId)
    if (!room) return null
    return {
      section, kicker: `Showroom · ${room.category}`, title: room.name, sub: 'Picture and tiles',
      products: repository.productsIn(room.productIds), image: assetUrl(room.imageKey, 'card'),
    }
  }
  // design — a moodboard or a free-style layout composed during the visit
  const d = section.design
  return {
    section,
    kicker: d.kind === 'moodboard' ? 'Moodboard' : 'Free Style design',
    title: d.name,
    sub: `${d.items.length} pieces`,
    products: repository.productsIn(designProductIds(d)),
  }
}

function designProductIds(d: Design): string[] {
  const seen: string[] = []
  for (const i of [...d.items].sort((a, b) => a.z - b.z)) {
    if (i.kind === 'material' && i.productId && !seen.includes(i.productId)) seen.push(i.productId)
  }
  return seen
}

/* The categories the diagram names in step 2, in that order (display panels
   went with iMerchandise). */
const GROUPS = ['Products', 'Mockups', 'Boards', 'Catalogues'] as const
type Group = typeof GROUPS[number]

function groupOf(s: ShareSection): Group {
  switch (s.kind) {
    case 'room': return 'Mockups'
    case 'render': return 'Mockups'
    case 'showroom': return 'Mockups'
    case 'design': return 'Boards'
    case 'catalogue': return 'Catalogues'
    default: return 'Products' // products and collections both read as products
  }
}

function keyOf(s: ShareSection) {
  return s.kind === 'product' ? `p:${s.productId}`
    : s.kind === 'collection' ? `c:${s.collectionId}`
    : s.kind === 'catalogue' ? `k:${s.catalogueId}`
    : s.kind === 'room' ? `r:${s.roomId}`
    : s.kind === 'render' ? `n:${s.renderId}`
    : s.kind === 'showroom' ? `s:${s.roomId}`
    : `d:${s.design.id}`
}

function buildTitle(resolved: Described[]): string {
  if (resolved.length === 0) return 'Tile Theory selection'
  if (resolved.length === 1) return resolved[0].title
  return `${resolved[0].title} and ${resolved.length - 1} more`
}

/* 'done' must be in this list. Without it indexOf returns -1, every other step
   counts as being past it, and the final circle renders as already completed. */
const stepIndex = (s: string) => ['include', 'preview', 'qr', 'done'].indexOf(s)

function Arrow() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}
