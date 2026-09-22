import { useEffect, useMemo, useState, lazy, Suspense } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import type { Room } from '../data/types'
import { useUiStore } from '../store/useUiStore'
import { api } from '../data/apiClient'
import { ModuleHeader } from '../components/ModuleHeader'
import './Panorama.css'

/* Same reason as TTMockup: three.js is only needed once a real photograph is
   being walked through, so it arrives with the first stop rather than at boot. */
const PanoSphere = lazy(() =>
  import('../components/PanoSphere').then((m) => ({ default: m.PanoSphere })),
)

/*
  iMETA — walking the showroom (REFERENCE.md §7).

  The reference's immersive module is a 360° walkthrough: you stand somewhere,
  look around, and tap a marker on the floor to MOVE to the next position. That
  is the Street View idiom, and the only thing separating it from what HYBRID
  already had is movement — PanoSphere has done the looking-around since §33.

  WHAT THIS IS BUILT FROM, and why it needs no new data: a stop is any room that
  has a real panorama attached. Upload one, and it joins the walk. That is a
  deliberate choice over inventing a `tours` table today — the sequence a
  showroom wants is almost certainly "the rooms, in the order we shot them", and
  a table would have to be authored before the first walkthrough could exist at
  all.

  When a real photographed walkthrough arrives — several positions inside ONE
  space rather than one position in each of several — the stop list is the seam
  that changes, and nothing above it does.
*/

export function Panorama() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const version = getCatalogueVersion()

  /*
    A HOSTED TOUR TAKES PRECEDENCE.

    The reference's iMeta is not native at all — it is a web tour on a CDN
    opened in an in-app browser (the URL bar reads `360livedisplay.b-cdn.net`
    at 1:02). Plenty of showrooms already have one of these from a 360
    photography vendor, and re-shooting it would be absurd.

    So: if the operator has set META_TOUR_URL, show theirs. If not, walk the
    panoramas uploaded here — which needs no vendor, works offline, and is the
    better answer for anyone starting from nothing.
  */
  const [tourUrl, setTourUrl] = useState<string | null>(null)
  const [tourChecked, setTourChecked] = useState(false)

  useEffect(() => {
    let cancelled = false
    api<{ metaTourUrl: string | null }>('/api/config').then((res) => {
      if (cancelled) return
      if (res.ok) setTourUrl(res.data.metaTourUrl)
      setTourChecked(true)
    })
    return () => { cancelled = true }
  }, [])

  /* Only rooms with a real photograph. A generated room is a drawing of a
     space, and walking through drawings is not what this is for. */
  const stops = useMemo(
    () => repository.allRooms().filter((r) => r.panoKey),
    [version],
  )

  const [at, setAt] = useState(0)
  const room: Room | undefined = stops[at]

  /* Nothing is drawn until we know which iMeta this is — showing the native
     empty state and then swapping to a tour would be a visible lie. */
  if (!tourChecked) {
    return (
      <div className="pano360">
        <div className="pano360__loading">Opening the showroom…</div>
      </div>
    )
  }

  if (tourUrl) {
    return (
      <div className="pano360 meta--tour">
        {!presentMode && (
          <ModuleHeader
            title="Panoramas"
            kicker="360° photography · hosted tour"
            onBack={() => navigate('/')}
            backLabel="Home"
          />
        )}
        {/*
          sandbox without allow-same-origin: the tour is a third party and has
          no business reading anything of ours. allow-scripts is unavoidable —
          a 360 viewer is JavaScript — but the two together keep it in its own
          opaque origin.
        */}
        <iframe
          className="pano360__tour"
          src={tourUrl}
          title="Virtual showroom tour"
          sandbox="allow-scripts allow-pointer-lock allow-fullscreen"
          referrerPolicy="no-referrer"
          allow="fullscreen; xr-spatial-tracking; gyroscope; accelerometer"
        />
      </div>
    )
  }

  if (stops.length === 0) {
    return (
      <div className="pano360">
        <ModuleHeader
          title="Panoramas"
          kicker="360° room photography"
          onBack={() => navigate('/')}
          backLabel="Home"
        />
        {/*
          An honest empty state, not a spinner and not a fake room. It names the
          one thing standing between here and a working walkthrough.
        */}
        <div className="pano360__zero">
          <span className="pano360__zerokicker">Nothing to walk yet</span>
          <h2>No room has been photographed yet.</h2>
          <p>
            Every room with a 360° panorama attached becomes a stop on the walk.
            None have one yet, so there is nowhere to stand.
          </p>
          <p className="pano360__zerohow">
            This is an optional extra — TTMockup shows each mockup's normal picture,
            not a panorama. To add one, open <b>Admin → 360° panoramas</b>: equirectangular
            2:1, at least 4096×2048, tripod level.
          </p>
          <button onClick={() => navigate('/admin/panoramas')}>Open Admin · 360° panoramas</button>
        </div>
      </div>
    )
  }

  const go = (next: number) => setAt((next + stops.length) % stops.length)

  return (
    <div className="pano360">
      {!presentMode && (
        <ModuleHeader
          title="Panoramas"
          kicker={`360° photography · stop ${at + 1} of ${stops.length}`}
          onBack={() => navigate('/')}
          backLabel="Home"
        />
      )}

      <div className="pano360__stage">
        <Suspense fallback={<div className="pano360__loading">Opening the room…</div>}>
          {/* `key` forces a fresh sphere per stop rather than mutating one —
              a texture swap mid-walk shows the old room stretched over the new
              geometry for a frame, which reads as a glitch. */}
          <PanoSphere key={room!.id} room={room!} interactive />
        </Suspense>

        {/*
          The floor markers. Tapping one walks to that stop — the reference's
          own navigation. They sit low in the frame because that is where the
          floor is when you are standing up, and reaching down to a floor marker
          is the gesture that makes it read as walking rather than paging.
        */}
        <div className="pano360__floor">
          {stops.map((s, i) => (
            <button
              key={s.id}
              className={`meta__marker ${i === at ? 'is-here' : ''}`}
              onClick={() => go(i)}
              title={s.name}
              aria-current={i === at ? 'true' : undefined}
            >
              <span className="pano360__ring" aria-hidden />
              <span className="pano360__label">{s.name}</span>
            </button>
          ))}
        </div>

        {!presentMode && (
          <>
            <button className="pano360__step meta__step--prev" onClick={() => go(at - 1)} aria-label="Previous position">‹</button>
            <button className="pano360__step meta__step--next" onClick={() => go(at + 1)} aria-label="Next position">›</button>

            <div className="pano360__where">
              <strong>{room!.name}</strong>
              <em>{room!.category}</em>
            </div>

            <p className="pano360__hint">Drag to look around · tap a marker to walk there</p>
          </>
        )}
      </div>
    </div>
  )
}
