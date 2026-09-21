import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Product } from '../data/types'
import { repository } from '../data/repository'
import { generateScene, ROOM_LABEL, LIGHT_LABEL, type SceneResult, type SceneSpec } from '../data/iva'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import { useDesignStore } from '../store/useDesignStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { MaterialLibrary } from '../components/MaterialLibrary'
import { IvaScene } from '../components/IvaScene'
import { TileImage } from '../components/TileImage'
import './Iva.css'

/*
  IVA (spec §18, diagram §11).

  The flow: choose a material → describe the room by typing or speaking →
  IVA composes it → the result fills the cast screen → try another description,
  regenerate, save into a board or a design, or share.

  Two things this screen must never do, and does not:
   · claim to be an accurate render (spec §18, §32) — the label under every
     result says what it is, and that wording follows into the PDF;
   · pretend an AI provider is connected when none is. The status line states
     plainly that the picture is composed on the iPad.
*/

const EXAMPLES = [
  'a modern hotel lobby with warm lighting and a reception desk, this tile on the floor',
  'a bright minimal kitchen with an island, this on the splashback wall',
  'a moody restaurant with low intimate lighting and banquette seating',
  'a calm bedroom in cool morning light with this on the floor',
]

export function Iva() {
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)
  const push = useToastStore((s) => s.push)
  const designStore = useDesignStore()

  const [product, setProduct] = useState<Product | null>(() => {
    const id = params.get('product')
    return id ? repository.getProduct(id) ?? null : null
  })
  const [description, setDescription] = useState('')
  const [result, setResult] = useState<SceneResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)

  /* Speech input — genuinely available on iPadOS Safari; the button simply is
     not shown where it is not. */
  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean((window as WindowWithSpeech).SpeechRecognition || (window as WindowWithSpeech).webkitSpeechRecognition)

  useEffect(() => () => recognitionRef.current?.stop(), [])

  const listen = () => {
    const w = window as WindowWithSpeech
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!Ctor) return
    const rec = new Ctor()
    recognitionRef.current = rec
    rec.lang = 'en-GB'
    rec.interimResults = true
    rec.continuous = false
    rec.onresult = (e: SpeechEvent) => {
      const text = Array.from(e.results).map((r) => r[0].transcript).join('')
      setDescription(text)
    }
    rec.onend = () => setListening(false)
    rec.onerror = () => { setListening(false); push('Could not hear that — type it instead') }
    setListening(true)
    rec.start()
  }

  const run = async () => {
    if (!product || !description.trim()) return
    setBusy(true)
    const r = await generateScene(description, product.id)
    setResult(r)
    setBusy(false)
  }

  /* Editing an interpretation chip re-composes immediately — the owner corrects
     the app on screen rather than retyping the sentence (spec §8). */
  const amend = (patch: Partial<SceneSpec>) => {
    if (!result) return
    setResult({ ...result, spec: { ...result.spec, ...patch } })
  }

  const saveInto = (kind: 'moodboard' | 'freestyle') => {
    if (!product) return
    designStore.startNew(kind)
    designStore.addMaterial(product.id, { x: 0.12, y: 0.14, w: 0.5, h: 0.5, role: 'main' })
    designStore.setName(`${ROOM_LABEL[result!.spec.room]} — ${product.name}`)
    push(`Added to a new ${kind === 'moodboard' ? 'moodboard' : 'Free Style design'}`)
    navigate(kind === 'moodboard' ? '/deco/moodboard' : '/deco/freestyle')
  }

  /* ---- step 1: choose the material ---- */
  if (!product) {
    return (
      <div className="iva">
        <ModuleHeader title="IVA" kicker="Decode Corner · visual assistant"
          onBack={() => navigate('/deco')} backLabel="Decode Corner" />
        <div className="iva__pick">
          <div className="iva__pickintro">
            <h2>Which material are we showing?</h2>
            <p>Pick one, then describe the room you want to see it in.</p>
          </div>
          <MaterialLibrary title="Choose a material" onPick={setProduct} />
        </div>
      </div>
    )
  }

  return (
    <div className="iva">
      <ModuleHeader
        title="IVA"
        kicker={`Visual assistant · ${product.name}`}
        onBack={() => (result ? setResult(null) : navigate('/deco'))}
        backLabel={result ? 'Describe again' : 'Decode Corner'}
      />

      <div className="iva__body">
        {/* the picture */}
        <div className="iva__stage">
          {result ? (
            <figure className="iva__figure">
              <div className="iva__image">
                <IvaScene product={product} spec={result.spec} className="iva__svg" />
              </div>
              <figcaption className="iva__caption">
                <strong>An impression, not a render.</strong>
                {' '}Scale, grout and lighting here are approximate — the real tile is {product.name},
                {' '}{product.size.replace('x', ' × ')} mm, {product.finish.toLowerCase()}.
                {result.source === 'composed-locally' && (
                  <span className="iva__source"> Composed on this iPad — no image model is connected to this build.</span>
                )}
              </figcaption>
            </figure>
          ) : (
            <div className="iva__blank">
              <div className="iva__blankart"><TileImage product={product} /></div>
              <h2>Describe the room</h2>
              <p>Say or type the space you want to see {product.name} in. IVA is for rooms that are not in TTMockup — a client's own kitchen, a particular kind of lobby.</p>
            </div>
          )}
        </div>

        {/* the controls */}
        {!presentMode && (
          <aside className="iva__side">
            <div className="iva__material">
              <span className="iva__matimg"><TileImage product={product} /></span>
              <span className="iva__matmeta">
                <strong>{product.name}</strong>
                <span>{product.code} · {product.size.replace('x', '×')}</span>
              </span>
              <button className="iva__matswap" onClick={() => { setProduct(null); setResult(null) }}>Change</button>
            </div>

            <label className="iva__field">
              <span className="caps">Describe the room</span>
              <textarea name="iva-description" autoComplete="off"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="a modern hotel lobby with warm lighting and a reception desk, this tile on the floor"
                rows={4}
              />
            </label>

            <div className="iva__inputrow">
              {speechSupported && (
                <button className={`iva__mic ${listening ? 'is-on' : ''}`} onClick={listen} disabled={listening}>
                  <MicIcon /> {listening ? 'Listening…' : 'Speak'}
                </button>
              )}
              <button className="btn btn--primary iva__go" onClick={run} disabled={!description.trim() || busy}>
                {busy ? 'Composing…' : result ? 'Regenerate' : 'Show me'}
              </button>
            </div>

            {!result && (
              <div className="iva__examples">
                <span className="caps">Try</span>
                {EXAMPLES.map((ex) => (
                  <button key={ex} className="iva__example" onClick={() => setDescription(ex)}>{ex}</button>
                ))}
              </div>
            )}

            {result && (
              <>
                <div className="iva__chips">
                  <span className="caps">What IVA understood</span>
                  <p className="iva__chiphint">Tap to correct — the picture updates.</p>

                  <ChipRow
                    label="Room"
                    value={ROOM_LABEL[result.spec.room]}
                    options={Object.entries(ROOM_LABEL)}
                    onPick={(v) => amend({ room: v as SceneSpec['room'] })}
                  />
                  <ChipRow
                    label="Light"
                    value={LIGHT_LABEL[result.spec.light]}
                    options={Object.entries(LIGHT_LABEL)}
                    onPick={(v) => amend({ light: v as SceneSpec['light'] })}
                  />
                  <ChipRow
                    label="Applied to"
                    value={result.spec.target === 'floor' ? 'Floor' : 'Wall'}
                    options={[['floor', 'Floor'], ['wall', 'Wall']]}
                    onPick={(v) => amend({ target: v as SceneSpec['target'] })}
                  />
                </div>

                <div className="iva__actions">
                  <button className="btn btn--tiny" onClick={() => saveInto('moodboard')}>Save to Moodboard</button>
                  <button className="btn btn--tiny" onClick={() => saveInto('freestyle')}>Save to Free Style</button>
                  <button className="btn btn--tiny" onClick={() => openProduct(product.id, 'iva')}>Product info</button>
                  <button
                    className="btn btn--tiny"
                    onClick={() => openShare({ kind: 'product', productId: product.id })}
                  >
                    Share / QR
                  </button>
                </div>
                <p className="iva__sharenote">
                  Sharing sends the product with full specifications. The impression above is not
                  included in the PDF — it is a conversation aid, not a document.
                </p>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

function ChipRow({ label, value, options, onPick }: {
  label: string
  value: string
  options: [string, string][]
  onPick: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="ivachip">
      <button className="ivachip__btn" onClick={() => setOpen(!open)}>
        <span className="ivachip__label">{label}</span>
        <span className="ivachip__value">{value}</span>
      </button>
      {open && (
        <div className="ivachip__menu">
          {options.map(([k, v]) => (
            <button key={k} onClick={() => { onPick(k); setOpen(false) }}>{v}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )
}

/* Minimal shapes for the Web Speech API, which TypeScript's DOM lib omits. */
interface SpeechEvent { results: ArrayLike<ArrayLike<{ transcript: string }>> }
interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: (e: SpeechEvent) => void
  onend: () => void
  onerror: () => void
  start: () => void
  stop: () => void
}
interface WindowWithSpeech extends Window {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}
