import { useRef, useState, useEffect, useCallback, type ReactNode } from 'react'
import './Rail.css'

/*
  A horizontal row of cards.

  This is the app's primary way of presenting a set, in place of a page that
  scrolls down. It suits the hardware and the conversation: the owner is holding
  an iPad in landscape and sweeping sideways with a thumb, and the client is
  watching a cast screen where a row that moves reads as browsing a shelf, while
  a page scrolling upward reads as a document.

  It also keeps the header, the counts and the section titles fixed on screen —
  the owner never loses their place mid-sentence because content scrolled away.

  Arrows appear only when there is somewhere to go, and are large enough to hit
  without looking. Native scrolling and momentum are preserved, so a flick still
  works; the arrows are for precision and for the cast display.
*/

export function Rail({ title, count, aside, children, size = 'md', peek = true }: {
  title?: ReactNode
  /** Small muted number beside the title — "7 Catalogues". */
  count?: ReactNode
  /** Controls on the right of the title row: sort, view toggle, "View all". */
  aside?: ReactNode
  children: ReactNode
  size?: 'sm' | 'md' | 'lg'
  /** Lets the next card bleed past the edge, so it reads as continuing. */
  peek?: boolean
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(true)

  const measure = useCallback(() => {
    const el = trackRef.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    setAtStart(el.scrollLeft <= 2)
    /* A 2px tolerance: sub-pixel layout means scrollLeft rarely lands exactly
       on the maximum, which would otherwise leave the arrow showing forever. */
    setAtEnd(el.scrollLeft >= max - 2)
  }, [])

  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    measure()
    el.addEventListener('scroll', measure, { passive: true })

    /* Cards arrive asynchronously (images, data), and the window resizes when
       the iPad rotates — both change whether there is anything to scroll to. */
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)

    return () => {
      el.removeEventListener('scroll', measure)
      ro.disconnect()
    }
  }, [measure, children])

  const nudge = (direction: -1 | 1) => {
    const el = trackRef.current
    if (!el) return
    /* Move by most of a viewport rather than a fixed pixel count, so the step
       stays right whatever the card size and however wide the iPad is. */
    el.scrollBy({ left: direction * el.clientWidth * 0.82, behavior: 'smooth' })
  }

  const scrollable = !(atStart && atEnd)

  return (
    <section className={`hrail hrail--${size}`}>
      {(title || aside) && (
        <header className="hrail__head">
          <div className="hrail__titles">
            {title && <h2 className="hrail__title">{title}</h2>}
            {count !== undefined && <span className="hrail__count">{count}</span>}
          </div>
          {aside && <div className="hrail__aside">{aside}</div>}
        </header>
      )}

      <div className="hrail__frame">
        <div
          ref={trackRef}
          className={`hrail__track ${peek ? 'hrail__track--peek' : ''}`}
          /* Announced as a scrollable region and reachable by keyboard, since
             the arrows are pointer affordances only. */
          tabIndex={0}
          role="group"
          aria-label={typeof title === 'string' ? title : 'Scrollable row'}
        >
          {children}
        </div>

        {scrollable && !atStart && (
          <button className="hrail__arrow hrail__arrow--prev" onClick={() => nudge(-1)} aria-label="Scroll left">
            <Chevron dir="left" />
          </button>
        )}
        {scrollable && !atEnd && (
          <button className="hrail__arrow hrail__arrow--next" onClick={() => nudge(1)} aria-label="Scroll right">
            <Chevron dir="right" />
          </button>
        )}

        {/* Fades hint at content continuing past the edge without adding chrome. */}
        {scrollable && !atStart && <span className="hrail__fade hrail__fade--start" aria-hidden />}
        {scrollable && !atEnd && <span className="hrail__fade hrail__fade--end" aria-hidden />}
      </div>
    </section>
  )
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      style={dir === 'left' ? { transform: 'rotate(180deg)' } : undefined}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}
