import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { repository } from '../data/repository'
import { assetUrl, TileImage } from './TileImage'
import { categoryKey, type Wing } from '../data/showroom'
import { categoriesOf, matches, type RoomRecord } from '../data/showroomSearch'
import { boardPath, moodboardCode } from '../data/ttMoodboards'
import { useStudioRooms } from '../data/studioRooms'
import './ShowroomPanels.css'
import { sizeLabel } from '../data/trayLayout'

/*
  TWO PANELS FOR TT VIRTUAL SHOWROOM — both for LOOKING, neither for editing.

  RoomFinder    find a room: search the real room records, narrow by category,
                and walk into the one you pick. Used on the overview and as a
                drawer inside the 360° view (where a wing's aisle arrow opens
                it already narrowed to that wing).
  RoomDetails   what the room you are standing in is: its picture, category,
                the board it was made from (found by the board's id, never by
                name or by look), that board's tiles, and the brief.
*/

/* -------------------------------------------------------------- the finder */

export function RoomFinder({ records, loaded, error, wing, onOpen, autoFocus = false, onRetry, canRetryRoom, onRetryRoom }: {
  records: RoomRecord[]
  loaded: boolean
  error: string | null
  /** Narrowed to one wing's categories (an aisle arrow), with a way to widen it. */
  wing?: Wing | null
  onOpen: (r: RoomRecord) => void
  autoFocus?: boolean
  /** Read the list again, after it failed to load. */
  onRetry?: () => void
  /** A room whose 360° failed: may this person make it again, and how. */
  canRetryRoom?: (r: RoomRecord) => boolean
  onRetryRoom?: (r: RoomRecord) => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [inWing, setInWing] = useState(Boolean(wing))

  const pool = useMemo(
    () => (wing && inWing ? records.filter((r) => wing.categories.includes(categoryKey(r.category))) : records),
    [records, wing, inWing],
  )
  const cats = useMemo(() => categoriesOf(pool), [pool])
  const shown = useMemo(() => pool.filter((r) => matches(r, query, category)), [pool, query, category])

  return (
    <div className="rfind">
      <label className="rfind__search">
        <SearchGlyph />
        <input
          name="showroom-search"
          autoComplete="off"
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search rooms, a moodboard or a tile…"
          aria-label="Search the showroom's rooms by name, category, moodboard or tile"
        />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </label>

      <div className="rfind__cats" role="group" aria-label="Category">
        {wing && (
          <button type="button" className={`rfind__wing ${inWing ? 'is-on' : ''}`}
            onClick={() => { setInWing((v) => !v); setCategory(null) }} aria-pressed={inWing}>
            {inWing ? `In ${wing.name}` : 'All of the showroom'}
          </button>
        )}
        <button type="button" className={category === null ? 'is-on' : ''} onClick={() => setCategory(null)}
          aria-pressed={category === null}>
          All <em>{pool.length}</em>
        </button>
        {cats.map((c) => (
          <button type="button" key={c.key} className={category === c.key ? 'is-on' : ''}
            onClick={() => setCategory(category === c.key ? null : c.key)} aria-pressed={category === c.key}>
            {c.label} <em>{c.n}</em>
          </button>
        ))}
      </div>

      {!loaded ? (
        <p className="rfind__state" role="status">Loading the showroom's rooms…</p>
      ) : error ? (
        <div className="rfind__state rfind__state--bad" role="alert">
          <p>The rooms made in the studio could not be loaded — {error}</p>
          {onRetry && <button type="button" onClick={onRetry}>Try again</button>}
        </div>
      ) : shown.length === 0 ? (
        <p className="rfind__state" role="status">
          {query.trim()
            ? <>No room matches “{query.trim()}”{category ? ' in this category' : ''}.</>
            : 'No rooms here yet.'}
          {(query || category) && <button type="button" className="rfind__inline" onClick={() => { setQuery(''); setCategory(null) }}>Show every room</button>}
        </p>
      ) : (
        <ul className="rfind__list" aria-label="Rooms">
          {shown.map((r) => (
            <li key={r.spaceId}>
              <RoomCard record={r} onOpen={() => onOpen(r)} />
              {r.status === 'failed' && (
                <div className="rcard__fail">
                  <p>{r.error ?? 'The 360° view could not be made.'}</p>
                  {canRetryRoom?.(r) && onRetryRoom && <button type="button" onClick={() => onRetryRoom(r)}>Try again</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* Where a 360° job is, in words — the stages the server reports (showroom/studioRooms.ts). */
export function stageLabel(stage: string | null | undefined): string {
  switch (stage) {
    case 'pending': return 'Waiting to start the 360° view…'
    case 'analysing': return 'Reading the picture…'
    case 'reconstructing': return 'Building the 360° view…'
    case 'validating': return 'Checking its quality…'
    case 'retrying': return 'Did not pass the checks — trying again…'
    default: return 'Making the 360° view…'
  }
}

function RoomCard({ record: r, onOpen }: { record: RoomRecord; onOpen: () => void }) {
  const ready = r.status === 'ready'
  return (
    <button type="button" className={`rcard is-${r.status}`} onClick={onOpen} disabled={!ready}
      aria-label={ready ? `Enter ${r.name}` : `${r.name} — its 360° view is ${r.status === 'failed' ? 'not made' : 'being made'}`}>
      <span className="rcard__img"><img src={r.image} alt="" loading="lazy" /></span>
      <span className="rcard__body">
        <em>{r.category}</em>
        <strong>{r.name}</strong>
        {r.board
          ? <small>{r.board.kind === 'moodboard' ? `${moodboardCode(r.board.number)} · ${r.board.name}` : `Free Style · ${r.board.name}`}</small>
          : r.builtIn ? <small>Built into the showroom</small> : null}
        {!ready && (
          <small className="rcard__state">
            {r.status === 'generating' ? <><i className="rcard__spin" aria-hidden /> {stageLabel(r.studio?.stage)}</> : '360° view not made yet'}
          </small>
        )}
      </span>
    </button>
  )
}

/* -------------------------------------------------------------- the details */

export function RoomDetails({ record }: { record: RoomRecord | null }) {
  if (!record) {
    return <p className="rdet__note">This is part of the showroom floor rather than one of its rooms.</p>
  }
  const r = record.studio
  const boardTiles = (record.board?.productIds ?? []).map((id) => repository.getProduct(id)).filter((p): p is NonNullable<typeof p> => Boolean(p))
  return (
    <div className="rdet">
      <figure className="rdet__pic">
        <img src={r ? assetUrl(r.imageKey, 'full') : record.image} alt={record.name} />
      </figure>
      <div className="rdet__head">
        <em>{record.category}</em>
        <h3>{record.name}</h3>
      </div>

      <section className="rdet__sect">
        <h4>Made from</h4>
        {record.builtIn ? (
          <p className="rdet__note">One of the rooms the showroom was built with — not made from a moodboard.</p>
        ) : record.board ? (
          <Link className="rdet__board" to={boardPath(record.board)}
            aria-label={`Open ${record.board.kind === 'moodboard' ? `moodboard ${moodboardCode(record.board.number)}` : 'the Free Style board'} ${record.board.name} in TT Moodboards`}>
            <span className="rdet__kind">
              {record.board.kind === 'moodboard' ? `Moodboard ${moodboardCode(record.board.number)}` : 'Free Style board'}
            </span>
            <strong>{record.board.name}</strong>
            {boardTiles.length > 0 && (
              <ul className="rdet__faces" aria-label="The board's tiles">
                {boardTiles.map((p) => (
                  <li key={p.id}>
                    <span className="rdet__face"><TileImage product={p} /></span>
                    <span>{p.name}<small>{p.code}</small></span>
                  </li>
                ))}
              </ul>
            )}
            <span className="rdet__open">Open in TT Moodboards <ArrowGlyph /></span>
          </Link>
        ) : record.boardId ? (
          <p className="rdet__note">The board this room was made from has since been deleted.</p>
        ) : (
          <p className="rdet__note">No moodboard was recorded when this room was made.</p>
        )}
      </section>

      {r && r.placements.length > 0 && (
        <section className="rdet__sect">
          <h4>Tiles in this room</h4>
          <ul className="rdet__placed">
            {r.placements.map((pl) => {
              const p = repository.getProduct(pl.productId)
              return (
                <li key={`${pl.surface}-${pl.productId}`}>
                  <b>{pl.surface}</b>
                  <span>{p ? `${p.name} · ${p.code}` : 'A tile no longer in the catalogue'}</span>
                  {pl.size && <small>{sizeLabel(pl.size)}</small>}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {(r?.description || record.line) && (
        <section className="rdet__sect">
          <h4>{r ? 'The brief' : 'About'}</h4>
          <p>{r?.description || record.line}</p>
        </section>
      )}

      {r?.panoKey && r.status === 'ready' && <RateRoom id={r.id} />}

      {r && (
        <p className="rdet__foot">
          Added {new Date(r.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
          {' · '}AI visualisation: the tiles are real catalogue products, the room is generated.
        </p>
      )}
    </div>
  )
}

/*
  A PERSON'S VERDICT on the 360°. Kept with the run that made it, beside the
  model, prompt version and quality scores, so the pipeline can be improved
  from real judgements — it is never used to train a model.
*/
function RateRoom({ id }: { id: string }) {
  const rate = useStudioRooms((s) => s.rate)
  const [state, setState] = useState<'idle' | 'note' | 'sending' | 'done'>('idle')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const send = async (rating: 1 | -1, feedback: string) => {
    setState('sending')
    const problem = await rate(id, rating, feedback)
    setError(problem)
    setState(problem ? (rating === -1 ? 'note' : 'idle') : 'done')
  }
  return (
    <section className="rdet__sect rdet__rate">
      <h4>How is this 360° view?</h4>
      {state === 'done' ? (
        <p className="rdet__note">Thank you — noted with how this view was made.</p>
      ) : state === 'note' || (state === 'sending' && note) ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(-1, note) }}>
          <label className="rdet__note" htmlFor={`rate-${id}`}>What is wrong with it?</label>
          <textarea id={`rate-${id}`} name="feedback" rows={3} maxLength={1000} value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. the tiles changed colour, a sofa is cut in half, the floor is stretched" />
          <div className="rdet__rateact">
            <button type="button" className="rdet__ratebtn" onClick={() => { setState('idle'); setNote('') }}>Cancel</button>
            <button type="submit" className="rdet__ratebtn is-main" disabled={state === 'sending'}>Send</button>
          </div>
        </form>
      ) : (
        <div className="rdet__rateact">
          <button type="button" className="rdet__ratebtn" disabled={state === 'sending'} onClick={() => void send(1, '')}>Looks right</button>
          <button type="button" className="rdet__ratebtn" disabled={state === 'sending'} onClick={() => setState('note')}>Needs work</button>
        </div>
      )}
      {error && <p className="rdet__note" role="alert">{error}</p>}
    </section>
  )
}

function ArrowGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
      <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" />
    </svg>
  )
}
