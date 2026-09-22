import { lazy, Suspense, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUiStore } from '../store/useUiStore'
import { useToastStore } from '../store/useToastStore'
import { ModuleHeader } from '../components/ModuleHeader'
import type { StudioModule } from '../data/modules'
import './IMeta.css'

/*
  iMETA — the virtual showroom.

  A hall you walk through, with every module of HYBRID hanging on its walls as a
  sample board. Choose the iPanel board and iPanel opens. It is the app's own
  contents page, standing up in a room — which is what a showroom IS, and the
  reason a client understands it without being told.

  ── THIS IS NOT THE PANORAMA VIEWER ────────────────────────────────────────

  It used to be, and conflating them was the mistake. A panorama is a
  PHOTOGRAPH of a real room: the standalone viewer at /panorama shows it, and
  so does TTMockup's 360° switch. This is a BUILT space —
  geometry and light, no shoot required — so it works on the day it ships, on
  an iPad with no connection, and cannot be empty because nobody has uploaded
  anything.

  three.js loads only when somebody walks in. It is ~150KB gzipped and every
  other screen in HYBRID manages without it.
*/

const ShowroomScene = lazy(() =>
  import('../components/ShowroomScene').then((m) => ({ default: m.ShowroomScene })),
)

export function IMeta() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const push = useToastStore((s) => s.push)
  const [hint, setHint] = useState(true)

  /*
    Walking to a board is a decision, so it is honoured immediately for a module
    that exists — and refused out loud for one that does not, rather than
    dropping the visitor on an empty screen at the end of a walk.
  */
  const enter = (m: StudioModule) => {
    if (m.available) { navigate(m.route); return }
    push(`${m.name} is not built yet — ${m.pending ?? 'nothing behind it so far.'}`)
  }

  return (
    <div className="meta">
      {!presentMode && (
        <ModuleHeader
          title="TT Virtual Showroom"
          kicker="Virtual showroom · walk in and choose a board"
          onBack={() => navigate('/')}
          backLabel="Home"
          actions={
            <button className="pillbtn" onClick={() => navigate('/panorama')}>
              360° rooms
            </button>
          }
        />
      )}

      <div className="meta__stage">
        <Suspense fallback={<div className="meta__loading">Building the showroom…</div>}>
          <ShowroomScene onOpen={enter} />
        </Suspense>

        {/*
          The one instruction anybody needs, dismissible because a salesperson
          who has walked this once does not need telling again.
        */}
        {hint && !presentMode && (
          <button className="meta__hint" onClick={() => setHint(false)}>
            <span><b>Drag</b> to look around</span>
            <span><b>Tap the floor</b> to walk there</span>
            <span><b>Tap a board</b> to open it</span>
            <em>Got it</em>
          </button>
        )}
      </div>
    </div>
  )
}
