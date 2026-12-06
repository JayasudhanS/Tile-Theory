import { useEffect, useMemo, useRef, useState } from 'react'
import { repository } from '../../data/repository'
import { assetUrl, TileImage } from '../TileImage'
import { useSpeech } from '../../hooks/useSpeech'
import { approveMockup, generateMockup } from '../../data/ttMoodboards'
import { feet } from '../../data/trayLayout'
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
    result    The picture. It is ALREADY in Rendered Mockups — every generated
              picture is kept the moment it is made (the owner's rule), so
              there is nothing to approve and nothing to lose. From here:
              Regenerate · Swap tiles (each adds another picture) · Share to
              the customer (the board, its tiles and this picture) · Done.
    more      A Moodboard only, and only if wanted: also add the picture to
              TTMockup, and/or make it a 360° room in TT Virtual Showroom.
              Free Style has neither — its pictures stay in Rendered Mockups.
*/

const EXAMPLES = [
  'A bright 10 x 10 ft bathroom with a walk-in shower and a wooden vanity',
  'A modern living room with large windows and a low grey sofa',
  'A warm open kitchen with an island and pendant lights',
  'A calm bedroom with soft evening light',
]
const CATEGORY_HINTS = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial']
/* Where a room stands in TT Virtual Showroom. */
const SHOWROOM_CATEGORIES = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial', 'Other']

type Step = 'describe' | 'working' | 'result' | 'more'

export function AiMockupPanel({
  source, tiles, sizes, roomImageKey, roomPreview, boardId, boardName, onClose, onMade, onSent, onShare, panelRef,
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
  /** A picture was generated — it is in Rendered Mockups already. */
  onMade: (render: Render) => void
  /** The picture was also added to TTMockup and/or TT Virtual Showroom. */
  onSent: (sent: { render: Render; mockupId?: string | null; mockupName?: string; showroomRoomId?: string | null }) => void
  /** Share the board with this picture, straight to the QR. */
  onShare: (render: Render) => void
  panelRef?: React.Ref<HTMLElement>
}) {
  const [step, setStep] = useState<Step>('describe')
  const [description, setDescription] = useState('')
  /* Swap tiles rotates this, never the board itself. */
  const [order, setOrder] = useState<string[]>(() => tiles.map((t) => t.id))
  /*
    WHERE EACH TILE WENT — read by the server from the customer's own words
    ("chessboard marble as a floor tile…"), and shown back here once a picture
    is made. Swap tiles rotates exactly these; a new description starts over.
  */
  const [surfaces, setSurfaces] = useState<Record<string, string>>({})
  useEffect(() => { setSurfaces({}) }, [description])
  const [made, setMade] = useState<Render | null>(null)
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

  /* The optional extras, a Moodboard's only. */
  const offersMore = source === 'moodboard'
  const [toMockup, setToMockup] = useState(false)
  const [mockName, setMockName] = useState(boardName ?? '')
  const [category, setCategory] = useState('')
  const [toShowroom, setToShowroom] = useState(false)
  const [roomCategory, setRoomCategory] = useState('')
  const [roomName, setRoomName] = useState('')
  const categories = useMemo(() => {
    const inUse = [...new Set(repository.allRooms().map((r) => r.category))]
    const seen = new Set(inUse.map((c) => c.toLowerCase()))
    return [...inUse, ...CATEGORY_HINTS.filter((h) => !seen.has(h.toLowerCase()))]
  }, [])
  const inMockup = Boolean(made?.mockupId)
  const inShowroom = Boolean(made?.showroomRoomId)

  const byId = useMemo(() => new Map(tiles.map((t) => [t.id, t])), [tiles])
  const placed: { surface: string; product: Product }[] = []
  order.forEach((id, i) => {
    const product = byId.get(id)
    if (product) placed.push({ surface: surfaces[id] ?? `T${i + 1}`, product })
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

  async function run(nextOrder: string[], nextSurfaces: Record<string, string> = surfaces) {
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
      /* Only a Swap sends surfaces (the last picture's, rotated); otherwise the description decides. */
      ...(Object.keys(nextSurfaces).length ? { surfaces: nextSurfaces } : {}),
      name: boardName ? `${boardName} — mockup` : undefined,
    }).finally(() => { inFlight.current = false })
    if (!res.ok) {
      setError(res.offline ? 'Cannot reach the Tile Theory server.' : res.error)
      setStep(made ? 'result' : 'describe')
      return
    }
    setOrder(nextOrder)
    setSurfaces(Object.fromEntries((res.data.placements ?? []).map((p) => [p.productId, p.surface])))
    setMade(res.data)
    /* A new picture has not been sent anywhere else yet. */
    setToMockup(false); setToShowroom(false)
    setStep('result')
    onMade(res.data)
  }

  useEffect(() => {
    if (step === 'result') {
      self.current?.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' })
    }
  }, [step])

  const regenerate = () => run(order)
  /* Swap tiles: each tile takes the NEXT tile's surface — the user's surfaces, rotated, none invented. */
  const swapTiles = () => {
    const assigned = order.filter((id) => surfaces[id])
    if (assigned.length < 2) return run(order)
    const next = { ...surfaces }
    assigned.forEach((id, i) => { next[id] = surfaces[assigned[(i + 1) % assigned.length]!]! })
    return run(order, next)
  }

  function openMore() {
    setError(null)
    const guess = SHOWROOM_CATEGORIES.find((c) => c.toLowerCase() === category.trim().toLowerCase()) ?? ''
    if (!roomCategory) setRoomCategory(guess)
    if (!roomName) setRoomName(mockName.trim() || boardName || 'Studio room')
    setStep('more')
  }

  /* Send it on — to TTMockup, to the showroom, or both. Each happens once. */
  async function sendOn() {
    if (!made) return
    const wantsMockup = toMockup && !inMockup
    const wantsRoom = toShowroom && !inShowroom
    if (!wantsMockup && !wantsRoom) { setError('Tick TTMockup, the showroom, or both.'); return }
    if (wantsMockup && (!mockName.trim() || !category.trim())) {
      setError('Give the mockup a name and a category — TTMockup files it under that category.')
      return
    }
    if (wantsRoom && !roomCategory) { setError('Choose where the room goes in the showroom.'); return }
    setBusy(true); setError(null)
    const res = await approveMockup(made.id, {
      ttmockup: wantsMockup ? { name: mockName.trim(), category: category.trim(), description } : null,
      showroom: wantsRoom ? { category: roomCategory, name: roomName.trim() || undefined } : null,
    })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    setMade(res.data.render)
    onSent({ render: res.data.render, mockupId: res.data.mockupId, mockupName: mockName.trim(), showroomRoomId: res.data.showroomRoomId })
    setStep('result')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || step === 'working') return
      /* Typing in the description is not a request to close the panel. */
      if (e.target instanceof Element && e.target.closest('textarea, input')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const n = placed.length
  const title = step === 'describe' ? 'Describe the room'
    : step === 'working' ? 'Making the mockup…'
    : step === 'more' ? 'Add it somewhere else too?'
    : 'Your mockup'
  const lede = step === 'describe'
    ? `The AI lays your ${n} tile${n === 1 ? '' : 's'} into it, at the sizes set on the board.`
    : step === 'working'
      ? `Laying ${n} tile${n === 1 ? '' : 's'} into the room.`
      : step === 'more'
        ? 'Both are optional. The picture stays in Rendered Mockups whatever you choose.'
        : 'Saved to Rendered Mockups. Share it with the customer, or try another arrangement.'

  return (
    <aside className={`bb2__col aip is-${step}`} ref={setSelf} aria-label="Create a mockup with AI">
      <header className="aip__head">
        <div className="aip__titles">
          <span className="aip__kicker">{source === 'moodboard' ? 'Moodboard' : 'Free Style'} · AI mockup</span>
          <h2>{title}</h2>
          <p>{lede}</p>
        </div>
        <button className="bb2__panelclose" onClick={onClose} disabled={step === 'working'}
          aria-label="Close the mockup panel">×</button>
      </header>

      <div className="aip__scroll scroll">
        {/* THE PICTURE LEADS once there is one: it is what the step is about, and
            on a short screen the tile list under it can scroll out of the way. */}
        {(step === 'result' || step === 'more') && made && (
          <section className="aip__sect">
            <figure className="aip__figure">
              <img src={assetUrl(made.imageKey, 'full')} alt="The generated mockup" />
              {made.sample && <figcaption>Sample — AI is not connected, so this was composed locally.</figcaption>}
              {/* What it was drawn to — the thing a client asks next ("how many tiles is that?"). */}
              {!made.sample && made.scale && (
                <figcaption className="aip__scale">
                  Room {made.scale.room.label}{made.scale.room.stated ? '' : ' (typical size)'}
                  {made.scale.floor && (
                    <> · floor {count(made.scale.floor.across)} × {count(made.scale.floor.deep)} tiles of {feet(made.scale.floor.size)}</>
                  )}
                </figcaption>
              )}
            </figure>
            {step === 'result' && (inMockup || inShowroom) && (
              <p className="aip__quiet">
                {[inMockup && 'Also in TTMockup', inShowroom && 'its 360° room is in TT Virtual Showroom (ready in a minute or two)']
                  .filter(Boolean).join(' · ')}
              </p>
            )}
          </section>
        )}

        {step === 'more' && (
          <>
            <section className="aip__sect aip__approve">
              <label className="aip__opt">
                <input type="checkbox" name="to-ttmockup" checked={toMockup || inMockup} disabled={inMockup}
                  onChange={(e) => setToMockup(e.target.checked)} />
                <span><b>Add to TTMockup</b><em>{inMockup ? 'Already there.' : 'A copy of the picture, filed under a category, with these tiles as its tiles used.'}</em></span>
              </label>
              {toMockup && !inMockup && (
                <>
                  <label>
                    <span>Name in TTMockup</span>
                    <input name="mockup-name" autoComplete="off" value={mockName} maxLength={160}
                      onChange={(e) => setMockName(e.target.value)} placeholder="Marble bathroom" />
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
                </>
              )}
            </section>

            <section className="aip__sect aip__approve aip__showroom">
              <label className="aip__opt">
                <input type="checkbox" name="to-showroom" checked={toShowroom || inShowroom} disabled={inShowroom}
                  onChange={(e) => setToShowroom(e.target.checked)} />
                <span><b>Make a 360° room in TT Virtual Showroom</b><em>{inShowroom ? 'Already there.' : 'The same room with the same tiles, all the way round. It takes a minute or two.'}</em></span>
              </label>
              {toShowroom && !inShowroom && (
                <>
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
                </>
              )}
            </section>
          </>
        )}

        {/* ------------------------------------------------ which tile where */}
        {step !== 'more' && (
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
                    <em>{feet(sizeOf(product))}</em>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* ----------------------------------------------------- describe */}
        {step === 'describe' && (
          <>
            <section className="aip__sect">
              <label className="aip__label" htmlFor="aip-desc">
                {roomImageKey ? 'What should their room become?' : 'What kind of room, what size, and how should it feel?'}
              </label>
              <div className="aip__field">
                <textarea
                  id="aip-desc"
                  name="mockup-description"
                  autoComplete="off"
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={roomImageKey
                    ? 'Finish this room as a bright living room — chessboard marble on the floor, sand diagonal on the walls'
                    : 'A 10 x 15 ft bathroom — chessboard marble as the floor, sand diagonal ceramic on the walls, black penny round as a highlighter'}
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
            <button className="aip__ghost" onClick={onClose}>Cancel</button>
            <span className="aip__grow" />
            <button className="aip__primary" onClick={() => run(order)} disabled={n === 0}>
              <SparkGlyph /> Generate mockup
            </button>
          </>
        )}
        {step === 'result' && made && (
          <>
            <button className="aip__ghost" onClick={onClose}>Done</button>
            <span className="aip__grow" />
            <button className="aip__second" onClick={regenerate}><RedoGlyph /> Regenerate</button>
            <button className="aip__second" onClick={swapTiles} disabled={order.length < 2}
              title={order.length < 2 ? 'Add a second tile to the board to swap' : 'Try the tiles in another arrangement'}>
              <SwapGlyph /> Swap tiles
            </button>
            {offersMore && !(inMockup && inShowroom) && (
              <button className="aip__second" onClick={openMore}
                title="Optional: also add it to TTMockup, or make its 360° room">
                <PlusGlyph /> TTMockup / 360°
              </button>
            )}
            <button className="aip__primary" onClick={() => onShare(made)}>
              <ShareGlyph /> Share to customer
            </button>
          </>
        )}
        {step === 'more' && (
          <>
            <button className="aip__ghost" onClick={() => { setError(null); setStep('result') }} disabled={busy}>Back</button>
            <span className="aip__grow" />
            <button className="aip__primary" disabled={busy || !((toMockup && !inMockup) || (toShowroom && !inShowroom))}
              onClick={() => void sendOn()}>
              {busy ? 'Adding…' : <><TickGlyph /> Add</>}
            </button>
          </>
        )}
        {step === 'working' && <span className="aip__grow" />}
      </footer>
    </aside>
  )
}

/* 10 → "10", 7.33 → "7.3": a tile count, as someone would say it. */
const count = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1))

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function MicGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg> }
function SpeakerGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /></svg> }
function SparkGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M12 3.5l1.9 5.2 5.3 1.9-5.3 1.9L12 17.7l-1.9-5.2-5.3-1.9 5.3-1.9z" /><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></svg> }
function RedoGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4.2h-4.2" /></svg> }
function SwapGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" /></svg> }
function TickGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
function PlusGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M12 5v14M5 12h14" /></svg> }
function ShareGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
