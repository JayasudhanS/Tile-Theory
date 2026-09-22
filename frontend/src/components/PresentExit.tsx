import { useEffect } from 'react'
import { useUiStore } from '../store/useUiStore'
import './PresentExit.css'

/*
  The way out of Present Mode.

  This lives at APP level, mounted once in the shell, and that placement is the
  whole point. The exit used to be rendered by ModuleHeader — but Home does not
  use ModuleHeader, so entering Present Mode from the Home dashboard removed the
  sidebar, removed the header, and left NO exit anywhere on screen. The owner
  was trapped mid-presentation with a client watching, and the only escape was
  reloading the page.

  Present Mode is app-level state, so its exit belongs at app level rather than
  inside a component some screens happen not to render.

  Three ways out, because this is the one control that must never be missed:
  the button, the Escape key, and — for an iPad with no keyboard and a client
  watching — a large invisible target in the top-right corner.
*/

export function PresentExit() {
  const presentMode = useUiStore((s) => s.presentMode)
  const togglePresentMode = useUiStore((s) => s.togglePresentMode)

  useEffect(() => {
    if (!presentMode) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') togglePresentMode() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [presentMode, togglePresentMode])

  if (!presentMode) return null

  return (
    <>
      {/*
        A generous corner target. On a cast screen the visible pill is
        deliberately quiet, so this guarantees the gesture works even if the
        owner taps slightly wide of it.
      */}
      <button
        className="pexit__corner"
        onClick={togglePresentMode}
        aria-label="Exit Present Mode"
        tabIndex={-1}
      />

      <button className="pexit" onClick={togglePresentMode} aria-label="Exit Present Mode">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9 4.5H4.5V9M15 4.5h4.5V9M9 19.5H4.5V15M15 19.5h4.5V15" />
        </svg>
        <span>Exit present mode</span>
      </button>
    </>
  )
}
