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
  aiStatus, boardSection, deleteMoodboard, discardMockup, saveMoodboard, surfaceFor, uploadRoomPhoto,
  type AiStatus, type Approved,
} from '../../data/ttMoodboards'
import {
  arrange, clamp, feet, fit, layoutOf, millimetres, parseSize, presetRect, reshape, toItems,
  type Layout, type Piece, type Rect,
} from '../../data/trayLayout'
import type { ActiveFilter, Design, Product, Render } from '../../data/types'
import { AiMockupPanel } from './AiMockupPanel'
import { askReason } from '../ReasonPrompt'
import { AddMockupDialog } from './AddMockupDialog'
import trayArt from '../../assets/tt/tray.webp'
import shelfArt from '../../assets/tt/shelf.webp'
import './BoardBuilder.css'

/*
  THE BOARD BUILDER — a samples table, as the owner drew it.

    ┌ Tiles ──────────┐ ┌ the board ─────────────────┐ ┌ Selected Tile ┐
    │ search, filters │ │ name                       │ │ the tile      │
    │ Whites  View all│ │  ┌ wooden tray ─────────┐  │ │ size, crop    │
    │ ▢ ▢ ▢           │ │  │ 1 Floor   2 Walls    │  │ │ its specs     │
    │ ═══ shelf ════  │ │  │           3 Feature  │  │ │ More details  │
    │ Beiges …        │ │  │   4 Accents          │  │ │               │
    └─────────────────┘ │  └──────────────────────┘  │ └───────────────┘
                        │ Undo  Redo  Arrange  Clear │
                        └────────────────────────────┘

  Tiles stand on golden shelves, grouped by colour. Tap one — or drag it — and
  it is laid on the tray as a real sample, labelled with the surface it takes
  in an AI mockup (first the floor, then the walls, a feature wall, accents)
  and the tile size it stands for.

  ON THE TRAY a sample can be moved anywhere by dragging it, and cropped to
  any size with the handles that appear when "Crop" is on. Typing a tile size
  (or picking one of the tile's formats) gives the sample that size's
  proportions and label. Arrange lays everything out neatly again; Undo and
  Redo cover every move. Drag a sample back to the shelf to take it off.

  Everything fits one iPad screen; only the shelf and the tile details scroll,
  up and down. The actions — save, mockups, share — sit in the header.

  THREE MODES:
    moodboard  Admins make and save Moodboards (the layout is saved with it);
               Add mockup (their picture) or AI mockup (approve → TTMockup).
               Others see a saved one read-only.
    freestyle  Anyone. Approved AI mockups go to Rendered Mockups.
    iva        Free Style, on a photo of the client's own room.
*/

export type BoardMode = 'moodboard' | 'freestyle'

const MAX_TILES = 8
const sizeOf = (id: string) => repository.getProduct(id)?.size ?? ''
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/* Is every sample still where the standard arrangement put it? Then adding or
   removing one re-arranges the lot; once the owner has placed things by hand,
   their placement is left alone. */
function isStandard(layout: Layout): boolean {
  return layout.ids.every((id, i) => {
    const r = layout.at[id]
    const p = presetRect(i, layout.ids.length)
    return r && Math.abs(r.x - p.x) < 0.5 && Math.abs(r.y - p.y) < 0.5 && Math.abs(r.w - p.w) < 0.5 && Math.abs(r.h - p.h) < 0.5
  })
}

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

  const [layout, setLayout] = useState<Layout>(() => {
    const l = board ? layoutOf(board, sizeOf) : arrange((initialTiles ?? []).slice(0, MAX_TILES), {}, sizeOf)
    return l.ids.length > MAX_TILES ? arrange(l.ids.slice(0, MAX_TILES), l.at, sizeOf) : l
  })
  const tileIds = layout.ids
  const [name, setName] = useState(() => board?.name ?? '')
  const [savedId, setSavedId] = useState<string | null>(board?.id ?? null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => tileIds[0] ?? null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [cropping, setCropping] = useState(false)
  /* Tapping the same round face again closes its panel. */
  const openDetail = (id: string) => { setSelectedId(id); setDetailId((cur) => (cur === id ? null : id)) }

  const tiles = useMemo(
    () => tileIds.map((id) => repository.getProduct(id)).filter((p): p is Product => Boolean(p && p.status === 'published')),
    [tileIds, version],
  )
  const detailTile = tiles.find((t) => t.id === detailId) ?? null
  const detailAt = detailTile ? tiles.indexOf(detailTile) : -1

  /* ------------------------------------------------ board, with undo */
  const [past, setPast] = useState<Layout[]>([])
  const [future, setFuture] = useState<Layout[]>([])
  const keepSelection = (next: Layout) => {
    if (selectedId && !next.ids.includes(selectedId)) { setSelectedId(next.ids[0] ?? null); setCropping(false) }
    if (detailId && !next.ids.includes(detailId)) setDetailId(null)
  }
  const commit = (next: Layout) => {
    setPast((p) => [...p.slice(-60), layout])
    setFuture([])
    setLayout(next)
    setDirty(true)
    keepSelection(next)
  }
  const undo = () => {
    const prev = past[past.length - 1]
    if (!prev) return
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [layout, ...f])
    setLayout(prev)
    setDirty(true)
    keepSelection(prev)
  }
  const redo = () => {
    const next = future[0]
    if (!next) return
    setFuture((f) => f.slice(1))
    setPast((p) => [...p, layout])
    setLayout(next)
    setDirty(true)
    keepSelection(next)
  }

  /** Put a tile on the tray — where it was dropped, or in the next place. */
  const place = (id: string, point?: { x: number; y: number }) => {
    if (readOnly) return
    const has = layout.ids.includes(id)
    if (!has && layout.ids.length >= MAX_TILES) {
      push(`A board takes up to ${MAX_TILES} tiles — the AI mixes them up beyond that.`)
      return
    }
    const ids = has ? layout.ids : [...layout.ids, id]
    const size = layout.at[id]?.size ?? sizeOf(id)
    if (!point && !has && isStandard(layout)) {
      commit(arrange(ids, layout.at, sizeOf))
    } else {
      const base: Rect = layout.at[id] ?? (point ? reshape({ x: 0, y: 0, w: 32, h: 32 }, size) : presetRect(ids.length - 1, ids.length))
      const rect = point ? fit({ ...base, x: point.x - base.w / 2, y: point.y - base.h / 2 }) : base
      commit({ ids, at: { ...layout.at, [id]: { ...rect, size } } })
    }
    setSelectedId(id)
  }
  const takeOff = (id: string) => {
    const ids = layout.ids.filter((x) => x !== id)
    const at = { ...layout.at }
    delete at[id]
    commit(isStandard(layout) ? arrange(ids, at, sizeOf) : { ids, at })
  }
  const toggleTile = (id: string) => (tileIds.includes(id) ? takeOff(id) : place(id))
  const move = (id: string, by: number) => {
    const i = tileIds.indexOf(id)
    const j = i + by
    if (i < 0 || j < 0 || j >= tileIds.length) return
    const ids = [...tileIds]
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    /* In the standard arrangement the floor is always the big slab, so the
       samples trade places; placed by hand, they keep where they are. */
    commit(isStandard(layout) ? arrange(ids, layout.at, sizeOf) : { ids, at: layout.at })
  }
  const setPiece = (id: string, piece: Piece) => commit({ ids: layout.ids, at: { ...layout.at, [id]: piece } })
  const setSize = (id: string, size: string) => {
    const r = layout.at[id]
    if (!r) return
    setPiece(id, { ...reshape(r, size), size })
  }

  /* ---------------------------------------------------- drag and drop */
  /*
    Pointer-driven, so it works the same with a finger and a mouse.

      from the shelf  a mouse drags as soon as it moves; a finger holds for a
                      moment first, so an ordinary swipe still scrolls the
                      shelf. A tap puts the tile on (or takes it off).
      a sample        drags straight away and moves where it is dropped;
                      dropped on the shelf, it comes off. A tap selects it.
      a crop handle   resizes the sample from that edge or corner.
  */
  type Press = {
    kind: 'shelf' | 'move' | 'resize'
    id: string
    handle?: Handle
    sx: number; sy: number
    touch: boolean; armed: boolean; started: boolean; timer: number
    start?: Rect
    floor?: DOMRect
  }
  const [ghost, setGhost] = useState<null | { id: string; x: number; y: number; over: 'tray' | 'shelf' | null }>(null)
  const [livePiece, setLivePiece] = useState<null | { id: string; rect: Rect; overShelf: boolean }>(null)
  const press = useRef<Press | null>(null)
  const floorRef = useRef<HTMLDivElement>(null)

  const overAt = (x: number, y: number): 'tray' | 'shelf' | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    if (el?.closest('.bb2__tray')) return 'tray'
    if (el?.closest('.bb2__shelf')) return 'shelf'
    return null
  }
  const toFloor = (x: number, y: number) => {
    const f = floorRef.current?.getBoundingClientRect()
    if (!f) return null
    return { x: ((x - f.left) / f.width) * 100, y: ((y - f.top) / f.height) * 100 }
  }

  /* Listeners are added once per press and removed as the same functions, so
     the window only ever sees these stable wrappers. */
  const handlers = useRef({ move: (_e: PointerEvent) => {}, up: (_e: PointerEvent) => {}, cancel: () => {} })
  const listeners = useRef({
    move: (e: PointerEvent) => handlers.current.move(e),
    up: (e: PointerEvent) => handlers.current.up(e),
    cancel: () => handlers.current.cancel(),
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
    setGhost(null)
    setLivePiece(null)
  }

  const begin = (x: number, y: number) => {
    const p = press.current
    if (!p) return
    p.started = true
    document.addEventListener('touchmove', listeners.block, { passive: false })
    document.body.classList.add('is-dragging-tile')
    if (p.kind === 'shelf') setGhost({ id: p.id, x, y, over: overAt(x, y) })
  }

  /* Where a moved or resized sample is now, from the start and the pointer. */
  const rectFor = (p: Press, x: number, y: number): Rect => {
    const f = p.floor!
    const dx = ((x - p.sx) / f.width) * 100
    const dy = ((y - p.sy) / f.height) * 100
    const s = p.start!
    if (p.kind === 'move') return fit({ ...s, x: s.x + dx, y: s.y + dy })
    let { x: rx, y: ry, w, h } = s
    const hd = p.handle!
    if (hd.includes('e')) w = clamp(s.w + dx, 8, 100 - s.x)
    if (hd.includes('s')) h = clamp(s.h + dy, 8, 100 - s.y)
    if (hd.includes('w')) { const nx = clamp(s.x + dx, 0, s.x + s.w - 8); w = s.w + (s.x - nx); rx = nx }
    if (hd.includes('n')) { const ny = clamp(s.y + dy, 0, s.y + s.h - 8); h = s.h + (s.y - ny); ry = ny }
    return { x: rx, y: ry, w, h }
  }

  function onMove(e: PointerEvent) {
    const p = press.current
    if (!p) return
    const far = Math.hypot(e.clientX - p.sx, e.clientY - p.sy)
    if (!p.started) {
      if (p.touch && !p.armed) { if (far > 10) endPress(); return }
      if (far > 5) begin(e.clientX, e.clientY)
      else return
    }
    if (p.kind === 'shelf') { setGhost({ id: p.id, x: e.clientX, y: e.clientY, over: overAt(e.clientX, e.clientY) }); return }
    setLivePiece({
      id: p.id,
      rect: rectFor(p, e.clientX, e.clientY),
      overShelf: p.kind === 'move' && overAt(e.clientX, e.clientY) === 'shelf',
    })
  }

  function onUp(e: PointerEvent) {
    const p = press.current
    if (!p) return
    if (!p.started) {
      /* A tap. */
      if (p.kind === 'shelf') toggleTile(p.id)
      else { setSelectedId(p.id); setDetailId(p.id) }
    } else if (p.kind === 'shelf') {
      if (overAt(e.clientX, e.clientY) === 'tray') {
        const pt = toFloor(e.clientX, e.clientY)
        place(p.id, pt ?? undefined)
      }
    } else if (p.kind === 'move' && overAt(e.clientX, e.clientY) === 'shelf') {
      takeOff(p.id)
    } else {
      const r = rectFor(p, e.clientX, e.clientY)
      const cur = layout.at[p.id]
      if (cur && (Math.abs(r.x - cur.x) + Math.abs(r.y - cur.y) + Math.abs(r.w - cur.w) + Math.abs(r.h - cur.h)) > 0.2) {
        setPiece(p.id, { ...r, size: cur.size })
      }
      setSelectedId(p.id)
    }
    endPress()
  }
  function onCancel() { endPress() }
  handlers.current = { move: onMove, up: onUp, cancel: onCancel }

  const pressStart = (e: React.PointerEvent, id: string, kind: Press['kind'], handle?: Handle) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (readOnly) { if (kind !== 'shelf') setSelectedId(id); return }
    e.stopPropagation()
    const touch = e.pointerType !== 'mouse'
    const p: Press = {
      kind, id, handle, sx: e.clientX, sy: e.clientY, touch,
      /* The tray does not scroll, so a sample moves at once; the shelf does,
         so a tile on it waits for a short hold. */
      armed: !touch || kind !== 'shelf', started: false, timer: 0,
      start: layout.at[id], floor: floorRef.current?.getBoundingClientRect(),
    }
    if (touch && kind === 'shelf') {
      p.timer = window.setTimeout(() => {
        if (press.current !== p) return
        p.armed = true
        navigator.vibrate?.(8)
        begin(p.sx, p.sy)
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

  /* Free Style, on the client's own room: optional, and the AI imagines the
     room when there is none. */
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

  /* Kept mockups from this visit (Free Style). */
  const [results, setResults] = useState<Render[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const togglePick = (id: string) =>
    setPicked((p) => { const next = new Set(p); if (next.has(id)) next.delete(id); else next.add(id); return next })
  /* Mockups this board sent to TTMockup (Moodboard). */
  const [sent, setSent] = useState<{ id: string; name: string }[]>([])

  /*
    A FREE STYLE BOARD IS KEPT BEFORE THE AI RUNS.

    A rendered mockup has to be able to say which board made it, and to open
    that board again for editing — so the board is saved (as a 'freestyle'
    design, which the catalogue filters out of Moodboards) and its id travels
    with the render. Saving again updates the same board rather than leaving a
    trail of copies behind every regenerate.
  */
  async function keepBoard(): Promise<string | null> {
    if (mode !== 'freestyle' || tiles.length === 0) return savedId
    const res = await saveMoodboard({
      id: savedId ?? undefined,
      kind: 'freestyle',
      name: boardName,
      items: toItems(liveLayout()),
    })
    /* A board that will not save is not worth blocking the mockup for — the
       picture is what the client is waiting on. It simply has no board to
       reopen. */
    if (!res.ok) return savedId
    setSavedId(res.data.id)
    setDirty(false)
    return res.data.id
  }

  /* Say why the AI cannot run instead of greying the button out. */
  async function tryAi() {
    if (!signedIn) { push('AI mockups need an account — sign in first.'); openAccountSheet(); return }
    if (!ai?.configured) {
      push(isAdmin
        ? `AI mockups are not connected yet. ${ai?.problem ?? 'Add GEMINI_API_KEY or OPENAI_API_KEY to backend/.env.'}`
        : 'AI mockups are not connected yet — ask an admin to connect them.')
      return
    }
    if (tiles.length === 0) { push('Put a few tiles on the tray first — the AI builds the room from them.'); return }
    setBusy('Saving the board…')
    await keepBoard()
    setBusy(null)
    setAiOpen(true)
  }

  function approved(result: Approved) {
    setAiOpen(false)
    if (result.destination === 'rendered') {
      setResults((r) => [...r, result.render])
      setPicked((p) => new Set(p).add(result.render.id))
      push(result.showroomRoomId
        ? 'Saved to Rendered Mockups — its 360° room for TT Virtual Showroom is being made'
        : 'Saved to Rendered Mockups')
    } else {
      const made = repository.getRoom(result.mockupId)
      setSent((s) => [...s, { id: result.mockupId, name: made?.name ?? 'Mockup' }])
      push(result.showroomRoomId
        ? 'Saved to TTMockup — its 360° room for TT Virtual Showroom is being made'
        : 'Saved to TTMockup')
    }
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
  const boardName = name.trim() || (mode === 'freestyle' ? (room ? 'My room' : 'Free Style board') : '')
  /* Only the tiles still in the catalogue go into what is saved and shared. */
  const liveLayout = (): Layout => ({ ids: tiles.map((t) => t.id), at: layout.at })

  async function save() {
    if (!name.trim()) { push('Give the moodboard a name first.'); return }
    if (tiles.length === 0) { push('Put at least one tile on the tray.'); return }
    let reason: string | undefined
    if (savedId) {
      const answer = await askReason({
        verb: 'edit', what: name.trim(), confirm: 'Save moodboard',
        quick: ['Added a matching tile', 'Swapped a tile', 'Rearranged the tray', 'Renamed it'],
      })
      if (!answer) return
      reason = answer
    }
    setBusy('Saving…')
    const res = await saveMoodboard({ id: savedId ?? undefined, name: name.trim(), items: toItems(liveLayout()), reason })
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
    const sections = [boardSection(boardName || 'Moodboard', tiles.map((t) => t.id), savedId ?? undefined, toItems(liveLayout()))]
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

  /*
    The stage is ONE PAGE SCROLLED SIDEWAYS, so a panel that opens past the
    right edge would otherwise appear where nobody is looking. Each one brings
    itself into view as it opens.
  */
  const detailCol = useRef<HTMLElement>(null)
  const aiCol = useRef<HTMLElement>(null)
  const renderCol = useRef<HTMLElement>(null)
  const bring = (el: HTMLElement | null) =>
    el?.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' })
  useEffect(() => { if (detailId) bring(detailCol.current) }, [detailId])
  useEffect(() => { if (aiOpen) bring(aiCol.current) }, [aiOpen])
  useEffect(() => { if (results.length + sent.length > 0) bring(renderCol.current) }, [results.length, sent.length])

  /* ------------------------------------------------------ header actions */
  const made = results.length + sent.length
  const actions = readOnly ? (
    <button className="bb2__act bb2__act--primary" onClick={share}><ShareGlyph /> Share</button>
  ) : (
    <>
      {mode === 'freestyle' && (
        <button className={`bb2__act bb2__roombtn ${room ? 'is-set' : ''}`} onClick={() => roomInput.current?.click()}
          disabled={Boolean(busy)}>
          {room ? <img src={room.url} alt="" /> : <PictureGlyph />}
          {busy === 'Uploading the room photo…' ? 'Uploading…' : room ? 'Room photo' : 'Add room photo'}
        </button>
      )}
      {made > 0 && (
        <button className="bb2__act" onClick={() => bring(renderCol.current)}>Mockups <em>{made}</em></button>
      )}
      {mode === 'moodboard' && (
        <button className="bb2__act" onClick={() => (tiles.length ? setAddOpen(true) : push('Put some tiles on the tray first.'))}>
          <PictureGlyph /> Add mockup
        </button>
      )}
      <button className={`bb2__act ${mode === 'moodboard' ? '' : 'bb2__act--primary'}`} onClick={() => void tryAi()}
        disabled={busy === 'Saving the board…'}>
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

  const ghostTile = ghost ? repository.getProduct(ghost.id) : null

  /* The format each tile is laid in on THIS board — what the owner set in the
     size box, or the catalogue's own. The AI draws these, not the catalogue's. */
  const boardSizes = useMemo(
    () => Object.fromEntries(tiles.map((t) => [t.id, layout.at[t.id]?.size || t.size])),
    [tiles, layout],
  )

  return (
    <div className={`bb2 bb2--${mode} ${readOnly ? 'is-readonly' : ''}`}>
      <ModuleHeader title={title} kicker="TT Moodboards" onBack={onBack} backLabel={backLabel} plain actions={actions} />
      <input ref={roomInput} type="file" accept="image/jpeg,image/png,image/webp" hidden name="iva-room-photo"
        onChange={(e) => { void chooseRoom(e.target.files?.[0]); e.target.value = '' }} />

      <div className="bb2__stage">
        {/* ------------------------------------------------ the shelves */}
        {!readOnly && (
          <Shelf chosen={tileIds} version={version} onPress={(e, id) => pressStart(e, id, 'shelf')}
            isTarget={Boolean(livePiece?.overShelf)}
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
                  placeholder={mode === 'moodboard' ? 'Name this moodboard' : room ? 'Name this room (optional)' : 'Name this board (optional)'}
                  aria-label="Board name"
                />
                <PencilGlyph />
              </label>
            )}
            <span className="bb2__count">{tiles.length} tile{tiles.length === 1 ? '' : 's'} selected</span>
          </header>

          <div className="bb2__traybox">
            <div className={`bb2__tray ${ghost?.over === 'tray' ? 'is-target' : ''}`}
              onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('bb2__trayin')) setCropping(false) }}>
              <img className="bb2__trayart" src={trayArt} alt="" draggable={false} />
              <div className="bb2__trayin" ref={floorRef}>
                {tiles.map((t, i) => {
                  const saved = layout.at[t.id] ?? { ...presetRect(i, tiles.length), size: t.size }
                  const moving = livePiece?.id === t.id
                  const r = moving ? livePiece!.rect : saved
                  const isSel = selectedId === t.id
                  return (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      className={`bb2__piece ${isSel ? 'is-selected' : ''} ${moving ? 'is-moving' : ''} ${moving && livePiece!.overShelf ? 'is-leaving' : ''} ${isSel && cropping ? 'is-cropping' : ''}`}
                      style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}
                      onPointerDown={(e) => pressStart(e, t.id, 'move')}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(t.id) } }}
                      aria-label={`${t.name} — ${surfaceFor(i)}, ${feet(saved.size)}`}
                      aria-pressed={isSel}
                    >
                      <span className="bb2__pieceface"><TileImage product={t} /></span>
                      <span className="bb2__chip">
                        <b>{i + 1}</b>
                        <span><strong>{surfaceFor(i)}</strong><em>{feet(saved.size)}</em></span>
                      </span>
                      {isSel && cropping && !readOnly && HANDLES.map((hd) => (
                        <span key={hd} className={`bb2__handle bb2__handle--${hd}`}
                          onPointerDown={(e) => pressStart(e, t.id, 'resize', hd)} aria-hidden />
                      ))}
                    </div>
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
              <button onClick={() => commit(arrange(tileIds, layout.at, sizeOf))} disabled={tiles.length === 0 || isStandard(layout)}>
                <i><ArrangeGlyph /></i><span>Arrange</span>
              </button>
              <button onClick={() => { if (tiles.length) commit({ ids: [], at: {} }) }} disabled={tiles.length === 0}>
                <i><TrashGlyph /></i><span>Clear</span>
              </button>
            </div>
          )}
        </section>

        {/* ------------------------- the tiles on the board, as round faces */}
        <aside className="bb2__col bb2__rail" aria-label="Tiles on this board">
          <h2 className="bb2__coltitle">Tiles used</h2>
          <div className="bb2__railscroll scroll">
            {tiles.map((t, i) => (
              <button
                key={t.id}
                className={`bb2__dot ${detailId === t.id ? 'is-open' : ''}`}
                onClick={() => openDetail(t.id)}
                aria-expanded={detailId === t.id}
                aria-label={`${t.name}, ${surfaceFor(i)} — see its details`}
              >
                <span className="bb2__dotface"><TileImage product={t} /><b>{i + 1}</b></span>
                <span className="bb2__dottext">
                  <strong>{t.name}</strong>
                  <em>{t.size.replace(/x/i, '×')}</em>
                </span>
              </button>
            ))}
            {tiles.length === 0 && (
              <p className="bb2__selnone">
                {readOnly ? 'This board is empty.' : 'Tiles you put on the tray show here. Tap one for everything about it.'}
              </p>
            )}
          </div>
        </aside>

        {/* ------------------------------- what the tapped round face opens */}
        {detailTile && (
          <aside className="bb2__col bb2__detail" ref={detailCol} aria-label={`About ${detailTile.name}`}>
            <header className="bb2__detailhead">
              <h2 className="bb2__coltitle">Tile details</h2>
              <button className="bb2__panelclose" onClick={() => setDetailId(null)} aria-label="Close tile details">×</button>
            </header>
            <div className="bb2__detailscroll scroll">
              <SelectedTile
                key={detailTile.id}
                tile={detailTile}
                index={detailAt}
                count={tiles.length}
                piece={layout.at[detailTile.id] ?? { ...presetRect(detailAt, tiles.length), size: detailTile.size }}
                readOnly={readOnly}
                cropping={cropping}
                onCrop={() => setCropping((c) => !c)}
                onSize={(size) => setSize(detailTile.id, size)}
                onMove={(by) => move(detailTile.id, by)}
                onRemove={() => takeOff(detailTile.id)}
                onMore={() => openProduct(detailTile.id, 'ttmoodboards')}
              />
            </div>
          </aside>
        )}

        {/* --------------------------- describe the room, beside the tile */}
        {aiOpen && (
          <AiMockupPanel
            panelRef={aiCol}
            source={mode}
            tiles={tiles}
            sizes={boardSizes}
            roomImageKey={room?.key}
            roomPreview={room?.url}
            boardId={savedId}
            boardName={boardName}
            onClose={() => setAiOpen(false)}
            onApproved={approved}
          />
        )}

        {/* ------------------------------------ the mockups this board made */}
        {made > 0 && (
          <aside className="bb2__col bb2__render" ref={renderCol} aria-label="Mockups from this board">
            <header className="bb2__detailhead">
              <h2 className="bb2__coltitle">Mockup</h2>
              <span className="bb2__count">{made}</span>
            </header>
            <div className="bb2__renderscroll scroll">
              {results.map((r) => (
                <figure key={r.id} className={`bb2__result ${picked.has(r.id) ? 'is-picked' : ''}`}>
                  <img src={assetUrl(r.imageKey, 'card')} alt={r.name} />
                  <figcaption>
                    <em>{r.placements.map((pl) => `${pl.surface}: ${repository.getProduct(pl.productId)?.name ?? '—'}`).join(' · ')}</em>
                    <label>
                      <input type="checkbox" name={`share-${r.id}`} checked={picked.has(r.id)} onChange={() => togglePick(r.id)} />
                      <span>{picked.has(r.id) ? 'In the share' : 'Add to the share'}</span>
                    </label>
                    <button className="bb2__danger" onClick={() => void removeResult(r)}>Delete</button>
                  </figcaption>
                </figure>
              ))}
              {sent.map((m) => (
                <button key={m.id} className="bb2__sentrow" onClick={() => navigate(`/mockup?m=${m.id}`)}>
                  <strong>{m.name}</strong><em>In TTMockup — open</em>
                </button>
              ))}
            </div>
            {results.length > 0 && (
              <footer className="bb2__renderfoot">
                <button className="bb2__act bb2__act--primary" onClick={share}>
                  <ShareGlyph /> Share {picked.size > 0 ? `board + ${picked.size}` : 'the board'}
                </button>
                <button className="bb2__textbtn" onClick={() => navigate('/deco/rendered')}>All Rendered Mockups</button>
              </footer>
            )}
          </aside>
        )}
      </div>

      {/* The tile following the finger. */}
      {ghost && ghostTile && (
        <div className="bb2__ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden>
          <TileImage product={ghostTile} />
        </div>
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

/* ================================================================ shelves */

const FAMILY_ORDER = ['White', 'Cream', 'Beige', 'Grey', 'Brown', 'Black', 'Green', 'Blue']
const plural = (c: string) => (/s$/i.test(c) ? c : `${c}s`)

function Shelf({ chosen, version, onPress, onKey, isTarget }: {
  chosen: string[]
  version: number
  onPress: (e: React.PointerEvent, id: string) => void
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
                        onPointerDown={(e) => onPress(e, p.id)}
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

type Unit = 'mm' | 'cm' | 'ft'
const TO_MM: Record<Unit, number> = { mm: 1, cm: 10, ft: 304.8 }

function SelectedTile({ tile, index, count, piece, readOnly, cropping, onCrop, onSize, onMove, onRemove, onMore }: {
  tile: Product
  index: number
  count: number
  piece: Piece
  readOnly: boolean
  cropping: boolean
  onCrop: () => void
  onSize: (size: string) => void
  onMove: (by: number) => void
  onRemove: () => void
  onMore: () => void
}) {
  const collection = repository.getCollection(tile.collectionId)?.name ?? '—'
  const formats = [...new Set([tile.size, ...(tile.sizes ?? [])])].filter((s) => parseSize(s))

  /*
    The size box: what the sample stands for, in the unit the owner thinks in.

    EXACT, not rounded to a friendly step. It used to show 800 mm as 2.5 ft (it
    is 2.62), and worse, pressing Apply on that number wrote 762 mm back — the
    tile changed size by being looked at. Two rules now: the field shows the
    real value, and a dimension the owner did not touch keeps its exact
    millimetres however it was displayed.
  */
  const [unit, setUnit] = useState<Unit>('ft')
  const show = (mm: number) => {
    const v = mm / TO_MM[unit]
    if (unit === 'mm') return String(Math.round(v))
    return String(Math.round(v * (unit === 'cm' ? 10 : 100)) / (unit === 'cm' ? 10 : 100))
  }
  const current = parseSize(piece.size) ?? parseSize(tile.size) ?? [600, 600]
  const [w, setW] = useState(() => show(current[0]))
  const [h, setH] = useState(() => show(current[1]))
  /* What the fields said when they were last filled in from the real size. */
  const filled = useRef({ w: show(current[0]), h: show(current[1]) })
  useEffect(() => {
    const nw = show(current[0])
    const nh = show(current[1])
    filled.current = { w: nw, h: nh }
    setW(nw)
    setH(nh)
  }, [piece.size, unit])

  function apply(e: React.FormEvent) {
    e.preventDefault()
    const a = w === filled.current.w ? current[0] : Number(w) * TO_MM[unit]
    const b = h === filled.current.h ? current[1] : Number(h) * TO_MM[unit]
    if (!(a > 0 && b > 0)) return
    const next = `${Math.round(a)}x${Math.round(b)}`
    if (next !== piece.size) onSize(next)
  }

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

      {/* ---- the sample on the tray: its size, and a crop ---- */}
      {!readOnly && (
        <section className="bb2__sizebox" aria-label="Size on the board">
          <div className="bb2__sizehead">
            <h4>Tile size</h4>
            <button className={`bb2__cropbtn ${cropping ? 'is-on' : ''}`} onClick={onCrop} aria-pressed={cropping}>
              <CropGlyph /> {cropping ? 'Done' : 'Crop'}
            </button>
          </div>
          {formats.length > 0 && (
            <div className="bb2__formats">
              {formats.map((f) => (
                <button key={f} className={piece.size === f ? 'is-on' : ''} onClick={() => onSize(f)}>
                  {f.replace(/x/i, ' × ')}
                </button>
              ))}
            </div>
          )}
          <form className="bb2__sizeform" onSubmit={apply}>
            <input name="sample-width" inputMode="decimal" autoComplete="off" value={w}
              onChange={(e) => setW(e.target.value)} aria-label="Width" />
            <span aria-hidden>×</span>
            <input name="sample-height" inputMode="decimal" autoComplete="off" value={h}
              onChange={(e) => setH(e.target.value)} aria-label="Height" />
            <select name="sample-unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="Unit">
              <option value="ft">ft</option>
              <option value="cm">cm</option>
              <option value="mm">mm</option>
            </select>
            <button type="submit">Apply</button>
          </form>
          <p className="bb2__exact">
            Exactly <b>{millimetres(piece.size)}</b>
            <span> · {feet(piece.size)}</span>
          </p>
          <p className="bb2__sizenote">
            {cropping ? 'Drag the handles on the tray to crop the sample; drag the sample to move it.' : 'The sample takes this size’s shape. Drag it on the tray to move it.'}
          </p>
        </section>
      )}

      <dl className="bb2__spec">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {tile.description && <p className="bb2__seldesc">{tile.description}</p>}
      <button className="bb2__more" onClick={onMore}>More details <ArrowGlyph dir={1} /></button>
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
function ArrangeGlyph() { return <svg viewBox="0 0 24 24" width="21" height="21" {...G}><rect x="4" y="4" width="7" height="10" rx="1" /><rect x="13" y="4" width="7" height="6" rx="1" /><rect x="13" y="12" width="7" height="8" rx="1" /><rect x="4" y="16" width="7" height="4" rx="1" /></svg> }
function CropGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M6.5 3v13.5H20" /><path d="M3 6.5h13.5V20" /></svg> }
function PencilGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M4 20l1-4.2L15.8 5a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19z" /><path d="M14 6.8l3.2 3.2" /></svg> }
function SlidersGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg> }
function TickGlyph() { return <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
function ChevronGlyph({ open }: { open: boolean }) { return <svg viewBox="0 0 24 24" width="15" height="15" {...G}><path d={open ? 'M6 15l6-6 6 6' : 'M9 5l7 7-7 7'} /></svg> }
function ArrowGlyph({ dir }: { dir: 1 | -1 }) { return <svg viewBox="0 0 24 24" width="16" height="16" {...G}><path d={dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} /></svg> }
