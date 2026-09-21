import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../../data/repository'
import { useAuthStore } from '../../store/useAuthStore'
import { openAccountSheet } from '../AccountSheet'
import { useUiStore } from '../../store/useUiStore'
import { useShareStore } from '../../store/useShareStore'
import { useToastStore } from '../../store/useToastStore'
import { ModuleHeader } from '../ModuleHeader'
import { TileImage, assetUrl } from '../TileImage'
import {
  aiStatus, boardSection, boardTiles, deleteMoodboard, discardMockup, saveMoodboard, surfaceFor, uploadRoomPhoto,
  type AiStatus, type Approved,
} from '../../data/ttMoodboards'
import type { ActiveFilter, Design, Product, Render } from '../../data/types'
import { AiMockupDialog } from './AiMockupDialog'
import { askReason } from '../ReasonPrompt'
import { AddMockupDialog } from './AddMockupDialog'
import trayArt from '../../assets/tt/tray.webp'
import shelfArt from '../../assets/tt/shelf.webp'
import './BoardBuilder.css'

/*
  THE BOARD BUILDER — a samples table, as the owner drew it.

    ┌ Tiles ──────────┐ ┌ the board ─────────────────┐ ┌ Selected Tile ┐
    │ search, filters │ │ name                       │ │ the tile      │
    │ Whites  View all│ │  ┌ wooden tray ─────────┐  │ │ its specs     │
    │ ▢ ▢ ▢           │ │  │ 1 Floor   2 Walls    │  │ │ description   │
    │ ═══ shelf ════  │ │  │           3 Feature  │  │ │ More details  │
    │ Beiges …        │ │  │   4 Accents          │  │ │               │
    └─────────────────┘ │  └──────────────────────┘  │ └───────────────┘
                        │   Undo   Redo   Clear      │
                        └────────────────────────────┘

  Tiles stand on golden shelves, grouped by colour. Tap one — or drag it — and
  it is laid on the tray as a real sample, labelled with the surface it takes
  in an AI mockup (first the floor, then the walls, a feature wall, accents).
  Drag a sample onto another to change the order; drag it back to the shelf
  to take it off. Tap a sample to see it in Selected Tile, where "More
  details" opens everything the Product Portfolio knows.

  Everything fits one iPad screen, so nothing scrolls sideways; only the shelf
  and the tile details scroll, up and down. The actions — save, mockups,
  share — sit in the header.

  THREE MODES:
    moodboard  Admins make and save Moodboards; Add mockup (their picture) or
               AI mockup (approve → TTMockup). Others see a saved one read-only.
    freestyle  Anyone. Approved AI mockups go to Rendered Mockups.
    iva        Free Style, on a photo of the client's own room.
*/

export type BoardMode = 'moodboard' | 'freestyle' | 'iva'

const MAX_TILES = 8

export function BoardBuilder({ mode, board, initialTiles, title, onBack, backLabel }: {
  mode: BoardMode
  /** A saved Moodboard being viewed or edited. */
  board?: Design | null
  /** Tiles already on a new board — "Wanna try AI?" from the portfolio. */
  initialTiles?: string[]
  title: string
  onBack: () => void
  backLabel: string
}) {
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const signedIn = useAuthStore((s) => Boolean(s.user))
  const openProduct = useUiStore((s) => s.openProduct)
  const shareNow = useShareStore((s) => s.shareNow)
  const push = useToastStore((s) => s.push)
  const version = getCatalogueVersion()

  /* Only an admin changes a Moodboard; everyone else is shown it. */
  const readOnly = mode === 'moodboard' && !isAdmin
  const seeded = (board as (Design & { origin?: string }) | null | undefined)?.origin === 'seed'

  const [tileIds, setTileIds] = useState<string[]>(() => (board ? boardTiles(board) : initialTiles ?? []).slice(0, MAX_TILES))
  const [name, setName] = useState(() => board?.name ?? '')
  const [savedId, setSavedId] = useState<string | null>(board?.id ?? null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => tileIds[0] ?? null)

  const tiles = useMemo(
    () => tileIds.map((id) => repository.getProduct(id)).filter((p): p is Product => Boolean(p && p.status === 'published')),
    [tileIds, version],
  )
  const selected = tiles.find((t) => t.id === selectedId) ?? null
  const selectedAt = selected ? tiles.indexOf(selected) : -1

  /* ------------------------------------------------ board, with undo */
  const [past, setPast] = useState<string[][]>([])
  const [future, setFuture] = useState<string[][]>([])
  const change = (next: string[]) => {
    setPast((p) => [...p.slice(-40), tileIds])
    setFuture([])
    setTileIds(next)
    setDirty(true)
    if (selectedId && !next.includes(selectedId)) setSelectedId(next[0] ?? null)
  }
  const undo = () => {
    const prev = past[past.length - 1]
    if (!prev) return
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [tileIds, ...f])
    setTileIds(prev)
    setDirty(true)
    if (selectedId && !prev.includes(selectedId)) setSelectedId(prev[0] ?? null)
  }
  const redo = () => {
    const next = future[0]
    if (!next) return
    setFuture((f) => f.slice(1))
    setPast((p) => [...p, tileIds])
    setTileIds(next)
    setDirty(true)
    if (selectedId && !next.includes(selectedId)) setSelectedId(next[0] ?? null)
  }

  /** Put a tile on the board — at a place, or at the end — or move it there. */
  const place = (id: string, at?: number) => {
    if (readOnly) return
    const without = tileIds.filter((x) => x !== id)
    if (!tileIds.includes(id) && tileIds.length >= MAX_TILES) {
      push(`A board takes up to ${MAX_TILES} tiles — the AI mixes them up beyond that.`)
      return
    }
    const i = at === undefined ? without.length : Math.max(0, Math.min(at, without.length))
    change([...without.slice(0, i), id, ...without.slice(i)])
    setSelectedId(id)
  }
  const takeOff = (id: string) => change(tileIds.filter((x) => x !== id))
  const toggleTile = (id: string) => (tileIds.includes(id) ? takeOff(id) : place(id))
  const move = (id: string, by: number) => {
    const i = tileIds.indexOf(id)
    const j = i + by
    if (i < 0 || j < 0 || j >= tileIds.length) return
    const next = [...tileIds]
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    change(next)
  }

  /* ---------------------------------------------------- drag and drop */
  /*
    Pointer-driven, so it works the same with a finger and a mouse. A mouse
    drags as soon as it moves; a finger holds for a moment first, so an
    ordinary swipe still scrolls the shelf. A tap is a tap: on the shelf it
    puts the tile on (or takes it off), on the tray it selects the sample.
  */
  const [drag, setDrag] = useState<null | {
    id: string; from: 'shelf' | 'board'; x: number; y: number; over: 'tray' | 'shelf' | null; at: number | null
  }>(null)
  const press = useRef<null | {
    id: string; from: 'shelf' | 'board'; sx: number; sy: number; touch: boolean; armed: boolean; started: boolean; timer: number
  }>(null)

  const hit = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    const piece = el?.closest<HTMLElement>('[data-piece]')
    if (piece) return { over: 'tray' as const, at: Number(piece.dataset.piece) }
    if (el?.closest('.bb2__tray')) return { over: 'tray' as const, at: null }
    if (el?.closest('.bb2__shelf')) return { over: 'shelf' as const, at: null }
    return { over: null, at: null }
  }

  /* Listeners are added once per press and must be removed as the same
     functions, so the window only ever sees these stable wrappers; they call
     whatever this render's handlers are. */
  const live = useRef({ move: (_e: PointerEvent) => {}, up: (_e: PointerEvent) => {}, cancel: () => {} })
  const listeners = useRef({
    move: (e: PointerEvent) => live.current.move(e),
    up: (e: PointerEvent) => live.current.up(e),
    cancel: () => live.current.cancel(),
    block: (e: TouchEvent) => e.preventDefault(),
  }).current

  const endPress = () => {
    const p = press.current
    if (p?.timer) window.clearTimeout(p.timer)
    press.current = null
    window.removeEventListener('pointermove', listeners.move)
    window.removeEventListener('pointerup', listeners.up)
    window.removeEventListener('pointercancel', listeners.cancel)
    document.removeEventListener('touchmove', listeners.block)
    document.body.classList.remove('is-dragging-tile')
    setDrag(null)
  }

  const startDrag = (x: number, y: number) => {
    const p = press.current
    if (!p) return
    p.started = true
    document.addEventListener('touchmove', listeners.block, { passive: false })
    document.body.classList.add('is-dragging-tile')
    setDrag({ id: p.id, from: p.from, x, y, ...hit(x, y) })
  }

  function onMove(e: PointerEvent) {
    const p = press.current
    if (!p) return
    const far = Math.hypot(e.clientX - p.sx, e.clientY - p.sy)
    if (!p.started) {
      if (p.touch && !p.armed) { if (far > 10) endPress(); return }
      if (far > 6) startDrag(e.clientX, e.clientY)
      return
    }
    setDrag({ id: p.id, from: p.from, x: e.clientX, y: e.clientY, ...hit(e.clientX, e.clientY) })
  }

  function onUp(e: PointerEvent) {
    const p = press.current
    if (!p) return
    if (!p.started) {
      /* A tap. */
      if (p.from === 'shelf') toggleTile(p.id)
      else setSelectedId(p.id)
    } else {
      const h = hit(e.clientX, e.clientY)
      if (h.over === 'tray') {
        const at = h.at === null ? undefined : h.at
        if (p.from === 'shelf' || at !== undefined) place(p.id, at)
      } else if (h.over === 'shelf' && p.from === 'board') {
        takeOff(p.id)
      }
    }
    endPress()
  }
  function onCancel() { endPress() }
  live.current = { move: onMove, up: onUp, cancel: onCancel }

  const pressStart = (e: React.PointerEvent, id: string, from: 'shelf' | 'board') => {
    if (readOnly && from === 'shelf') return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (readOnly) { setSelectedId(id); return }
    const touch = e.pointerType !== 'mouse'
    /* The tray does not scroll, so a sample drags at once; the shelf does,
       so a tile on it waits for a short hold. */
    const p = { id, from, sx: e.clientX, sy: e.clientY, touch, armed: !touch || from === 'board', started: false, timer: 0 }
    if (touch && from === 'shelf') {
      p.timer = window.setTimeout(() => {
        if (press.current !== p) return
        p.armed = true
        navigator.vibrate?.(8)
        startDrag(p.sx, p.sy)
      }, 280)
    }
    press.current = p
    window.addEventListener('pointermove', listeners.move)
    window.addEventListener('pointerup', listeners.up)
    window.addEventListener('pointercancel', listeners.cancel)
  }
  useEffect(() => () => endPress(), [])

  /* ------------------------------------------------------------ the AI */
  const [ai, setAi] = useState<AiStatus | null>(null)
  useEffect(() => { void aiStatus().then((r) => setAi(r.ok ? r.data : null)) }, [])
  const [aiOpen, setAiOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)

  /* Try IVA Custom: the client's room. */
  const [room, setRoom] = useState<{ key: string; url: string } | null>(null)
  const roomInput = useRef<HTMLInputElement>(null)
  async function chooseRoom(file: File | undefined) {
    if (!file) return
    setBusy('Uploading the room photo…')
    const res = await uploadRoomPhoto(file)
    setBusy(null)
    if (!res.ok) { push(res.error); return }
    setRoom({ key: res.data.storageKey, url: assetUrl(res.data.storageKey, 'card') })
    push('Room photo added')
  }

  /* Kept mockups from this visit (Free Style / IVA), and which go in the share. */
  const [results, setResults] = useState<Render[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  /* Mockups this board sent to TTMockup (Moodboard). */
  const [sent, setSent] = useState<{ id: string; name: string }[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)

  /* Say why the AI cannot run instead of greying the button out. */
  function tryAi() {
    if (!signedIn) { push('AI mockups need an account — sign in first.'); openAccountSheet(); return }
    if (!ai?.configured) {
      push(isAdmin
        ? `AI mockups are not connected yet. ${ai?.problem ?? 'Add GEMINI_API_KEY or OPENAI_API_KEY to backend/.env.'}`
        : 'AI mockups are not connected yet — ask an admin to connect them.')
      return
    }
    if (tiles.length === 0) { push('Put a few tiles on the tray first — the AI builds the room from them.'); return }
    if (mode === 'iva' && !room) { push('Add the photo of the room first.'); roomInput.current?.click(); return }
    setAiOpen(true)
  }

  function approved(result: Approved) {
    setAiOpen(false)
    if (result.destination === 'rendered') {
      setResults((r) => [...r, result.render])
      setPicked((p) => new Set(p).add(result.render.id))
      push('Saved to Rendered Mockups')
    } else {
      const made = repository.getRoom(result.mockupId)
      setSent((s) => [...s, { id: result.mockupId, name: made?.name ?? 'Mockup' }])
      push('Saved to TTMockup')
    }
    setSheetOpen(true)
  }

  async function removeResult(r: Render) {
    const reason = await askReason({
      verb: 'delete', what: r.name || 'this mockup', confirm: 'Delete mockup', danger: true,
      quick: ['Not what the client wanted', 'Wrong tiles', 'Poor result'],
      detail: 'It leaves Rendered Mockups for good.',
    })
    if (!reason) return
    const res = await discardMockup(r.id, reason)
    if (!res.ok) { push(res.error); return }
    setResults((all) => all.filter((x) => x.id !== r.id))
    setPicked((p) => { const n = new Set(p); n.delete(r.id); return n })
  }

  /* --------------------------------------------------- save, share, delete */
  const boardName = name.trim() || (mode === 'iva' ? 'My room' : mode === 'freestyle' ? 'Free Style board' : '')

  async function save() {
    if (!name.trim()) { push('Give the moodboard a name first.'); return }
    if (tiles.length === 0) { push('Put at least one tile on the tray.'); return }
    let reason: string | undefined
    if (savedId) {
      const answer = await askReason({
        verb: 'edit', what: name.trim(), confirm: 'Save moodboard',
        quick: ['Added a matching tile', 'Swapped a tile', 'Renamed it'],
      })
      if (!answer) return
      reason = answer
    }
    setBusy('Saving…')
    const res = await saveMoodboard({ id: savedId ?? undefined, name: name.trim(), productIds: tiles.map((t) => t.id), reason })
    setBusy(null)
    if (!res.ok) { push(res.error); return }
    setDirty(false)
    push(savedId ? 'Moodboard saved' : 'Moodboard saved to Moodboards')
    if (!savedId) {
      setSavedId(res.data.id)
      navigate(`/deco/moodboards/${res.data.id}`, { replace: true })
    }
  }

  function share() {
    if (tiles.length === 0) { push('Put some tiles on the tray first.'); return }
    const sections = [boardSection(boardName || 'Moodboard', tiles.map((t) => t.id), savedId ?? undefined)]
    for (const r of results) if (picked.has(r.id)) sections.push({ kind: 'render', renderId: r.id })
    void shareNow(sections, boardName || 'Moodboard')
  }

  async function remove() {
    if (!savedId) return
    const reason = await askReason({
      verb: 'delete', what: boardName, confirm: 'Delete moodboard', danger: true,
      quick: ['Replaced by a newer board', 'Tiles discontinued', 'Made by mistake'],
      detail: 'Mockups already in TTMockup stay there.',
    })
    if (!reason) return
    setBusy('Deleting…')
    const res = await deleteMoodboard(savedId, reason)
    setBusy(null)
    if (!res.ok) { push(res.error); return }
    push(`${boardName} deleted`)
    navigate('/deco/moodboards')
  }

  /* ------------------------------------------------------ header actions */
  const made = results.length + sent.length
  const actions = readOnly ? (
    <button className="bb2__act bb2__act--primary" onClick={share}><ShareGlyph /> Share</button>
  ) : (
    <>
      {mode === 'iva' && (
        <button className={`bb2__act bb2__roombtn ${room ? 'is-set' : ''}`} onClick={() => roomInput.current?.click()}
          disabled={Boolean(busy)}>
          {room ? <img src={room.url} alt="" /> : <PictureGlyph />}
          {busy === 'Uploading the room photo…' ? 'Uploading…' : room ? 'Room photo' : 'Add room photo'}
        </button>
      )}
      {made > 0 && (
        <button className="bb2__act" onClick={() => setSheetOpen(true)}>Mockups <em>{made}</em></button>
      )}
      {mode === 'moodboard' && (
        <button className="bb2__act" onClick={() => (tiles.length ? setAddOpen(true) : push('Put some tiles on the tray first.'))}>
          <PictureGlyph /> Add mockup
        </button>
      )}
      <button className={`bb2__act ${mode === 'moodboard' ? '' : 'bb2__act--primary'}`} onClick={tryAi}>
        <SparkGlyph /> {mode === 'moodboard' ? 'AI mockup' : 'Create mockup'}
      </button>
      {(mode !== 'moodboard' || savedId) && (
        <button className="bb2__act" onClick={share}><ShareGlyph /> Share</button>
      )}
      {mode === 'moodboard' && isAdmin && savedId && !seeded && (
        <button className="bb2__act bb2__act--icon" onClick={() => void remove()} disabled={Boolean(busy)}
          aria-label="Delete moodboard" title="Delete moodboard"><TrashGlyph /></button>
      )}
      {mode === 'moodboard' && (
        <button className="bb2__act bb2__act--primary" onClick={() => void save()} disabled={Boolean(busy)}>
          <SaveGlyph /> {busy === 'Saving…' ? 'Saving…' : savedId ? (dirty ? 'Save changes' : 'Saved') : 'Save moodboard'}
        </button>
      )}
    </>
  )

  const layout = LAYOUTS[Math.min(tiles.length, MAX_TILES)] ?? []
  const dragTile = drag ? repository.getProduct(drag.id) : null

  return (
    <div className={`bb2 bb2--${mode} ${readOnly ? 'is-readonly' : ''} ${drag ? 'is-dragging' : ''}`}>
      <ModuleHeader title={title} kicker="TT Moodboards" onBack={onBack} backLabel={backLabel} plain actions={actions} />
      <input ref={roomInput} type="file" accept="image/jpeg,image/png,image/webp" hidden name="iva-room-photo"
        onChange={(e) => { void chooseRoom(e.target.files?.[0]); e.target.value = '' }} />

      <div className="bb2__stage">
        {/* ------------------------------------------------ the shelves */}
        {!readOnly && (
          <Shelf chosen={tileIds} version={version} onPress={pressStart}
            isTarget={drag?.from === 'board' && drag.over === 'shelf'}
            onKey={(id) => toggleTile(id)} />
        )}

        {/* ------------------------------------------------ the tray */}
        <section className="bb2__col bb2__boardcol" aria-label="The board">
          <header className="bb2__boardhead">
            {readOnly ? (
              <h2 className="bb2__boardname">{boardName}</h2>
            ) : (
              <label className="bb2__name">
                <input
                  name="board-name"
                  autoComplete="off"
                  value={name}
                  maxLength={120}
                  onChange={(e) => { setName(e.target.value); setDirty(true) }}
                  placeholder={mode === 'moodboard' ? 'Name this moodboard' : mode === 'iva' ? 'Name this room (optional)' : 'Name this board (optional)'}
                  aria-label="Board name"
                />
                <PencilGlyph />
              </label>
            )}
            <span className="bb2__count">{tiles.length} tile{tiles.length === 1 ? '' : 's'} selected</span>
          </header>

          <div className="bb2__traybox">
            <div className={`bb2__tray ${drag?.over === 'tray' ? 'is-target' : ''}`}>
              <img className="bb2__trayart" src={trayArt} alt="" draggable={false} />
              <div className="bb2__trayin">
                {tiles.map((t, i) => {
                  const [x, y, w, h] = layout[i] ?? [0, 0, 20, 20]
                  const lifted = drag?.from === 'board' && drag.id === t.id
                  const aimed = drag && drag.over === 'tray' && drag.at === i && drag.id !== t.id
                  return (
                    <button
                      key={t.id}
                      data-piece={i}
                      className={`bb2__piece ${selectedId === t.id ? 'is-selected' : ''} ${lifted ? 'is-lifted' : ''} ${aimed ? 'is-aimed' : ''}`}
                      style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}
                      onPointerDown={(e) => pressStart(e, t.id, 'board')}
                      onClick={(e) => { if (e.detail === 0) setSelectedId(t.id) }}
                      aria-label={`${t.name} — ${surfaceFor(i)}`}
                      aria-pressed={selectedId === t.id}
                    >
                      <span className="bb2__pieceface"><TileImage product={t} /></span>
                      <span className="bb2__chip">
                        <b>{i + 1}</b>
                        <span><strong>{surfaceFor(i)}</strong><em>{feet(t.size)}</em></span>
                      </span>
                    </button>
                  )
                })}
                {tiles.length === 0 && (
                  <div className="bb2__trayempty">
                    <strong>{readOnly ? 'This board is empty' : 'Drag tiles here'}</strong>
                    {!readOnly && <span>or tap one on the shelf</span>}
                  </div>
                )}
              </div>
            </div>
          </div>

          {!readOnly && (
            <div className="bb2__tools">
              <button onClick={undo} disabled={past.length === 0}><i><UndoGlyph /></i><span>Undo</span></button>
              <button onClick={redo} disabled={future.length === 0}><i><RedoGlyph /></i><span>Redo</span></button>
              <button onClick={() => { if (tiles.length) change([]) }} disabled={tiles.length === 0}><i><TrashGlyph /></i><span>Clear</span></button>
            </div>
          )}
        </section>

        {/* ------------------------------------------------ the tile */}
        <aside className="bb2__col bb2__selcol" aria-label="Selected tile">
          <h2 className="bb2__coltitle">Selected Tile</h2>
          {selected ? (
            <SelectedTile
              key={selected.id}
              tile={selected}
              index={selectedAt}
              count={tiles.length}
              readOnly={readOnly}
              onMove={(by) => move(selected.id, by)}
              onRemove={() => takeOff(selected.id)}
              onMore={() => openProduct(selected.id, 'ttmoodboards')}
            />
          ) : (
            <p className="bb2__selnone">
              {tiles.length === 0 ? 'Tiles you put on the tray show here, with everything about them.' : 'Tap a tile on the tray to see it here.'}
            </p>
          )}
        </aside>
      </div>

      {/* The tile following the finger. */}
      {drag && dragTile && (
        <div className="bb2__ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <TileImage product={dragTile} />
        </div>
      )}

      {sheetOpen && (
        <MockupsSheet
          results={results}
          sent={sent}
          picked={picked}
          onPick={(id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })}
          onDelete={(r) => void removeResult(r)}
          onShare={share}
          onOpenMockup={(id) => navigate(`/mockup?m=${id}`)}
          onAll={() => navigate('/deco/rendered')}
          onClose={() => setSheetOpen(false)}
        />
      )}

      {aiOpen && (
        <AiMockupDialog
          source={mode}
          tiles={tiles}
          roomImageKey={room?.key}
          roomPreview={room?.url}
          boardId={mode === 'moodboard' ? savedId : null}
          boardName={boardName}
          onClose={() => setAiOpen(false)}
          onApproved={approved}
        />
      )}
      {addOpen && (
        <AddMockupDialog
          tiles={tiles}
          boardName={boardName}
          onClose={() => setAddOpen(false)}
          onAdded={(id, n) => { setAddOpen(false); setSent((s) => [...s, { id, name: n }]); push('Saved to TTMockup') }}
        />
      )}
    </div>
  )
}

/*
  Where each sample lies on the tray, by how many there are — [x, y, w, h] in
  per cent of the tray's floor. Four is the owner's drawing: a tall floor
  slab, the walls beside it, a feature piece below, accents along the front.
*/
const LAYOUTS: Record<number, [number, number, number, number][]> = {
  0: [],
  1: [[10, 10, 80, 80]],
  2: [[4, 6, 46, 86], [54, 16, 42, 58]],
  3: [[4, 4, 44, 74], [52, 6, 44, 42], [54, 53, 40, 40]],
  4: [[4, 4, 42, 68], [50, 8, 46, 36], [53, 50, 38, 28], [25, 78, 52, 19]],
  5: [[3, 3, 40, 60], [47, 4, 50, 31], [47, 39, 24, 29], [74, 39, 23, 29], [18, 69, 62, 27]],
  6: [[3, 3, 38, 56], [45, 3, 52, 29], [45, 36, 25, 26], [73, 36, 24, 26], [3, 63, 44, 34], [51, 66, 46, 31]],
  7: [[3, 3, 30, 46], [36, 3, 30, 46], [69, 3, 28, 46], [3, 53, 22, 44], [28, 53, 22, 44], [53, 53, 22, 44], [78, 53, 19, 44]],
  8: [[3, 3, 22, 45], [27, 3, 22, 45], [51, 3, 22, 45], [75, 3, 22, 45], [3, 52, 22, 45], [27, 52, 22, 45], [51, 52, 22, 45], [75, 52, 22, 45]],
}

/* "600x1200" → "2 × 4 ft", to the nearest half foot. */
function feet(size: string): string {
  const [a, b] = size.split(/x/i).map((n) => Math.round((parseInt(n, 10) / 304.8) * 2) / 2)
  if (!a || !b) return size
  return `${a} × ${b} ft`
}

/* ================================================================ shelves */

const FAMILY_ORDER = ['White', 'Cream', 'Beige', 'Grey', 'Brown', 'Black', 'Green', 'Blue']
const plural = (c: string) => (/s$/i.test(c) ? c : `${c}s`)

function Shelf({ chosen, version, onPress, onKey, isTarget }: {
  chosen: string[]
  version: number
  onPress: (e: React.PointerEvent, id: string, from: 'shelf') => void
  onKey: (id: string) => void
  isTarget: boolean
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [finish, setFinish] = useState('')
  const [colour, setColour] = useState('')
  const [collection, setCollection] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const options = useMemo(() => ({
    category: repository.facetValues('category'),
    finish: repository.facetValues('finish'),
    colour: repository.facetValues('colour'),
    collection: repository.facetValues('collection'),
  }), [version])

  const list = useMemo(() => {
    const filters: ActiveFilter[] = []
    if (category) filters.push({ facet: 'category', value: category })
    if (finish) filters.push({ facet: 'finish', value: finish })
    if (colour) filters.push({ facet: 'colour', value: colour })
    if (collection) filters.push({ facet: 'collection', value: collection })
    return repository.filter(filters, query)
  }, [query, category, finish, colour, collection, version])

  /* One shelf per colour family, in the order a showroom hangs them. */
  const families = useMemo(() => {
    const by = new Map<string, Product[]>()
    for (const p of list) {
      const k = p.colour || 'Other'
      if (!by.has(k)) by.set(k, [])
      by.get(k)!.push(p)
    }
    const rank = (k: string) => { const i = FAMILY_ORDER.indexOf(k); return i < 0 ? 99 : i }
    return [...by].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
  }, [list])

  const filtered = Boolean(query || category || finish || colour || collection)
  const reset = () => { setQuery(''); setCategory(''); setFinish(''); setColour(''); setCollection('') }

  return (
    <section className={`bb2__col bb2__shelf ${isTarget ? 'is-target' : ''}`} aria-label="Tiles">
      <header className="bb2__shelfhead">
        <h2 className="bb2__coltitle">Tiles</h2>
        <span className="bb2__count">{list.length}{filtered ? ` of ${repository.totalCount()}` : ''}</span>
      </header>
      <label className="bb2__search">
        <SearchGlyph />
        <input name="board-tile-search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or code…" aria-label="Search tiles" />
        {query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </label>
      <div className="bb2__filters">
        {options.category.length > 0 && <Filter label="Category" value={category} options={options.category} onChange={setCategory} />}
        <Filter label="Finish" value={finish} options={options.finish} onChange={setFinish} />
        <Filter label="Colour" value={colour} options={options.colour} onChange={setColour} />
        <Filter label="Collection" value={collection} options={options.collection} onChange={setCollection} />
        <button className={`bb2__reset ${filtered ? 'is-on' : ''}`} onClick={reset} disabled={!filtered}
          aria-label="Clear the filters" title="Clear the filters"><SlidersGlyph /></button>
      </div>

      <div className="bb2__shelves">
        {families.map(([family, items]) => {
          const expanded = open.has(family)
          const shown = expanded ? items : items.slice(0, 3)
          const rows: Product[][] = []
          for (let i = 0; i < shown.length; i += 3) rows.push(shown.slice(i, i + 3))
          return (
            <div className="bb2__family" key={family}>
              <div className="bb2__familyhead">
                <h3>{plural(family)}</h3>
                {items.length > 3 && (
                  <button onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(family)) n.delete(family); else n.add(family); return n })}>
                    {expanded ? 'Show less' : `View all ${items.length}`} <ChevronGlyph open={expanded} />
                  </button>
                )}
              </div>
              {rows.map((row, r) => (
                <div className="bb2__row" key={r}>
                  <img className="bb2__ledge" src={shelfArt} alt="" draggable={false} />
                  {row.map((p) => {
                    const at = chosen.indexOf(p.id)
                    return (
                      <button
                        key={p.id}
                        className={`bb2__tile ${at >= 0 ? 'is-on' : ''}`}
                        onPointerDown={(e) => onPress(e, p.id, 'shelf')}
                        onClick={(e) => { if (e.detail === 0) onKey(p.id) }}
                        aria-pressed={at >= 0}
                        aria-label={`${p.name}${at >= 0 ? ' — on the board' : ''}`}
                      >
                        <span className="bb2__tileface">
                          <TileImage product={p} />
                          {at >= 0 && <span className="bb2__tick" aria-hidden><TickGlyph /></span>}
                        </span>
                        <span className="bb2__tilename">{p.name}</span>
                        <span className="bb2__tilecode">{p.code}</span>
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          )
        })}
        {families.length === 0 && <p className="bb2__none">No tile matches those filters.</p>}
      </div>
    </section>
  )
}

function Filter({ label, value, options, onChange }: {
  label: string; value: string; options: string[]; onChange: (v: string) => void
}) {
  return (
    <select className={`bb2__filter ${value ? 'is-set' : ''}`} name={`board-filter-${label.toLowerCase()}`}
      value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  )
}

/* ========================================================== selected tile */

function SelectedTile({ tile, index, count, readOnly, onMove, onRemove, onMore }: {
  tile: Product
  index: number
  count: number
  readOnly: boolean
  onMove: (by: number) => void
  onRemove: () => void
  onMore: () => void
}) {
  const collection = repository.getCollection(tile.collectionId)?.name ?? '—'
  const rows: [string, string][] = [
    ['Finish', tile.finish || '—'],
    ['Size', `${tile.size.replace(/x/i, ' × ')} mm`],
    ['Thickness', tile.thickness || '—'],
    ['Surface', tile.type ? `${tile.type} look` : '—'],
    ['Application', tile.category || 'Floor, Wall'],
    ['Collection', collection],
    ['Price', tile.price != null ? `₹${tile.price.toLocaleString('en-IN')} / ${tile.priceUnit === 'sqm' ? 'sq m' : tile.priceUnit === 'panel' ? 'panel' : 'sq ft'}` : 'On request'],
  ]
  return (
    <div className="bb2__sel">
      <div className="bb2__selface"><TileImage product={tile} /></div>
      <div className="bb2__selname">
        <h3>{tile.name}</h3>
        <span>{tile.code}</span>
      </div>
      <div className="bb2__selrole">
        <span className="bb2__role">{index + 1} · {surfaceFor(index)}</span>
        {!readOnly && (
          <span className="bb2__selacts">
            <button onClick={() => onMove(-1)} disabled={index <= 0} aria-label="Move earlier" title="Move earlier"><ArrowGlyph dir={-1} /></button>
            <button onClick={() => onMove(1)} disabled={index >= count - 1} aria-label="Move later" title="Move later"><ArrowGlyph dir={1} /></button>
            <button onClick={onRemove} aria-label={`Take ${tile.name} off the board`} title="Take off the board">×</button>
          </span>
        )}
      </div>
      <dl className="bb2__spec">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {tile.description && <p className="bb2__seldesc">{tile.description}</p>}
      <button className="bb2__more" onClick={onMore}>More details <ArrowGlyph dir={1} /></button>
    </div>
  )
}

/* ============================================================ mockups sheet */

function MockupsSheet({ results, sent, picked, onPick, onDelete, onShare, onOpenMockup, onAll, onClose }: {
  results: Render[]
  sent: { id: string; name: string }[]
  picked: Set<string>
  onPick: (id: string) => void
  onDelete: (r: Render) => void
  onShare: () => void
  onOpenMockup: (id: string) => void
  onAll: () => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="bb2__sheetwrap">
      <div className="bb2__scrim" onClick={onClose} />
      <aside className="bb2__sheet" role="dialog" aria-label="Mockups from this board">
        <header className="bb2__sheethead">
          <h3>Mockups from this board</h3>
          <button onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="bb2__sheetbody">
          {results.map((r) => (
            <figure key={r.id} className={`bb2__result ${picked.has(r.id) ? 'is-picked' : ''}`}>
              <img src={assetUrl(r.imageKey, 'card')} alt={r.name} />
              <figcaption>
                <label>
                  <input type="checkbox" name={`share-${r.id}`} checked={picked.has(r.id)} onChange={() => onPick(r.id)} />
                  <span>{picked.has(r.id) ? 'In the share' : 'Add to the share'}</span>
                </label>
                <em>{r.placements.map((pl) => `${pl.surface}: ${repository.getProduct(pl.productId)?.name ?? '—'}`).join(' · ')}</em>
                <button className="bb2__danger" onClick={() => onDelete(r)}>Delete</button>
              </figcaption>
            </figure>
          ))}
          {sent.length > 0 && (
            <div className="bb2__sent">
              <span>Sent to TTMockup</span>
              {sent.map((m) => <button key={m.id} onClick={() => onOpenMockup(m.id)}>{m.name} <em>Open</em></button>)}
            </div>
          )}
        </div>
        {results.length > 0 && (
          <footer className="bb2__sheetfoot">
            <button className="bb2__act bb2__act--primary" onClick={onShare}>
              <ShareGlyph /> Share {picked.size > 0 ? `board + ${picked.size}` : 'the board'}
            </button>
            <button className="bb2__textbtn" onClick={onAll}>All Rendered Mockups</button>
          </footer>
        )}
      </aside>
    </div>
  )
}

/* ---------------------------------------------------------------- glyphs */

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function SearchGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function SaveGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></svg> }
function PictureGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M3.5 16l5-4.5 4 3.5 3-2.5 5 4" /><circle cx="15.5" cy="9.5" r="1.4" /></svg> }
function SparkGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M12 3.5l1.9 5.2 5.3 1.9-5.3 1.9L12 17.7l-1.9-5.2-5.3-1.9 5.3-1.9z" /></svg> }
function ShareGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
function TrashGlyph() { return <svg viewBox="0 0 24 24" width="20" height="20" {...G}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" /></svg> }
function UndoGlyph() { return <svg viewBox="0 0 24 24" width="22" height="22" {...G}><path d="M9 14L4.5 9.5 9 5" /><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3" /></svg> }
function RedoGlyph() { return <svg viewBox="0 0 24 24" width="22" height="22" {...G}><path d="M15 14l4.5-4.5L15 5" /><path d="M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3" /></svg> }
function PencilGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M4 20l1-4.2L15.8 5a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19z" /><path d="M14 6.8l3.2 3.2" /></svg> }
function SlidersGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg> }
function TickGlyph() { return <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
function ChevronGlyph({ open }: { open: boolean }) { return <svg viewBox="0 0 24 24" width="15" height="15" {...G}><path d={open ? 'M6 15l6-6 6 6' : 'M9 5l7 7-7 7'} /></svg> }
function ArrowGlyph({ dir }: { dir: 1 | -1 }) { return <svg viewBox="0 0 24 24" width="16" height="16" {...G}><path d={dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} /></svg> }
