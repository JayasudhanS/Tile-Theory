import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import { MODULES, type StudioModule } from '../data/modules'
import { useUiStore } from '../store/useUiStore'
import { useAuthStore } from '../store/useAuthStore'
import { SceneArt, type SceneKind } from '../components/SceneArt'
import { assetUrl } from '../components/TileImage'
import { APP_VERSION } from '../version'
import './Home.css'

/*
  HOME.

  Two things had to be true at once here, and the first draft only managed one.

  · It has to say SHOWROOM. The reference app does that with wooden plinths, and
    the plinth row was a faithful copy of them.
  · It has to be BETTER than the reference, which is the actual brief. The
    reference's home is a row of names and nothing else — no hero, no sense of
    depth behind any module, no way to tell where you are without reading.

  So the furniture stayed in the modules that are ABOUT furniture — boards in
  iPanel, shelves in iShelf, a wall in Decode Corner — and the home screen
  became a proper front door: a hero that says what this is, and a row of cards
  that each carry their studio's own colour, a real scene, a sentence and their
  depth. A salesperson opening this in front of a customer is showing them
  something, not reading them a menu.

  THE ONE RULE THIS SCREEN OBEYS: colour belongs to the modules, never to the
  materials. Everywhere else in HYBRID the interface is deliberately quiet so
  the tile is the only coloured thing on screen. Here there are no tiles, so
  this is the one place the app is allowed to be vivid.
*/

const SCENE: Record<string, SceneKind> = {
  ipanel: 'slabs',
  icollection: 'collection',
  imockup: 'interior',
  ishelf: 'library',
  decode: 'boards',
  imeta: 'interior',
}

/* The hero cycles through the studios that have something behind them, so the
   picture on the front door is never of an empty room. */
const HERO_MS = 7000

export function Home() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const authUser = useAuthStore((s) => s.user)

  const [index, setIndex] = useState(false)
  const [pending, setPending] = useState<StudioModule | null>(null)
  const [hero, setHero] = useState(0)
  const rail = useRef<HTMLDivElement>(null)

  const boardCount = repository.seededMoodboards().length
  /* Moodboards are made by admins; anyone else starts in Free Style. */
  const isAdmin = authUser?.role === 'admin'
  const products = repository.allProducts()

  /* A client never sees a module we have not finished. */
  const shown = presentMode ? MODULES.filter((m) => m.available) : MODULES
  const heroSet = MODULES.filter((m) => m.available)

  useEffect(() => {
    if (heroSet.length < 2) return
    const t = setInterval(() => setHero((h) => (h + 1) % heroSet.length), HERO_MS)
    return () => clearInterval(t)
  }, [heroSet.length])

  const open = (m: StudioModule) => {
    if (m.available) navigate(m.route)
    else setPending(m)
  }

  const featured = heroSet[hero % Math.max(1, heroSet.length)]

  /* The widest real image the catalogue holds. The "preview" variant rather
     than "full": this is a decorative plate, not something anyone zooms into. */
  const heroPhoto = useMemo(() => {
    const shot = repository.allRooms().find((r) => r.panoKey)
    return shot?.panoKey ? assetUrl(shot.panoKey, 'preview') : null
  }, [products.length])

  return (
    <div className={`home ${presentMode ? 'home--showroom' : ''}`}>
      {/*
        No header here any more.

        The search field and the favourites / share / account buttons used to be
        Home's own bar. They are session controls, not a property of this page,
        and every other screen had to do without them — so they moved into the
        top navigation, where they are available everywhere and appear once.
      */}

      {/* ------------------------------------------------------------ hero */}

      <section className="hero">
        <div className="hero__copy">
          <span className="hero__welcome">Welcome to</span>
          <h1 className="hero__brand" aria-label="Tile Theory">
            <span>T</span><span>i</span><span>l</span><span>e</span>
            <span className="hero__brandgap" aria-hidden />
            <span>T</span><span>h</span><span>e</span><span>o</span><span>r</span><span>y</span>
          </h1>
          <p className="hero__tag">The digital tile experience centre</p>
          <span className="hero__rule" />
          <p className="hero__blurb">
            Explore. Visualise. Create.<br />
            Everything you need to design beautiful spaces.
          </p>

          <div className="hero__acts">
            <button className="hero__cta" onClick={() => navigate('/panel')}>
              Explore now <ArrowIcon />
            </button>
          </div>

          {/* Which studio the picture belongs to — and a way to steer it. */}
          {heroSet.length > 1 && (
            <div className="hero__dots" role="group" aria-label="Featured studio">
              {heroSet.map((m, i) => (
                <button
                  key={m.id}
                  className={`hero__dot ${i === hero ? 'is-on' : ''}`}
                  /* backgroundColor, for the same reason the stylesheet uses it:
                     the shorthand would reset background-clip and paint the
                     whole touch target. */
                  style={i === hero ? { backgroundColor: m.accent } : undefined}
                  onClick={() => setHero(i)}
                  aria-label={m.name}
                  aria-current={i === hero ? 'true' : undefined}
                />
              ))}
            </div>
          )}
        </div>

        {/*
          A contained, rounded plate. An earlier version bled off the right edge
          and dissolved into the page, which reads as a background rather than
          as the hero — and on an iPad, where the bezel is right there, an image
          running off the edge just looks clipped.
        */}
        <div className="hero__art" key={featured?.id}>
          {/*
            REAL PHOTOGRAPHY WHEN THERE IS ANY.

            The brief asks for a premium architectural composition here, and the
            best image this app owns is whatever room has actually been shot —
            an uploaded 360° panorama, shown as its wide preview. A procedural
            scene is a placeholder that looks like a placeholder, and it is the
            first thing on the first screen a customer sees.

            With nothing uploaded it falls back to the generated scene rather
            than an empty plate, so the front door is never broken; the moment a
            panorama is attached in Admin, this becomes a photograph.
          */}
          {heroPhoto ? (
            <img className="hero__scene" src={heroPhoto} alt="" />
          ) : (
            <SceneArt
              kind={SCENE[featured?.id ?? 'imockup'] ?? 'interior'}
              products={products.slice(4, 9)}
              seed={17}
              className="hero__scene"
            />
          )}
          <span className="hero__fade" />
          {featured && (
            <button className="hero__badge" onClick={() => open(featured)}>
              <i style={{ background: featured.accent }} />
              {featured.name}
              <em>{featured.count()}</em>
            </button>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------- studios */}

      <div className="home__stage">
        <button
          className="home__nudge home__nudge--l"
          onClick={() => rail.current?.scrollBy({ left: -560, behavior: 'smooth' })}
          aria-label="Previous studios"
        >‹</button>

        <div className="home__rail" ref={rail}>
          {shown.map((m, i) => (
            <button
              key={m.id}
              className={`scard ${m.available ? '' : 'scard--pending'}`}
              style={{
                animationDelay: `${i * 55}ms`,
                /* One custom property drives the whole card, so a studio's
                   colour can never be right in one place and wrong in another. */
                ['--accent' as string]: m.accent,
                ['--tint' as string]: m.tint,
              }}
              onClick={() => open(m)}
            >
              <span className="scard__art">
                <SceneArt
                  kind={SCENE[m.id] ?? 'slabs'}
                  products={products.slice(i * 9, i * 9 + 5)}
                  seed={i * 7 + 3}
                  className="scard__scene"
                />
                <span className="scard__wash" />
                <span className="scard__glyph"><ModuleGlyph id={m.id} /></span>
                {!m.available && <span className="scard__flag">Pending</span>}
              </span>

              <span className="scard__body">
                <strong className="scard__name">{m.name}</strong>
                <em className="scard__studio">{m.studio}</em>
                <span className="scard__blurb">{BLURB[m.id] ?? m.studio}</span>
                <span className="scard__go">
                  {m.available ? m.count() : 'Not built yet'}
                  <ArrowIcon />
                </span>
              </span>
            </button>
          ))}
        </div>

        <button
          className="home__nudge home__nudge--r"
          onClick={() => rail.current?.scrollBy({ left: 560, behavior: 'smooth' })}
          aria-label="More studios"
        >›</button>
      </div>

      {/* --------------------------------------------------------- status */}

      {!presentMode && (
        <footer className="home__foot">
          <span className="home__live"><i /> {products.length} products loaded</span>
          <span className="home__sep" />
          <span>{authUser ? `Signed in as ${authUser.name}` : 'Not signed in'}</span>
          <span className="home__sep" />
          <span>{MODULES.filter((m) => m.available).length} of {MODULES.length} studios built</span>

          <div className="home__footright">
            <button className="home__mood" onClick={() => navigate(isAdmin ? '/deco/moodboards/new' : '/deco/freestyle')}>
              <span className={`home__mooddot ${boardCount > 0 ? 'is-live' : ''}`} />
              {isAdmin ? 'New moodboard' : 'Free Style'}
            </button>
            <button
              className={`home__indexbtn ${index ? 'is-on' : ''}`}
              onClick={() => setIndex((v) => !v)}
              aria-expanded={index}
            >
              <ListIcon /> All studios
            </button>
            <span className="home__ver">v{APP_VERSION}</span>
          </div>
        </footer>
      )}

      {index && (
        <div className="home__index" role="dialog" aria-label="Studio index" onClick={() => setIndex(false)}>
          <div className="home__indexbody" onClick={(e) => e.stopPropagation()}>
            <span className="home__indexhead">All studios</span>
            {MODULES.map((m) => (
              <button
                key={m.id}
                className={`home__indexrow ${m.available ? '' : 'is-pending'}`}
                onClick={() => { setIndex(false); open(m) }}
              >
                <i style={{ background: m.accent }} />
                <strong>{m.name}</strong>
                <em>{m.studio}</em>
                <span>{m.available ? m.count() : 'Pending'}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/*
        Tapping an unfinished studio explains what it is waiting for. It does
        NOT silently do nothing — a control that looks live and isn't has cost
        this project a defect report every time it has happened.
      */}
      {pending && (
        <div className="home__sheet" role="dialog" aria-modal="true" onClick={() => setPending(null)}>
          <div
            className="home__sheetbody"
            style={{ ['--accent' as string]: pending.accent }}
            onClick={(e) => e.stopPropagation()}
          >
            <span className="home__sheetkicker">Not built yet</span>
            <h2>{pending.name}</h2>
            <p className="home__sheetstudio">{pending.studio}</p>
            <p className="home__sheettext">{pending.pending}</p>
            <button className="home__sheetclose" onClick={() => setPending(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  )
}

/*
  One plain sentence per studio.

  The sub-label says what a studio IS in the company's own vocabulary; this says
  what it DOES, for someone who has never met that vocabulary. Both, because the
  reference gives you only the first and it is not enough on your first day.
*/
const BLURB: Record<string, string> = {
  ipanel: 'Explore the complete range of premium tiles.',
  icollection: 'Curated collections for every style and space.',
  imockup: 'Finished rooms, by category, to show a client.',
  ishelf: 'Brochures, catalogues and product films.',
  decode: 'Tile boards, AI mockups, and the client\'s own room.',
  imeta: 'Walk the showroom without leaving the table.',
}

/* ------------------------------------------------------------------ glyphs */

const I = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function ListIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" {...I}><path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.6" cy="6.5" r="1.1" fill="currentColor" /><circle cx="4.6" cy="12" r="1.1" fill="currentColor" /><circle cx="4.6" cy="17.5" r="1.1" fill="currentColor" /></svg> }
function ArrowIcon() { return <svg width="15" height="15" viewBox="0 0 24 24" {...I}><path d="M5 12h13M12.5 6l6 6-6 6" /></svg> }

function ModuleGlyph({ id }: { id: string }) {
  switch (id) {
    case 'ipanel':
      return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    case 'icollection':
      return <svg viewBox="0 0 24 24" {...S}><path d="M12 3l9 4.5-9 4.5-9-4.5z" /><path d="M3 12l9 4.5 9-4.5" /><path d="M3 16.5L12 21l9-4.5" /></svg>
    case 'imockup':
      return <svg viewBox="0 0 24 24" {...S}><rect x="2.5" y="4" width="19" height="13" rx="1.5" /><path d="M2.5 17l4-4 3 2.5 4-4.5 8 6" /><circle cx="8" cy="8.5" r="1.6" /></svg>
    case 'ishelf':
      return <svg viewBox="0 0 24 24" {...S}><path d="M12 6.5C10.5 5 8 4.5 6 5v13c2-.5 4.5 0 6 1.5" /><path d="M12 6.5C13.5 5 16 4.5 18 5v13c-2-.5-4.5 0-6 1.5" /></svg>
    case 'imeta':
      return <svg viewBox="0 0 24 24" {...S}><circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="3.6" ry="8.5" /><path d="M3.5 12h17" /></svg>
    default:
      return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="8.5" height="8.5" rx="1.5" /><rect x="14" y="3" width="7" height="5.5" rx="1.5" /><circle cx="7.2" cy="17.8" r="3.6" /><rect x="13.5" y="12" width="7.5" height="9" rx="1.5" /></svg>
  }
}
