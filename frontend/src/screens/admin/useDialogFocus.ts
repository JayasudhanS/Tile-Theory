import { useEffect, useRef, useState, type RefObject } from 'react'

/*
  WHAT MAKES A PANEL A DIALOG FOR A KEYBOARD OR A SCREEN READER.

  Focus moves into it when it opens, Tab and Shift+Tab stay inside it, Escape
  closes it, and focus goes back to whatever opened it. Without those, a dimmed
  page sits behind the panel and Tab wanders off into it.

  Used by the admin Dialog (Users, Collections, Brochures, Videos) and by the
  tile editor, so every admin panel behaves the same way.
*/

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'

export function useDialogFocus(card: RefObject<HTMLElement | null>, onEscape: () => void) {
  /* The latest handler, without re-running the effects below on every render. */
  const escape = useRef(onEscape)
  escape.current = onEscape

  /* Whatever had focus when this opened — read during the first render, before
     a field's own autofocus can take it — so closing can give it back. */
  const [opener] = useState(() => document.activeElement as HTMLElement | null)

  useEffect(() => {
    const el = card.current
    if (el && !el.contains(document.activeElement)) {
      /* The first field you can actually see and type in — not a hidden file
         picker — else the panel itself, so Tab starts from inside it. */
      const field = [...el.querySelectorAll<HTMLElement>('input:not([type=hidden]):not([type=file]), select, textarea')]
        .find((n) => !n.hasAttribute('disabled') && n.offsetParent !== null)
      ;(field ?? el).focus()
    }
    return () => { if (opener?.isConnected && opener !== document.body) opener.focus() }
  }, [card, opener])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { escape.current(); return }
      const el = card.current
      if (e.key !== 'Tab' || !el) return
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
        .filter((n) => !n.hasAttribute('disabled') && n.offsetParent !== null)
      if (items.length === 0) { e.preventDefault(); el.focus(); return }
      const first = items[0]!, last = items[items.length - 1]!
      const at = document.activeElement
      if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [card])
}
