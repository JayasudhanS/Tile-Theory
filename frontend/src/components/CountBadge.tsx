import { useEffect, useRef, useState } from 'react'
import './CountBadge.css'

/*
  Global count component (spec §21, §13a).
  Rules implemented here:
   1. Filtered results show BOTH numbers — "48 of 312 products".
   2. The number counts rather than snaps: the client watches the catalogue narrow
      on a large screen, and that motion is part of the effect.
   3. Zero is a designed state — "0 of 312 — no matches" (the clear-filter action
      is rendered by the screen that owns the filters).
*/

function useCountUp(target: number, duration = 420) {
  const [value, setValue] = useState(target)
  const fromRef = useRef(target)
  const rafRef = useRef<number>()

  useEffect(() => {
    const from = fromRef.current
    if (from === target) return

    // The number is information first and an effect second. If frames are not
    // compositing (backgrounded tab, cast display asleep) or the owner prefers
    // reduced motion, land on the true value immediately rather than risk
    // showing a stale count in front of a client.
    const noAnimation =
      document.hidden ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (noAnimation) {
      fromRef.current = target
      setValue(target)
      return
    }

    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      const next = Math.round(from + (target - from) * eased)
      fromRef.current = next
      setValue(next)
      if (t < 1) rafRef.current = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    rafRef.current = requestAnimationFrame(tick)

    // Safety net: if the animation never advances, snap to the truth.
    const guard = window.setTimeout(() => {
      fromRef.current = target
      setValue(target)
    }, duration + 250)

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      clearTimeout(guard)
    }
  }, [target, duration])

  return value
}

export function CountBadge({ count, total, noun = 'products', suffix }: {
  count: number
  /** Provide only when a filter is active, so both numbers can be shown. */
  total?: number
  noun?: string
  suffix?: string
}) {
  const shown = useCountUp(count)
  const filtered = total !== undefined && total !== count
  const zero = count === 0

  return (
    <div className={`count ${zero ? 'count--zero' : ''}`}>
      <span className="count__num">{shown}</span>
      {filtered && <span className="count__of"> of {total}</span>}
      <span className="count__noun"> {noun}</span>
      {zero && <span className="count__zero"> — no matches</span>}
      {suffix && <span className="count__noun"> · {suffix}</span>}
    </div>
  )
}
