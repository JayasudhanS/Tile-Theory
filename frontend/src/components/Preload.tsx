import { useEffect, useState } from 'react'
import './Preload.css'

/*
  THE NAMED PRELOAD SCREEN.

  The reference app opens on its wordmark over a progress bar reading
  "Preparing decodecorner moodboard…" — it NAMES what it is fetching rather
  than spinning a generic wheel (REFERENCE.md §9). That is the good half of the
  idea, and it is the half worth copying: a person waiting is calmer when the
  wait is accounted for.

  ── WHY THIS WAS DECLINED TWICE, AND WHAT CHANGED ──────────────────────────

  Tile Theory boots from a catalogue snapshot bundled into the app, so the showroom
  is on screen in milliseconds whether or not a server exists. Putting a loading
  screen in front of that would be theatre: a delay invented so the app could
  look busy, on the one device where the owner is standing in front of a client
  waiting for it. That is why it stayed unbuilt.

  What makes it honest is the threshold. There IS real work at boot — validating
  a saved session and pulling any catalogue changes from the server — and on a
  showroom's own wifi that is occasionally slow. So:

  · Nothing is shown for the first {DELAY}ms. A boot that finishes inside that
    window never flashes anything, which is the common case and the fast one.
  · If it takes longer, the screen appears and NAMES the step actually running.
  · It leaves the instant the work is done. There is no minimum display time,
    because a minimum is exactly the invented delay this was avoiding.

  So on a good day nobody ever sees it, and on a bad one it explains itself.
*/

const DELAY = 240

export function Preload({ step }: { step: string | null }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (step === null) { setVisible(false); return }
    /* Only if the wait outlives the threshold. */
    const t = setTimeout(() => setVisible(true), DELAY)
    return () => clearTimeout(t)
  }, [step])

  if (step === null || !visible) return null

  return (
    <div className="pre" role="status" aria-live="polite">
      <div className="pre__mark" aria-label="Tile Theory">
        <span>T</span><span>i</span><span>l</span><span>e</span>
        <span className="pre__space" />
        <span>T</span><span>h</span><span>e</span><span>o</span><span>r</span><span>y</span>
      </div>
      <div className="pre__bar"><i /></div>
      <p className="pre__step">{step}</p>
    </div>
  )
}
