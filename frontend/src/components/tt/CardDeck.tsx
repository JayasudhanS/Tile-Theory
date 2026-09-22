import { useCallback, useEffect, useRef, useState } from 'react'
import './CardDeck.css'

/*
  A DECK OF CARDS, dealt in a row and fanned.

  The card in the middle sits on top; the ones beside it tuck in behind,
  turned and tilted, like paper cards held in a hand. Scrolling sideways —
  a swipe on the iPad, the wheel or the arrow keys elsewhere — slides the
  deck, and every card rotates, lifts and settles continuously with the
  scroll rather than jumping when it arrives. The picture inside each card
  drifts a little against the card (parallax), and the tinted sheet behind
  it shifts, so the whole deck reads as layered paper.

  HOW. Each card's distance from the centre, in card-steps, is written to
  --d (signed) and --a (absolute) on every scroll frame; the CSS turns those
  into the rotation, lift, scale and stacking. Native scroll + snap does the
  moving, so momentum and rubber-banding stay the iPad's own.

  A card that is not in the middle comes to the middle on the first tap;
  the middle card opens.
*/

export interface DeckCard {
  key: string
  title: string
  line: string
  action: string
  art: string
  logo?: string
  tone: 'sage' | 'walnut' | 'clay' | 'gold'
  highlight?: boolean
  onOpen: () => void
}

export function CardDeck({ cards, start = 0, label, goTo }: { cards: DeckCard[]; start?: number; label: string; goTo?: number }) {
  const track = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(start)
  const activeRef = useRef(start)

  /* Card i's centre, as a scroll position. */
  const centreOf = (el: HTMLElement, i: number) => {
    const slot = el.children[i] as HTMLElement | undefined
    return slot ? slot.offsetLeft + slot.offsetWidth / 2 - el.clientWidth / 2 : 0
  }

  const go = useCallback((i: number, smooth = true) => {
    const el = track.current
    if (!el) return
    const n = Math.max(0, Math.min(cards.length - 1, i))
    el.scrollTo({ left: centreOf(el, n), behavior: smooth ? 'smooth' : 'auto' })
  }, [cards.length])

  /* Every frame the deck moves: where each card is, relative to the middle. */
  useEffect(() => {
    const el = track.current
    if (!el) return
    let frame = 0
    const paint = () => {
      frame = 0
      const slots = [...el.children] as HTMLElement[]
      if (slots.length === 0) return
      const step = slots.length > 1 ? slots[1]!.offsetLeft - slots[0]!.offsetLeft : slots[0]!.offsetWidth
      const mid = el.scrollLeft + el.clientWidth / 2
      let nearest = 0
      let nearestD = Infinity
      slots.forEach((slot, i) => {
        const d = (slot.offsetLeft + slot.offsetWidth / 2 - mid) / (step || 1)
        const c = Math.max(-2.2, Math.min(2.2, d))
        slot.style.setProperty('--d', c.toFixed(3))
        slot.style.setProperty('--a', Math.abs(c).toFixed(3))
        slot.style.zIndex = String(100 - Math.round(Math.abs(d) * 10))
        if (Math.abs(d) < nearestD) { nearestD = Math.abs(d); nearest = i }
      })
      if (nearest !== activeRef.current) { activeRef.current = nearest; setActive(nearest) }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }

    /* Open on the starting card, without a slide. */
    el.scrollLeft = centreOf(el, start)
    paint()

    el.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)

    /*
      A mouse wheel scrolls down, not sideways. One notch — or one flick of a
      trackpad — moves exactly one card, so the deck never lands half-dealt.
    */
    let lastWheel = 0
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      e.preventDefault()
      const now = performance.now()
      if (now - lastWheel < 380) return
      lastWheel = now
      go(activeRef.current + (e.deltaY > 0 ? 1 : -1))
    }
    el.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      if (frame) cancelAnimationFrame(frame)
      el.removeEventListener('scroll', schedule)
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', schedule)
    }
  }, [start, go])

  useEffect(() => {
    if (goTo != null && goTo >= 0 && goTo < cards.length) go(goTo)
  }, [goTo, go, cards.length])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(activeRef.current + 1) }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(activeRef.current - 1) }
    if (e.key === 'Enter') { e.preventDefault(); cards[activeRef.current]?.onOpen() }
  }

  return (
    <div className="deck">
      <div
        className="deck__track"
        ref={track}
        tabIndex={0}
        onKeyDown={onKey}
        role="listbox"
        aria-label={label}
        aria-activedescendant={`deck-${cards[active]?.key}`}
      >
        {cards.map((c, i) => (
          <div
            key={c.key}
            id={`deck-${c.key}`}
            className={`deck__slot deck--${c.tone} ${i === active ? 'is-on' : ''} ${c.highlight ? 'is-match' : ''}`}
            style={{ ['--i' as string]: i }}
            role="option"
            aria-selected={i === active}
          >
            <span className="deck__sheet" aria-hidden />
            <button
              className="deck__card"
              onClick={() => (i === activeRef.current ? c.onOpen() : go(i))}
              aria-label={i === active ? `Open ${c.title}` : `Show ${c.title}`}
              tabIndex={-1}
            >
              <span className="deck__art">
                {c.logo && <img className="deck__logo" src={c.logo} alt="" draggable={false} />}
                {!c.logo && c.art && <img src={c.art} alt="" draggable={false} />}
              </span>
              <span className="deck__text">
                <strong>{c.title}</strong>
                <span className="deck__line">{c.line}</span>
                <span className="deck__foot">
                  <em className="deck__pill">{c.action}</em>
                  <span className="deck__go" aria-hidden>
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </span>
                </span>
              </span>
            </button>
          </div>
        ))}
      </div>

      <div className="deck__dots" role="tablist" aria-label="Cards">
        {cards.map((c, i) => (
          <button
            key={c.key}
            role="tab"
            aria-selected={i === active}
            aria-label={c.title}
            className={`deck__dot deck--${c.tone} ${i === active ? 'is-on' : ''}`}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </div>
  )
}
