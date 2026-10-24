import { useEffect, useMemo, useRef, useState } from 'react'
import { repository } from '../../data/repository'
import { assetUrl, TileImage } from '../TileImage'
import { useSpeech } from '../../hooks/useSpeech'
import {
  approveMockup, discardMockup, generateMockup, surfaceFor, type Approved,
} from '../../data/ttMoodboards'
import { millimetres } from '../../data/trayLayout'
import type { Product, Render, RenderSource } from '../../data/types'
import './AiMockupPanel.css'

/*
  CREATE A MOCKUP WITH AI — a panel in the board's own row, not a sheet over it.

  It used to be a modal: the board, the tiles and the tile being looked at all
  went dark behind it, which is exactly when somebody wants to glance back at
  them ("is that the 800 or the 600?"). It is now one more column in the
  sideways page, standing to the right of the tile details — the board stays in
  view and in reach, and the panel brings itself on screen when it opens.

  One panel that changes step rather than a chain of them:

    describe  Which tile goes where, at what size — then what the room is.
              Typed, or spoken with the mic (and read back, to check what was
              heard).
    working   The same tiles, and how long it has been.
    preview   The picture. Regenerate · Swap tiles · Discard · Approve.
    approve   (a Moodboard only) name and category for TTMockup.
    showroom  Add this room to TT Virtual Showroom? Asked of the person
              approving, never assumed: yes, under a category — and the
              server makes a matching 360° of the same room — or Not now.
              (Try IVA Custom is a client's own room, so it is not asked.)

  The decisions live in the footer, so Approve is always bottom right.
  Each new preview replaces the last on the server, so trying ten versions
  leaves one draft behind, not ten.
*/

const EXAMPLES = [
  'A bright, airy bathroom with a walk-in shower and a wooden vanity',
  'A modern living room with large windows and a low grey sofa',
  'A warm open kitchen with an island and pendant lights',
  'A calm bedroom with soft evening light',
]
const CATEGORY_HINTS = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial']
/* Where a room stands in TT Virtual Showroom. */
const SHOWROOM_CATEGORIES = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial', 'Other']

type Step = 'describe' | 'working' | 'preview' | 'approve' | 'showroom'

export function AiMockupPanel({
  source, tiles, sizes, roomImageKey, roomPreview, boardId, boardName, onClose, onApproved, panelRef,
}: {
  source: RenderSource
  /** The board's tiles, in board order. */
  tiles: Product[]
  /** The format each tile is laid in on THIS board, in mm ("800x800"). */
  sizes: Record<string, string>
  roomImageKey?: string | null
  roomPreview?: string | null
  boardId?: string | null
  boardName?: string
  onClose: () => void
  onApproved: (result: Approved) => void
  panelRef?: React.Ref<HTMLElement>
}) {
  const [step, setStep] = useState<Step>('describe')
  const [description, setDescription] = useState('')
  /* Swap tiles rotates this, never the board itself. */
  const [order, setOrder] = useState<string[]>(() => tiles.map((t) => t.id))
  const [draft, setDraft] = useState<Render | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const speech = useSpeech()

  /*
    The panel has to be on screen when its picture arrives. The row scrolls
    sideways and a generation takes the best part of a minute — long enough to
    have gone and looked at a tile — so the picture is not allowed to land
    off the edge. Both the board's ref (for opening it) and this one are kept.
  */
  const self = useRef<HTMLElement | null>(null)
  const setSelf = (el: HTMLElement | null) => {
    self.current = el
    if (typeof panelRef === 'function') panelRef(el)
    else if (panelRef) (panelRef as React.MutableRefObject<HTMLElement | null>).current = el
  }

  /* A Moodboard's mockup becomes a TTMockup mockup, which needs these. */
  const [mockName, setMockName] = useState(boardName ?? '')
  const [category, setCategory] = useState('')
  const categories = useMemo(() => {
    const inUse = [...new Set(repository.allRooms().map((r) => r.category))]
    const seen = new Set(inUse.map((c) => c.toLowerCase()))
    return [...inUse, ...CATEGORY_HINTS.filter((h) => !seen.has(h.toLowerCase()))]
  }, [])

  /* TT Virtual Showroom: the category it would stand under, and its name there. */
  const [roomCategory, setRoomCategory] = useState('')
  const [roomName, setRoomName] = useState('')
  const asksShowroom = source !== 'iva'

  const byId = useMemo(() => new Map(tiles.map((t) => [t.id, t])), [tiles])
  const placed: { surface: string; product: Product }[] = []
  order.forEach((id, i) => {
    const product = byId.get(id)
    if (product) placed.push({ surface: surfaceFor(i), product })
  })

  /* The format a tile will be drawn at: what was set on the board, else its own. */
  const sizeOf = (p: Product) => sizes[p.id] ?? p.size

  /* How long the picture has taken, so a minute of waiting is not a mystery. */
  useEffect(() => {
    if (step !== 'working') return
    const t0 = Date.now()
    setElapsed(0)
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000)
    return () => window.clearInterval(id)
  }, [step])

  /*
    A tap lands before React has re-rendered the button away, so a quick
    double tap used to send two paid generations. This closes the door
    synchronously; the server refuses a second one as well.
  */
  const inFlight = useRef(false)

  async function run(nextOrder: string[]) {
    if (inFlight.current) return
    inFlight.current = true
    setError(null)
    setStep('working')
    /* Only this board's tiles, and only their sizes — the order may rotate. */
    const chosen: Record<string, string> = {}
    for (const id of nextOrder) {
      const p = byId.get(id)
      if (p) chosen[id] = sizes[id] ?? p.size
    }
    const res = await generateMockup({
      source, productIds: nextOrder, sizes: chosen, description, roomImageKey, boardId,
      name: boardName, replaces: draft?.id ?? null,
    }).finally(() => { inFlight.current = false })
    if (!res.ok) {
      setError(res.offline ? 'Cannot reach the Tile Theory server.' : res.error)
      setStep(draft ? 'preview' : 'describe')
      return
    }
    setOrder(nextOrder)
    setDraft(res.data)
    setStep('preview')
  }

  useEffect(() => {
    if (step === 'preview') {
      self.current?.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' })
    }
  }, [step])

  const regenerate = () => run(order)
  const swapTiles = () => run([...order.slice(1), order[0]!])

  async function discard() {
    if (draft) await discardMockup(draft.id)
    setDraft(null)
    setStep('describe')
  }

  const keptName = source === 'moodboard' ? mockName.trim() : (boardName ? `${boardName} — mockup` : '')

  async function approve() {
    if (!draft) return
    if (source === 'moodboard' && step === 'preview') { setStep('approve'); return }
    if (source === 'moodboard' && (!mockName.trim() || !category.trim())) {
      setError('Give the mockup a name and a category — TTMockup files it under that category.')
      return
    }
    /* Then the question: should it join TT Virtual Showroom? */
    if (asksShowroom && step !== 'showroom') {
      setError(null)
      const guess = SHOWROOM_CATEGORIES.find((c) => c.toLowerCase() === category.trim().toLowerCase()) ?? ''
      if (!roomCategory) setRoomCategory(guess)
      if (!roomName) setRoomName(keptName || 'Studio room')
      setStep('showroom')
      return
    }
    await keep(null)
  }

  /* Approve for real — with the showroom's yes (and its category), or without. */
  async function keep(showroom: { category: string; name?: string } | null) {
    if (!draft) return
    setBusy(true); setError(null)
    const res = await approveMockup(draft.id, {
      ...(source === 'moodboard'
        ? { name: mockName.trim(), category: category.trim(), description }
        : { name: keptName || undefined }),
      showroom,
    })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    onApproved(res.data)
  }

  /* Closing with an unapproved preview throws it away rather than leaving it. */
  async function close() {
    if (draft && step !== 'working') await discardMockup(draft.id)
    onClose()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || step === 'working') return
      /* Typing in the description is not a request to close the panel. */
      if (e.target instanceof Element && e.target.closest('textarea, input')) return
      void close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const where = source === 'moodboard' ? 'TTMockup' : 'Rendered Mockups'
  const n = placed.length
  const title = step === 'describe' ? 'Describe the room'
    : step === 'working' ? 'Making the mockup…'
    : step === 'approve' ? 'Save to TTMockup'
    : step === 'showroom' ? 'Add to TT Virtual Showroom?'
    : 'Preview'
  const lede = step === 'describe'
    ? `The AI lays your ${n} tile${n === 1 ? '' : 's'} into it, at the sizes set on the board.`
    : step === 'working'
      ? `Laying ${n} tile${n === 1 ? '' : 's'} into the room.`
      : step === 'preview'
        ? 'Happy with it? Approve to keep it, or try another arrangement.'
        : step === 'showroom'
          ? `It is kept in ${where} either way. Say yes and it also becomes a room in the showroom, with a 360° view of the same room.`
          : `Name it and file it — it appears in ${where}.`

  return (
    <aside className={`bb2__col aip is-${step}`} ref={setSelf} aria-label="Create a mockup with AI">
      <header className="aip__head">
        <div className="aip__titles">
          <span className="aip__kicker">{source === 'moodboard' ? 'Moodboard' : 'Free Style'} · AI mockup</span>
          <h2>{title}</h2>
          <p>{lede}</p>
        </div>
        <button className="bb2__panelclose" onClick={() => void close()} disabled={step === 'working'}
          aria-label="Close the mockup panel">×</button>
      </header>

      <div className="aip__scroll scroll">
        {/* THE PICTURE LEADS once there is one: it is what the step is about, and
            on a short screen the tile list under it can scroll out of the way. */}
        {/* ------------------------------------------------------ preview */}
        {(step === 'preview' || step === 'approve' || step === 'showroom') && draft && (
          <section className="aip__sect">
            <figure className="aip__figure">
              <img src={assetUrl(draft.imageKey, 'full')} alt="The generated mockup" />
              {draft.sample && <figcaption>Sample — AI is not connected, so this was composed locally.</figcaption>}
              {!draft.sample && draft.enhanced && (
                <figcaption className="aip__enhanced">
                  {draft.enhancedBy === 'realesrgan' ? 'Enhanced 2× with Real-ESRGAN' : 'Enhanced 2× (sharpened)'}
                </figcaption>
              )}
            </figure>
          </section>
        )}

        {step === 'showroom' && (
          <section className="aip__sect aip__approve aip__showroom">
            <h3 className="aip__label">Where does it go in the showroom?</h3>
            <div className="aip__cats" role="radiogroup" aria-label="Showroom category">
              {SHOWROOM_CATEGORIES.map((c) => (
                <button type="button" key={c} role="radio" aria-checked={roomCategory === c}
                  className={roomCategory === c ? 'is-on' : ''} onClick={() => setRoomCategory(c)}>{c}</button>
              ))}
            </div>
            <label>
              <span>Name in the showroom</span>
              <input name="showroom-name" autoComplete="off" value={roomName} maxLength={160}
                onChange={(e) => setRoomName(e.target.value)} placeholder="Calm marble bathroom" />
            </label>
            <p className="aip__quiet">
              The 360° view is made from this picture and the same tiles, then enhanced — it takes a minute
              or two, and appears in TT Virtual Showroom when it is ready.
            </p>
          </section>
        )}

        {step === 'approve' && (
          <section className="aip__sect aip__approve">
            <label>
              <span>Name in TTMockup</span>
              <input name="mockup-name" autoComplete="off" value={mockName} maxLength={160}
                onChange={(e) => setMockName(e.target.value)} placeholder="Marble bathroom" autoFocus />
            </label>
            <label>
              <span>Category</span>
              <input name="mockup-category" autoComplete="off" value={category} maxLength={80}
                onChange={(e) => setCategory(e.target.value)} placeholder="Bathroom" />
            </label>
            <div className="aip__cats">
              {categories.map((c) => (
                <button type="button" key={c} className={category.toLowerCase() === c.toLowerCase() ? 'is-on' : ''}
                  onClick={() => setCategory(c)}>{c}</button>
              ))}
            </div>
          </section>
        )}


        {/* ------------------------------------------------ which tile where */}
        <section className="aip__sect">
          <h3 className="aip__label">Tiles in this room <em>{n}</em></h3>
          <ol className="aip__placed" aria-label="Where each tile goes">
            {roomImageKey && roomPreview && (
              <li className="aip__room">
                <img src={roomPreview} alt="" />
                <span><b>Their room</b><strong>Kept as it is</strong><em>Your photo</em></span>
              </li>
            )}
            {placed.map(({ surface, product }, i) => (
              <li key={product.id}>
                <span className="aip__face"><TileImage product={product} /><i>{i + 1}</i></span>
                <span className="aip__what">
                  <b>{surface}</b>
                  <strong>{product.name}</strong>
                  <em>{millimetres(sizeOf(product))}</em>
                </span>
              </li>
            ))}
          </ol>
        </section>

        {/* ----------------------------------------------------- describe */}
        {step === 'describe' && (
          <>
            <section className="aip__sect">
              <label className="aip__label" htmlFor="aip-desc">
                {roomImageKey ? 'What should their room become?' : 'What kind of room, and how should it feel?'}
              </label>
              <div className="aip__field">
                <textarea
                  id="aip-desc"
                  name="mockup-description"
                  autoComplete="off"
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={roomImageKey ? 'Finish this room as a bright living room with a low sofa' : EXAMPLES[0]}
                  maxLength={1200}
                />
                <div className="aip__tools">
                  {speech.canListen && (
                    <button type="button" className={`aip__tool ${speech.listening ? 'is-on' : ''}`}
                      onClick={() => (speech.listening ? speech.stopListening() : speech.listen(description, setDescription))}>
                      <MicGlyph /> {speech.listening ? 'Listening… tap to stop' : 'Speak'}
                    </button>
                  )}
                  {speech.canSpeak && description.trim() && (
                    <button type="button" className="aip__tool"
                      onClick={() => (speech.speaking ? speech.stopSpeaking() : speech.speak(description))}>
                      <SpeakerGlyph /> {speech.speaking ? 'Stop' : 'Read aloud'}
                    </button>
                  )}
                  <span className="aip__count">{description.length > 0 ? `${description.length} / 1200` : 'Say it or type it'}</span>
                </div>
              </div>
            </section>

            {!description.trim() && (
              <section className="aip__sect">
                <h3 className="aip__label">Or start from one of these</h3>
                <div className="aip__examples">
                  {EXAMPLES.map((ex) => (
                    <button type="button" key={ex} onClick={() => setDescription(ex)}>{ex}</button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {/* ------------------------------------------------------ working */}
        {step === 'working' && (
          <section className="aip__working" role="status" aria-live="polite">
            <span className="aip__bar" aria-hidden><i /></span>
            <p><strong>{elapsed}s</strong> — this usually takes 20 to 60 seconds.</p>
            <p className="aip__quiet">You can keep looking at the board; nothing here changes while it works.</p>
          </section>
        )}

        {error && <p className="aip__error" role="alert">{error}</p>}
      </div>

      {/* ----------------------------------------------------- the bottom bar */}
      <footer className="aip__foot">
        {step === 'describe' && (
          <>
            <button className="aip__ghost" onClick={() => void close()}>Cancel</button>
            <span className="aip__grow" />
            <button className="aip__primary" onClick={() => run(order)} disabled={n === 0}>
              <SparkGlyph /> Generate mockup
            </button>
          </>
        )}
        {step === 'preview' && (
          <>
            <button className="aip__ghost" onClick={discard}>Discard</button>
            <span className="aip__grow" />
            <button className="aip__second" onClick={regenerate}><RedoGlyph /> Regenerate</button>
            <button className="aip__second" onClick={swapTiles} disabled={order.length < 2}
              title={order.length < 2 ? 'Add a second tile to the board to swap' : 'Try the tiles in another arrangement'}>
              <SwapGlyph /> Swap tiles
            </button>
            <button className="aip__primary" onClick={approve} disabled={busy}>
              <TickGlyph /> Approve
            </button>
          </>
        )}
        {step === 'approve' && (
          <>
            <button className="aip__ghost" onClick={() => setStep('preview')} disabled={busy}>Back</button>
            <span className="aip__grow" />
            <button className="aip__primary" onClick={approve} disabled={busy}>
              {busy ? 'Saving…' : asksShowroom ? 'Next' : `Save to ${where}`}
            </button>
          </>
        )}
        {step === 'showroom' && (
          <>
            <button className="aip__ghost" onClick={() => setStep(source === 'moodboard' ? 'approve' : 'preview')} disabled={busy}>Back</button>
            <span className="aip__grow" />
            <button className="aip__second" onClick={() => void keep(null)} disabled={busy}>
              Not now
            </button>
            <button className="aip__primary" disabled={busy || !roomCategory}
              onClick={() => void keep({ category: roomCategory, name: roomName.trim() || undefined })}>
              {busy ? 'Saving…' : 'Add to showroom'}
            </button>
          </>
        )}
        {step === 'working' && <span className="aip__grow" />}
      </footer>
    </aside>
  )
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function MicGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg> }
function SpeakerGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /></svg> }
function SparkGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M12 3.5l1.9 5.2 5.3 1.9-5.3 1.9L12 17.7l-1.9-5.2-5.3-1.9 5.3-1.9z" /><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></svg> }
function RedoGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4.2h-4.2" /></svg> }
function SwapGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" /></svg> }
function TickGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
