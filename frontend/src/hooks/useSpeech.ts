import { useCallback, useEffect, useRef, useState } from 'react'

/*
  SPEAK OR TYPE — the voice half of a description box.

  Listening (speech-to-text) uses the browser's own recogniser: Safari on the
  iPad and Chrome both have one, and nothing leaves the device beyond what the
  browser itself sends. Where there is none, `canListen` is false and the box
  is simply typed into.

  Reading aloud (text-to-speech) lets the owner hear back what was understood
  before it goes to the AI — the quickest way to catch "grey" heard as "great".
*/

interface SpeechEvent { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }
interface Recogniser {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: (e: SpeechEvent) => void
  onend: () => void
  onerror: () => void
  start: () => void
  stop: () => void
}
type WithSpeech = Window & {
  SpeechRecognition?: new () => Recogniser
  webkitSpeechRecognition?: new () => Recogniser
}

export function useSpeech() {
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const rec = useRef<Recogniser | null>(null)

  const Ctor = typeof window === 'undefined'
    ? undefined
    : (window as WithSpeech).SpeechRecognition ?? (window as WithSpeech).webkitSpeechRecognition
  const canListen = Boolean(Ctor)
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window

  useEffect(() => () => {
    rec.current?.stop()
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])

  /* `onText` receives the whole transcript so far; `base` is kept in front of it,
     so speaking adds to what was typed rather than replacing it. */
  const listen = useCallback((base: string, onText: (text: string) => void) => {
    if (!Ctor || listening) return
    const r = new Ctor()
    rec.current = r
    r.lang = navigator.language || 'en-IN'
    r.interimResults = true
    r.continuous = false
    const lead = base.trim() ? base.trim() + ' ' : ''
    r.onresult = (e) => onText(lead + Array.from(e.results).map((x) => x[0]?.transcript ?? '').join(''))
    r.onend = () => setListening(false)
    r.onerror = () => setListening(false)
    setListening(true)
    r.start()
  }, [Ctor, listening])

  const stopListening = useCallback(() => { rec.current?.stop(); setListening(false) }, [])

  const speak = useCallback((text: string) => {
    if (!canSpeak || !text.trim()) return
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.onend = () => setSpeaking(false)
    u.onerror = () => setSpeaking(false)
    setSpeaking(true)
    window.speechSynthesis.speak(u)
  }, [canSpeak])

  const stopSpeaking = useCallback(() => { window.speechSynthesis?.cancel(); setSpeaking(false) }, [])

  return { canListen, listening, listen, stopListening, canSpeak, speaking, speak, stopSpeaking }
}
