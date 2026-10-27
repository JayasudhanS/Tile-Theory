import { useEffect, useRef, useState } from 'react'
import { interpretSearch, facetLabel, type Interpretation } from '../data/aiSearch'
import { repository } from '../data/repository'
import { useFilterStore } from '../store/useFilterStore'
import './AiSearch.css'

/*
  AI SEARCH panel (spec §8).

  The owner types or speaks what the client just said. Tile Theory shows what it
  understood as chips, and how many real products that lands on, BEFORE applying
  anything — so the owner never turns to the cast screen and finds an empty wall.

  Chips are removable here for the same reason they are removable on the wall: if
  the app got it slightly wrong, the owner corrects a chip instead of retyping
  the sentence in front of a client.
*/

const EXAMPLES = [
  'dark grey stone tiles 600x1200',
  'something beige and matt for a floor',
  'large format polished marble',
  'green tiles for a feature wall',
]

export function AiSearch({ onClose }: { onClose: () => void }) {
  const [sentence, setSentence] = useState('')
  const [reading, setReading] = useState<Interpretation | null>(null)
  const [listening, setListening] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)

  const { setFilters, setQuery } = useFilterStore()

  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => () => recognitionRef.current?.stop(), [])

  // Interpret as the owner types — the chips are the feedback loop.
  useEffect(() => {
    if (!sentence.trim()) { setReading(null); return }
    setReading(interpretSearch(sentence))
  }, [sentence])

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean((window as WindowWithSpeech).SpeechRecognition || (window as WindowWithSpeech).webkitSpeechRecognition)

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
      setSentence(Array.from(e.results).map((r) => r[0].transcript).join(''))
    }
    rec.onend = () => setListening(false)
    rec.onerror = () => setListening(false)
    setListening(true)
    rec.start()
  }

  const matches = reading ? repository.filter(reading.filters, '').length : repository.totalCount()
  const total = repository.totalCount()

  const apply = () => {
    if (!reading) return
    setFilters(reading.filters)
    setQuery('')
    onClose()
  }

  return (
    <>
      <div className="ais__scrim" onClick={onClose} />
      <div className="ais" role="dialog" aria-label="AI Search">
        <div className="ais__head">
          <div>
            <span className="caps">AI Search</span>
            <h2>Describe what the client is asking for</h2>
          </div>
          <button className="ais__close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="ais__inputwrap">
          <textarea name="ai-search" autoComplete="off"
            ref={inputRef}
            className="ais__input"
            rows={2}
            value={sentence}
            onChange={(e) => setSentence(e.target.value)}
            placeholder="dark grey stone tiles 600×1200"
            spellCheck={false}
          />
          {speechSupported && (
            <button className={`ais__mic ${listening ? 'is-on' : ''}`} onClick={listen} disabled={listening}>
              <MicIcon />
              {listening ? 'Listening…' : 'Speak'}
            </button>
          )}
        </div>

        {!sentence.trim() && (
          <div className="ais__examples">
            {EXAMPLES.map((ex) => (
              <button key={ex} onClick={() => setSentence(ex)}>{ex}</button>
            ))}
          </div>
        )}

        {reading && (
          <div className="ais__reading">
            <span className="caps">What Tile Theory understood</span>

            {reading.filters.length > 0 ? (
              <div className="ais__chips">
                {reading.filters.map((f) => (
                  <button
                    key={`${f.facet}-${f.value}`}
                    className="ais__chip"
                    onClick={() => setReading({
                      ...reading,
                      filters: reading.filters.filter((x) => !(x.facet === f.facet && x.value === f.value)),
                    })}
                  >
                    <span>{facetLabel[f.facet]}</span>
                    <strong>{f.facet === 'size' ? f.value.replace('x', ' × ') : f.value}</strong>
                    <em>✕</em>
                  </button>
                ))}
              </div>
            ) : (
              <p className="ais__none">
                Nothing in that sentence matches the catalogue yet. Try a colour, a
                material, a surface or a size.
              </p>
            )}

            {reading.leftover && (
              <p className="ais__leftover">
                Ignored: <span>{reading.leftover}</span> — Tile Theory only searches real catalogue attributes.
              </p>
            )}

            <div className="ais__result">
              <div className={`ais__count ${matches === 0 ? 'is-zero' : ''}`}>
                <strong>{matches}</strong> of {total} products
                {matches === 0 && <em> — nothing matches this combination</em>}
              </div>
              <button
                className="btn btn--primary"
                onClick={apply}
                disabled={reading.filters.length === 0}
              >
                Show {matches} on the wall
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )
}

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
