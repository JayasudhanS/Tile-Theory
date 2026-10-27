import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import { boardPath, listRendered } from '../data/ttMoodboards'
import { useUiStore } from '../store/useUiStore'
import { useAuthStore } from '../store/useAuthStore'
import { useToastStore } from '../store/useToastStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { TileImage } from '../components/TileImage'
import type { Exhibit, ShowroomApi, ShowroomFailure, Stop } from '../components/ShowroomScene'
import type { Product, Render } from '../data/types'
import './IMeta.css'

/*
  TT VIRTUAL SHOWROOM — the mockups, standing up in a building.

  Every mockup in TTMockup is a room off a central atrium, and every mockup
  the AI made in Free Style hangs in a gallery wing off the same atrium. You
  arrive in the middle, turn to see every doorway, follow the arrows on the
  floor into one, and step up to the picture. The building is generated from
  the mockups themselves (see ShowroomScene), so making a mockup opens a room
  — or hangs a picture — here the same day.

  ── WHY YOU NEVER LEAVE ────────────────────────────────────────────────────

  Stepping up to a mockup does NOT open TTMockup. The picture fills the view
  where it hangs and its tiles appear beside it, because the moment the
  salesperson leaves the building they have to find their way back into it —
  and the walk is the part the client is enjoying. "Open full screen" is here
  for when the picture itself is the subject, and it is the secondary action.

  ── COMING IN FROM ANOTHER SCREEN ──────────────────────────────────────────

  `?m=<mockupId>` or `?r=<renderId>` walks straight to that picture after the
  arrival, by the building's own corridors — "View in the Showroom" in
  TTMockup and Rendered Mockups is how a client sees a design where it hangs.

  three.js loads only when somebody walks in. It is ~150KB gzipped and every
  other screen in Tile Theory manages without it.
*/

const ShowroomScene = lazy(() =>
  import('../components/ShowroomScene').then((m) => ({ default: m.ShowroomScene })),
)

/* Placed in the AI's own words: which surface each tile was asked for. */
const SOURCE: Record<Render['source'], string> = {
  freestyle: 'Free Style', iva: 'Free Style · their own room', moodboard: 'Moodboard',
}

export function IMeta() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const authStatus = useAuthStore((s) => s.status)
  const push = useToastStore((s) => s.push)
  const version = getCatalogueVersion()

  const [focused, setFocused] = useState<Exhibit | null>(null)
  const [empty, setEmpty] = useState(false)
  const [hint, setHint] = useState(true)
  const [stops, setStops] = useState<Stop[]>([])
  const [here, setHere] = useState<number | null>(null)
  const [canBack, setCanBack] = useState(false)
  const [loading, setLoading] = useState<{ loaded: number; total: number } | null>(null)
  const [failure, setFailure] = useState<ShowroomFailure | null>(null)
  /* Bumped to rebuild the building from nothing after the GPU lets go of it. */
  const [build, setBuild] = useState(0)
  const api = useRef<ShowroomApi | null>(null)
  const heading = useRef<SVGGElement | null>(null)

  /*
    THE AI MOCKUPS, before the building goes up — they are part of its plan,
    and building it twice (once without the wing) would be a visible lurch.
    Rendered Mockups belong to signed-in people; a guest gets the rooms alone.
  */
  const [renders, setRenders] = useState<Render[] | null>(null)
  useEffect(() => {
    if (authStatus === 'unknown') return
    if (authStatus === 'guest') { setRenders([]); return }
    let live = true
    void listRendered().then((r) => { if (live) setRenders(r.ok ? r.data : []) })
    return () => { live = false }
  }, [authStatus])

  const mockups = useMemo(() => repository.allMockups(), [version])
  const count = mockups.length + (renders?.length ?? 0)

  /*
    WHERE TO WALK TO ON ARRIVAL, checked against what is actually hung — a
    link to a mockup that has since been deleted lands in the middle of the
    building with a word about it, not on a walk to nowhere.
  */
  const start = useMemo(() => {
    if (!renders) return null
    const m = params.get('m')
    const r = params.get('r')
    if (m) return mockups.some((x) => x.id === m) ? `m:${m}` : 'missing'
    /* 24 is ShowroomScene's WING_MAX — written out rather than imported, since
       importing anything from it would pull three.js into the first load. */
    if (r) return renders.slice(0, 24).some((x) => x.id === r) ? `r:${r}` : 'missing'
    return null
  }, [renders, mockups])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (start === 'missing') push('That mockup is not in the showroom any more — here is everything that is.')
  }, [start, push])

  const tiles = useMemo(
    () => (focused?.productIds ?? [])
      .map((id) => repository.getProduct(id))
      .filter((p): p is Product => Boolean(p)),
    [focused, version],
  )

  const where = here !== null ? stops[here] : undefined

  return (
    <div className={`meta ${focused ? 'is-focused' : ''}`}>
      {!presentMode && (
        <ModuleHeader
          title="Mockup Hall"
          kicker={count === 0 ? 'Every mockup, as a room' : `${count} mockup${count === 1 ? '' : 's'} · walk in and look around`}
          onBack={() => navigate('/')}
          backLabel="Home"
          actions={
            <button className="pillbtn" onClick={() => navigate('/mockup')}>
              All mockups
            </button>
          }
        />
      )}

      <div className="meta__stage">
        {renders === null ? (
          <div className="meta__loading">Opening the showroom…</div>
        ) : (
          <Suspense fallback={<div className="meta__loading">Building the showroom…</div>}>
            <ShowroomScene
              key={build}
              renders={renders}
              start={start === 'missing' ? null : start}
              onFocus={setFocused}
              onEmpty={setEmpty}
              onReady={(a) => { api.current = a; setStops(a.stops()) }}
              onArrive={(stop, back) => { setHere(stop); setCanBack(back) }}
              onHeading={(yaw) => {
                /* Straight onto the plan's arrow: React does not need to hear
                   about every frame of somebody turning round. */
                heading.current?.setAttribute('transform', `rotate(${(-yaw * 180) / Math.PI})`)
              }}
              onLoading={(loaded, total) => setLoading(loaded >= total ? null : { loaded, total })}
              onFailure={setFailure}
            />
          </Suspense>
        )}

        {/*
          NOTHING TO WALK THROUGH YET. The building is made of mockups, so
          with none there is no showroom — and saying which door to go and
          make one behind is more use than an empty room.
        */}
        {empty && (
          <div className="meta__zero">
            <strong>The showroom is empty</strong>
            <p>
              Every mockup with a picture becomes a room in here. Add one in TTMockup — or
              make one with the AI in Free Style — and its room opens by itself.
            </p>
            <div className="meta__zeroacts">
              <button className="pillbtn pillbtn--solid" onClick={() => navigate('/mockup')}>Open TTMockup</button>
              <button className="pillbtn" onClick={() => navigate('/deco/freestyle')}>Free Style</button>
            </div>
          </div>
        )}

        {/*
          THE BUILDING CANNOT BE DRAWN. Either the device never could, or the
          GPU took its memory back mid-walk. The mockups are still the
          mockups: the galleries show every one of them without 3D.
        */}
        {failure && (
          <div className="meta__zero">
            <strong>{failure === 'lost' ? 'The showroom paused' : 'This device cannot show the 3D showroom'}</strong>
            <p>
              {failure === 'lost'
                ? 'The iPad needed its graphics memory back for a moment. Rebuild the showroom to carry on walking.'
                : 'Its browser could not start 3D graphics. Every mockup is still in the galleries.'}
            </p>
            <div className="meta__zeroacts">
              {failure === 'lost' && (
                <button className="pillbtn pillbtn--solid" onClick={() => { setFailure(null); setFocused(null); setBuild((n) => n + 1) }}>
                  Rebuild the showroom
                </button>
              )}
              <button className="pillbtn" onClick={() => navigate('/mockup')}>TTMockup</button>
              <button className="pillbtn" onClick={() => navigate('/deco/rendered')}>Rendered Mockups</button>
            </div>
          </div>
        )}

        {/* WHERE YOU ARE, and the way back to where you were. */}
        {!empty && !failure && where && !focused && (
          <div className="meta__where" aria-live="polite">
            {canBack && (
              <button className="meta__back" onClick={() => api.current?.back()} aria-label="Back to where you were">
                <BackGlyph />
              </button>
            )}
            <span className="meta__whereText">
              <em>{where.area === 'hub' ? 'You are in' : where.area === 'wing' ? 'AI gallery' : 'Room'}</em>
              <strong>{where.area === 'hub' ? 'The centre' : where.label}</strong>
            </span>
          </div>
        )}

        {loading && !failure && (
          <div className="meta__fetch" role="status">
            <span className="meta__spin" aria-hidden />
            Hanging the mockups · {loading.loaded} / {loading.total}
          </div>
        )}

        {/* The one instruction anybody needs, dismissible because a
            salesperson who has walked this once does not need telling. */}
        {hint && !presentMode && !empty && !failure && !focused && (
          <button className="meta__hint" onClick={() => setHint(false)}>
            <span><b>Drag</b> to look around</span>
            <span><b>Tap an arrow</b> on the floor to walk that way</span>
            <span><b>Tap a picture</b> to step up to it</span>
            {authStatus === 'guest' && <span><b>Sign in</b> to see the AI mockups gallery</span>}
            <em>Got it</em>
          </button>
        )}

        {/* THE PLAN — every place to stand, how they connect, and you. */}
        {!empty && !failure && !focused && stops.length > 1 && (
          <FloorPlan stops={stops} here={here} heading={heading}
            onGo={(i) => api.current?.travelTo(i)} />
        )}

        {/*
          STEPPED UP TO A MOCKUP. The picture is the 3D panel filling the view
          behind this; what belongs in the DOM is the reading matter — the
          name, what is in it, and the way back.
        */}
        {focused && (
          <aside className="metacard" aria-label={focused.name}>
            <header className="metacard__head">
              <div>
                <span className="metacard__cat">
                  {focused.kind === 'ai' && focused.render ? `AI mockup · ${SOURCE[focused.render.source]}` : focused.category}
                </span>
                <h2>{focused.name}</h2>
              </div>
              <button className="metacard__close" onClick={() => api.current?.exitFocus()}
                aria-label="Step back into the room">×</button>
            </header>

            {/*
              SAID PLAINLY, because a client will quote from this picture: the
              tiles are real products, the room around them is the AI's.
            */}
            {focused.kind === 'ai' && (
              <p className="metacard__ai">
                <b>Design impression.</b> The tiles are real catalogue products; the room, the light and the
                scale are generated by AI and are not a measured simulation.
              </p>
            )}

            {focused.description && <p className="metacard__text">{focused.description}</p>}

            {focused.render && focused.render.placements.length > 0 && (
              <div className="metacard__tiles">
                <h3>Which tile went where</h3>
                <ul className="metacard__placed">
                  {focused.render.placements.map((pl) => (
                    <li key={`${pl.surface}-${pl.productId}`}>
                      <span>{pl.surface}</span>
                      <b>{repository.getProduct(pl.productId)?.name ?? 'No longer in the catalogue'}</b>
                      {pl.size && <em>{pl.size}</em>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tiles.length > 0 ? (
              <div className="metacard__tiles">
                <h3>Tiles in this {focused.kind === 'ai' ? 'mockup' : 'room'} <em>{tiles.length}</em></h3>
                <div className="metacard__faces">
                  {tiles.map((p) => (
                    <button key={p.id} className="metacard__tile" onClick={() => openProduct(p.id, 'imeta')}
                      aria-label={`${p.name} — open its details`}>
                      <span className="metacard__face"><TileImage product={p} /></span>
                      <span className="metacard__name">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="metacard__text is-empty">
                {focused.kind === 'ai'
                  ? 'The tiles this mockup was made from are no longer in the catalogue.'
                  : 'No tiles have been listed against this mockup yet — an admin can add them in TTMockup.'}
              </p>
            )}

            <div className="metacard__acts">
              <button className="pillbtn" onClick={() => api.current?.exitFocus()}>Back to the room</button>
              {focused.kind === 'ai' && focused.render?.boardId && (
                <button className="pillbtn" onClick={() => navigate(boardPath({ id: focused.render!.boardId!, kind: focused.render!.source }))}>
                  Edit the board
                </button>
              )}
              <button className="pillbtn pillbtn--solid" onClick={() => navigate(focused.kind === 'ai'
                ? `/deco/rendered?m=${focused.id}`
                : `/mockup?m=${focused.id}`)}>
                {focused.kind === 'ai' ? 'Open in Rendered Mockups' : 'Open full screen'}
              </button>
            </div>
          </aside>
        )}

        {/* Always a way back to the middle, from anywhere in the building. */}
        {!empty && !failure && !presentMode && (
          <button className="meta__centre" onClick={() => api.current?.goCentre()}>
            <CentreGlyph /> Centre
          </button>
        )}
      </div>
    </div>
  )
}

/*
  THE PLAN, seen from above: the hub, every place to stand as a dot, every
  connection as a line, and you as the arrow. Tapping a dot walks there by
  the corridors — it never teleports — so the plan and the floor agree.
*/
function FloorPlan({ stops, here, heading, onGo }: {
  stops: Stop[]
  here: number | null
  heading: React.MutableRefObject<SVGGElement | null>
  onGo: (stop: number) => void
}) {
  const S = 132
  const pad = 12
  const extent = Math.max(1, ...stops.map((s) => Math.max(Math.abs(s.x), Math.abs(s.z))))
  const k = (S / 2 - pad) / extent
  /* World +Z is "down" the screen, as it is seen from above facing -Z. */
  const px = (s: Stop) => S / 2 + s.x * k
  const pz = (s: Stop) => S / 2 + s.z * k
  const me = here !== null ? stops[here] : undefined

  return (
    <nav className="meta__plan" aria-label="Showroom plan">
      <svg viewBox={`0 0 ${S} ${S}`} width={S} height={S}>
        {stops.map((a, i) => a.links.filter((j) => j > i).map((j) => (
          <line key={`${i}-${j}`} x1={px(a)} y1={pz(a)} x2={px(stops[j]!)} y2={pz(stops[j]!)} className="meta__planlink" />
        )))}
        {/* A 5px dot is a mark, not a target: each sits in a ring a fingertip
            can find, which is what is actually tapped. */}
        {stops.map((s, i) => (
          <g key={i} className={`meta__plandot is-${s.area} ${i === here ? 'is-here' : ''}`}
            onClick={() => onGo(i)} role="button" aria-label={`Walk to ${s.area === 'hub' ? 'the centre' : s.label}`}>
            <title>{s.area === 'hub' ? 'The centre' : s.label}</title>
            <circle cx={px(s)} cy={pz(s)} r={12} className="meta__planhit" />
            <circle cx={px(s)} cy={pz(s)} r={5.2} className="meta__plandotmark" />
          </g>
        ))}
        {me && (
          <g transform={`translate(${px(me)} ${pz(me)})`} pointerEvents="none">
            <g ref={heading}>
              <path d="M0 -11 L6.5 5 L0 1.5 L-6.5 5 Z" className="meta__planme" />
            </g>
          </g>
        )}
      </svg>
      <span className="meta__plankey"><i className="is-room" /> Rooms <i className="is-wing" /> AI gallery</span>
    </nav>
  )
}

function BackGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}

function CentreGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21" />
    </svg>
  )
}
