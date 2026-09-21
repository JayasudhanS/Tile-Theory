import { useEffect, useMemo, useState } from 'react'
import { repository } from '../../data/repository'
import { assetUrl, TileImage } from '../TileImage'
import { useSpeech } from '../../hooks/useSpeech'
import {
  approveMockup, discardMockup, generateMockup, surfaceFor, type Approved,
} from '../../data/ttMoodboards'
import type { Product, Render, RenderSource } from '../../data/types'
import './AiMockupDialog.css'

/*
  CREATE A MOCKUP WITH AI — describe, preview, then keep it or try again.

  1  DESCRIBE. Typed, or spoken with the mic (and read back with the speaker,
     to check what was heard). The tiles are listed with where each will go.
  2  PREVIEW. The picture, and which tile went where. Along the bottom:
       Regenerate  — the same brief again, a new picture
       Swap tiles  — rotate which tile goes on the floor, walls and feature
                     wall, and try that combination
       Discard     — throw this one away
       Approve     — keep it: into Rendered Mockups (Free Style, Try IVA
                     Custom), or into TTMockup (a Moodboard, admins only —
                     which asks for the mockup's name and category first)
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

type Step = 'describe' | 'working' | 'preview' | 'approve'

export function AiMockupDialog({
  source, tiles, roomImageKey, roomPreview, boardId, boardName, onClose, onApproved,
}: {
  source: RenderSource
  /** The board's tiles, in board order. */
  tiles: Product[]
  roomImageKey?: string | null
  roomPreview?: string | null
  boardId?: string | null
  boardName?: string
  onClose: () => void
  onApproved: (result: Approved) => void
}) {
  const [step, setStep] = useState<Step>('describe')
  const [description, setDescription] = useState('')
  /* Swap tiles rotates this, never the board itself. */
  const [order, setOrder] = useState<string[]>(() => tiles.map((t) => t.id))
  const [draft, setDraft] = useState<Render | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const speech = useSpeech()

  /* A Moodboard's mockup becomes a TTMockup mockup, which needs these. */
  const [mockName, setMockName] = useState(boardName ?? '')
  const [category, setCategory] = useState('')
  const categories = useMemo(() => {
    const inUse = [...new Set(repository.allRooms().map((r) => r.category))]
    const seen = new Set(inUse.map((c) => c.toLowerCase()))
    return [...inUse, ...CATEGORY_HINTS.filter((h) => !seen.has(h.toLowerCase()))]
  }, [])

  const byId = useMemo(() => new Map(tiles.map((t) => [t.id, t])), [tiles])
  const placed = order.map((id, i) => ({ surface: surfaceFor(i), product: byId.get(id) })).filter((p) => p.product) as
    { surface: string; product: Product }[]

  async function run(nextOrder: string[]) {
    setError(null)
    setStep('working')
    const res = await generateMockup({
      source, productIds: nextOrder, description, roomImageKey, boardId,
      name: boardName, replaces: draft?.id ?? null,
    })
    if (!res.ok) {
      setError(res.offline ? 'Cannot reach the Tile Theory server.' : res.error)
      setStep(draft ? 'preview' : 'describe')
      return
    }
    setOrder(nextOrder)
    setDraft(res.data)
    setStep('preview')
  }

  const regenerate = () => run(order)
  const swapTiles = () => run([...order.slice(1), order[0]!])

  async function discard() {
    if (draft) await discardMockup(draft.id)
    setDraft(null)
    setStep('describe')
  }

  async function approve() {
    if (!draft) return
    if (source === 'moodboard' && step !== 'approve') { setStep('approve'); return }
    if (source === 'moodboard' && (!mockName.trim() || !category.trim())) {
      setError('Give the mockup a name and a category — TTMockup files it under that category.')
      return
    }
    setBusy(true); setError(null)
    const res = await approveMockup(draft.id, source === 'moodboard'
      ? { name: mockName.trim(), category: category.trim(), description }
      : { name: boardName ? `${boardName} — mockup` : undefined })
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
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && step !== 'working') void close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const where = source === 'moodboard' ? 'TTMockup' : 'Rendered Mockups'

  return (
    <div className="aimk" role="dialog" aria-label="Create a mockup with AI">
      <div className="aimk__scrim" onClick={() => { if (step !== 'working') void close() }} />
      <div className={`aimk__sheet is-${step}`}>
        <header className="aimk__head">
          <div>
            <span className="aimk__kicker">
              {source === 'iva' ? 'Try IVA Custom' : source === 'moodboard' ? 'Moodboard' : 'Free Style'} · AI mockup
            </span>
            <h2>
              {step === 'describe' ? 'Describe the room'
                : step === 'working' ? 'Making the mockup…'
                : step === 'approve' ? 'Save to TTMockup'
                : 'Preview'}
            </h2>
          </div>
          <button className="aimk__close" onClick={() => void close()} disabled={step === 'working'} aria-label="Close">×</button>
        </header>

        {/* ------------------------------------------------ which tile where */}
        <ol className="aimk__placed" aria-label="Where each tile goes">
          {roomImageKey && roomPreview && (
            <li className="aimk__room">
              <img src={roomPreview} alt="" />
              <span><b>Room</b><em>your photo</em></span>
            </li>
          )}
          {placed.map(({ surface, product }) => (
            <li key={product.id}>
              <span className="aimk__face"><TileImage product={product} /></span>
              <span><b>{surface}</b><em>{product.name}</em></span>
            </li>
          ))}
        </ol>

        {/* ----------------------------------------------------- describe */}
        {step === 'describe' && (
          <div className="aimk__body">
            <label className="aimk__label" htmlFor="aimk-desc">
              {source === 'iva'
                ? 'What should this room become? Say it or type it.'
                : 'What kind of room, and how should it feel? Say it or type it.'}
            </label>
            <div className="aimk__descwrap">
              <textarea
                id="aimk-desc"
                name="mockup-description"
                autoComplete="off"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={source === 'iva' ? 'Finish this room as a bright living room with a low sofa' : EXAMPLES[0]}
                maxLength={1200}
              />
              <div className="aimk__voice">
                {speech.canListen && (
                  <button type="button" className={`aimk__mic ${speech.listening ? 'is-on' : ''}`}
                    onClick={() => (speech.listening ? speech.stopListening() : speech.listen(description, setDescription))}>
                    <MicGlyph /> {speech.listening ? 'Listening… tap to stop' : 'Speak'}
                  </button>
                )}
                {speech.canSpeak && description.trim() && (
                  <button type="button" className="aimk__say"
                    onClick={() => (speech.speaking ? speech.stopSpeaking() : speech.speak(description))}>
                    <SpeakerGlyph /> {speech.speaking ? 'Stop' : 'Read aloud'}
                  </button>
                )}
              </div>
            </div>
            {!description.trim() && (
              <div className="aimk__examples">
                {EXAMPLES.map((ex) => <button type="button" key={ex} onClick={() => setDescription(ex)}>{ex}</button>)}
              </div>
            )}
          </div>
        )}

        {/* ------------------------------------------------------ working */}
        {step === 'working' && (
          <div className="aimk__body aimk__working" role="status">
            <span className="aimk__spinner" aria-hidden />
            <p>Laying {placed.length} tile{placed.length === 1 ? '' : 's'} into the room. This usually takes 10–40 seconds.</p>
          </div>
        )}

        {/* ------------------------------------------------------ preview */}
        {(step === 'preview' || step === 'approve') && draft && (
          <div className="aimk__body aimk__preview">
            <figure>
              <img src={assetUrl(draft.imageKey, 'full')} alt="The generated mockup" />
              {draft.sample && <figcaption>Sample — AI is not connected, so this was composed locally.</figcaption>}
            </figure>

            {step === 'approve' && (
              <div className="aimk__approve">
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
                <div className="aimk__cats">
                  {categories.map((c) => (
                    <button type="button" key={c} className={category.toLowerCase() === c.toLowerCase() ? 'is-on' : ''}
                      onClick={() => setCategory(c)}>{c}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {error && <p className="aimk__error" role="alert">{error}</p>}

        {/* ------------------------------------------------- the bottom bar */}
        <footer className="aimk__foot">
          {step === 'describe' && (
            <>
              <button className="aimk__ghost" onClick={() => void close()}>Cancel</button>
              <span className="aimk__grow" />
              <button className="aimk__primary" onClick={() => run(order)}>
                <SparkGlyph /> Generate mockup
              </button>
            </>
          )}
          {step === 'preview' && (
            <>
              <button className="aimk__ghost" onClick={discard}>Discard</button>
              <span className="aimk__grow" />
              <button className="aimk__second" onClick={regenerate}><RedoGlyph /> Regenerate</button>
              <button className="aimk__second" onClick={swapTiles} disabled={order.length < 2}
                title={order.length < 2 ? 'Add a second tile to the board to swap' : 'Try the tiles in another arrangement'}>
                <SwapGlyph /> Swap tiles
              </button>
              <button className="aimk__primary" onClick={approve} disabled={busy}>
                <TickGlyph /> Approve
              </button>
            </>
          )}
          {step === 'approve' && (
            <>
              <button className="aimk__ghost" onClick={() => setStep('preview')} disabled={busy}>Back</button>
              <span className="aimk__grow" />
              <button className="aimk__primary" onClick={approve} disabled={busy}>
                {busy ? 'Saving…' : `Save to ${where}`}
              </button>
            </>
          )}
          {step === 'working' && <span className="aimk__grow" />}
        </footer>
      </div>
    </div>
  )
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function MicGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg> }
function SpeakerGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /></svg> }
function SparkGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M12 3.5l1.9 5.2 5.3 1.9-5.3 1.9L12 17.7l-1.9-5.2-5.3-1.9 5.3-1.9z" /><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></svg> }
function RedoGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4.2h-4.2" /></svg> }
function SwapGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" /></svg> }
function TickGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
