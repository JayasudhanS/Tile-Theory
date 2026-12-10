import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { api, apiUpload, withReason } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { repository, refreshCatalogue } from '../../data/repository'
import { useToastStore } from '../../store/useToastStore'
import { TileImage, assetUrl } from '../../components/TileImage'
import { useDialogFocus } from './useDialogFocus'
import { AdminHead } from './AdminPage'
import { AVAILABILITY_LABEL, type Availability, type Collection, type Product } from '../../data/types'
import './AdminTiles.css'

/*
  TILES — one place to add a tile, change anything about it, and give it a photo.

  It replaces two screens that edited the same thing from different ends:
  "Products" could add and publish a tile but never change one or show its
  photo, and "Photography" could upload a photo but not correct a name, a
  collection or a finish. Fixing "Salina White is in the wrong collection"
  meant knowing that neither screen could do it.

  ── HOW IT STAYS SIMPLE ────────────────────────────────────────────────────

  · The grid is the catalogue as it looks: photo, name, code. A tile with no
    photo says so on its face and has "Add photo" right under it — one tap,
    no form — and a photographed one offers "Add more", because a tile is
    rarely photographed once.
  · Tap a tile and ONE editor opens with everything: its photographs, details,
    category, price, whether it shows in the showroom. FIELDS are saved on
    Save, so there is no half-applied state to wonder about; PHOTOGRAPHS save
    as they are added, because a file is not a field and holding a dozen until
    the button is pressed risks losing the lot to one failure.
  · New tiles use the same editor. Photographs chosen before the tile exists
    queue and upload the moment it does.
  · The texture and the room shot are optional and folded away, so they never
    sit beside the photographs looking like two more things that must be done.
*/

type AdminProduct = Product & {
  imageKey: string | null
  textureKey: string | null
  applicationKey?: string | null
}

interface Facets {
  brand: string[]; category: string[]
  type: string[]; finish: string[]
  colour: string[]; size: string[]; thickness: string[]
}

/*
  Offered where a catalogue has not settled on its own wording yet. They are
  suggestions, not a fixed list — the showroom decides how it classifies its
  tiles, and anything typed here becomes a suggestion for the next tile.
*/
const CATEGORY_HINTS = ['Floor & wall', 'Floor only', 'Wall only', 'Outdoor', 'Facade']

type View = 'all' | 'nophoto' | 'draft'
type Slot = 'image' | 'texture' | 'application'

const PAGE = 48
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/tiff'

const SLOT_KEY: Record<Slot, 'imageKey' | 'textureKey' | 'applicationKey'> = {
  image: 'imageKey', texture: 'textureKey', application: 'applicationKey',
}
const SLOT_LABEL: Record<Slot, string> = {
  image: 'Photo', texture: 'Texture', application: 'Room shot',
}

/* Upload a file and attach it to one of a tile's slots. Returns an error to
   show, or null. */
async function uploadAndAttach(productId: string, slot: Slot, file: File): Promise<string | null> {
  const kind = slot === 'image' ? 'product' : slot
  const up = await apiUpload<{ storageKey: string }>(`/api/assets/${kind}`, file, { timeoutMs: 300_000 })
  if (!up.ok) return up.error
  const att = await api(`/api/assets/attach/products/${productId}/${slot}`, {
    method: 'PUT', body: { storageKey: up.data.storageKey },
  })
  return att.ok ? null : att.error
}

/*
  Put photographs on a tile: the first fills the face if it is still empty, the
  rest join the gallery in the order they were chosen.

  Shared by the grid card and the editor, so dropping three photographs on a
  card behaves exactly like adding three inside it. `done` counts only files
  that landed, so a failure halfway through a batch can be reported precisely
  instead of losing the rest.
*/
async function attachPhotos(productId: string, files: File[], hasFace: boolean) {
  let face = hasFace
  let done = 0
  let faceKey: string | null = null
  const added: { id: string; storageKey: string }[] = []

  for (const file of files) {
    const up = await apiUpload<{ storageKey: string }>('/api/assets/product', file, { timeoutMs: 300_000 })
    if (!up.ok) return { problem: up.error, added, done, faceKey }

    if (!face) {
      const att = await api(`/api/assets/attach/products/${productId}/image`, {
        method: 'PUT', body: { storageKey: up.data.storageKey },
      })
      if (!att.ok) return { problem: att.error, added, done, faceKey }
      face = true
      faceKey = up.data.storageKey
    } else {
      const res = await api<{ id: string; storageKey: string }>(
        `/api/admin/products/${productId}/images`,
        { method: 'POST', body: { storageKey: up.data.storageKey } },
      )
      if (!res.ok) return { problem: res.error, added, done, faceKey }
      added.push({ id: res.data.id, storageKey: res.data.storageKey })
    }
    done++
  }
  return { problem: null as string | null, added, done, faceKey }
}

async function detachSlot(productId: string, slot: Slot): Promise<string | null> {
  const res = await api(`/api/assets/attach/products/${productId}/${slot}`, {
    method: 'PUT', body: { storageKey: null },
  })
  return res.ok ? null : res.error
}

/* ================================================================== screen */

export function AdminTiles() {
  const push = useToastStore((s) => s.push)
  const [tiles, setTiles] = useState<AdminProduct[] | null>(null)
  const [offline, setOffline] = useState(false)
  const [facets, setFacets] = useState<Facets | null>(null)
  const [collections, setCollections] = useState<Collection[]>(() => repository.allCollections())

  const [view, setView] = useState<View>('all')
  const [collection, setCollection] = useState('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [p, f] = await Promise.all([
      api<AdminProduct[]>('/api/admin/products'),
      api<Facets>('/api/admin/facets'),
    ])
    setOffline(!p.ok && p.offline)
    setTiles(p.ok ? p.data : [])
    if (f.ok) setFacets(f.data)
    setCollections(repository.allCollections())
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { setLimit(PAGE) }, [view, collection, query])

  const collectionName = useMemo(() => {
    const names = new Map(collections.map((c) => [c.id, c.name]))
    return (id: string) => names.get(id) ?? 'No collection'
  }, [collections])

  /* After any change the showroom's own catalogue has to catch up as well, or
     iPanel keeps showing the old tile until a reload. */
  const refresh = async () => {
    await refreshCatalogue()
    await load()
  }

  /* Several at once, because a tile is usually photographed more than once and
     the card is where an admin is standing when the folder is open. */
  async function quickPhoto(tile: AdminProduct, files: File[]) {
    if (files.length === 0) return
    setBusyId(tile.id)
    const { problem, done } = await attachPhotos(tile.id, files, Boolean(tile.imageKey))
    setBusyId(null)
    if (done > 0) await refresh()
    if (problem) { push(problem); return }
    push(done === 1 ? `Photo added to ${tile.name}` : `${done} photos added to ${tile.name}`)
  }

  const all = tiles ?? []
  const q = query.trim().toLowerCase()
  const inScope = all.filter((t) =>
    (collection === 'all' || t.collectionId === collection)
    && (!q || `${t.name} ${t.code} ${t.colour} ${t.finish} ${t.type}`.toLowerCase().includes(q)))

  const matches = (t: AdminProduct, v: View) =>
    v === 'all' ? true : v === 'nophoto' ? !t.imageKey : t.status === 'draft'
  const shown = inScope.filter((t) => matches(t, view))
  const countOf = (v: View) => inScope.filter((t) => matches(t, v)).length

  const withPhoto = all.filter((t) => t.imageKey).length
  const drafts = all.filter((t) => t.status === 'draft').length

  return (
    <div className="ascr tiles">
      <AdminHead
        kicker="Catalogue"
        title="Tiles"
        lede="Add a tile, change its details and give it a photo — all from here. Tap any tile to edit it."
        feeds={{ label: 'Product Portfolio', to: '/panel', says: 'and every module that shows a tile' }}
        tally={[
          { label: 'Tiles', value: all.length },
          { label: 'With photo', value: withPhoto, of: all.length },
          { label: 'Hidden', value: drafts },
        ]}
      />

      {/* ------------------------------------------------------ the one bar */}
      <div className="tiles__bar">
        <button className="tiles__add" onClick={() => setEditing('new')} disabled={!facets}>
          <PlusGlyph /> Add tile
        </button>

        <label className="tiles__search">
          <SearchGlyph />
          <input autoComplete="off"
            name="tile-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, code, colour…"
            aria-label="Search tiles"
          />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}
        </label>

        <div className="tiles__views" role="group" aria-label="Show which tiles">
          {([['all', 'All'], ['nophoto', 'Needs photo'], ['draft', 'Hidden']] as const).map(([v, label]) => (
            <button
              key={v}
              className={view === v ? 'is-on' : ''}
              onClick={() => setView(v)}
              aria-pressed={view === v}
            >
              {label} <em>{countOf(v)}</em>
            </button>
          ))}
        </div>

        <select autoComplete="off"
          className="tiles__coll"
          name="tile-collection"
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
          aria-label="Filter by collection"
        >
          <option value="all">All collections</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {/* ------------------------------------------------------- the grid */}
      {tiles === null ? (
        <div className="tiles__grid">
          {Array.from({ length: 8 }, (_, i) => <span key={i} className="tcard tcard--ghost" />)}
        </div>
      ) : offline ? (
        <p className="ascr__empty">Cannot reach the Tile Theory server, so the tiles cannot be edited right now.</p>
      ) : shown.length === 0 ? (
        <div className="tiles__empty">
          <strong>{q ? `No tile matches “${query}”` : view === 'nophoto' ? 'Every tile here has a photo' : 'Nothing to show'}</strong>
          {(q || view !== 'all' || collection !== 'all') && (
            <button onClick={() => { setQuery(''); setView('all'); setCollection('all') }}>Show every tile</button>
          )}
        </div>
      ) : (
        <div className="tiles__grid">
          {shown.slice(0, limit).map((t) => (
            <TileCard
              key={t.id}
              tile={t}
              collectionName={collectionName(t.collectionId)}
              busy={busyId === t.id}
              onOpen={() => setEditing(t)}
              onPhoto={(files) => quickPhoto(t, files)}
            />
          ))}
        </div>
      )}

      {shown.length > limit && (
        <button className="tiles__more" onClick={() => setLimit((n) => n + PAGE)}>
          Show more · {shown.length - limit} left
        </button>
      )}

      {editing && facets && (
        <TileEditor
          key={editing === 'new' ? 'new' : editing.id}
          tile={editing === 'new' ? null : editing}
          facets={facets}
          collections={collections}
          onClose={() => setEditing(null)}
          onDone={async (message) => {
            setEditing(null)
            await refresh()
            push(message)
          }}
          onCollectionAdded={async () => {
            await refreshCatalogue()
            setCollections(repository.allCollections())
          }}
        />
      )}
    </div>
  )
}

/* ==================================================================== card */

function TileCard({ tile, collectionName, busy, onOpen, onPhoto }: {
  tile: AdminProduct
  collectionName: string
  busy: boolean
  onOpen: () => void
  onPhoto: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  return (
    <article
      className={`tcard ${over ? 'is-over' : ''} ${busy ? 'is-busy' : ''} ${tile.status === 'draft' ? 'is-hidden' : ''}`}
      /* Dropping files anywhere on the card is the fastest way to photograph a
         catalogue: drag a tile's whole folder across at once. */
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault(); setOver(false)
        onPhoto([...(e.dataTransfer.files ?? [])])
      }}
    >
      <input ref={input} type="file" accept={IMAGE_TYPES} multiple hidden name="tile-photo"
        onChange={(e) => { onPhoto([...(e.target.files ?? [])]); e.target.value = '' }} />

      <button className="tcard__open" onClick={onOpen} aria-label={`Edit ${tile.name}`}>
        <span className="tcard__face">
          {tile.imageKey
            ? <img src={assetUrl(tile.imageKey, 'card')} alt="" loading="lazy" />
            : <TileImage product={tile} />}
          {tile.status === 'draft' && <span className="tcard__tag tcard__tag--hidden">Hidden</span>}
          {!tile.imageKey && <span className="tcard__tag">No photo</span>}
          {busy && <span className="tcard__busy">Adding photos…</span>}
        </span>
        <span className="tcard__meta">
          <strong>{tile.name}</strong>
          <em>{tile.code} · {collectionName}</em>
        </span>
      </button>

      <div className="tcard__acts">
        {/* A photographed tile can still take more: one face rarely tells a
            client what a patterned tile does across a floor. */}
        <button
          className={tile.imageKey ? 'tcard__more' : 'tcard__photo'}
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          <CameraGlyph /> {tile.imageKey ? 'Add more' : 'Add photo'}
        </button>
        <button className="tcard__edit" onClick={onOpen}>Edit</button>
      </div>
    </article>
  )
}

/* ================================================================== editor */

function TileEditor({ tile, facets, collections, onClose, onDone, onCollectionAdded }: {
  tile: AdminProduct | null
  facets: Facets
  collections: Collection[]
  onClose: () => void
  onDone: (message: string) => void | Promise<void>
  onCollectionAdded: () => Promise<void>
}) {
  /* Once a new tile has been created its id is kept, so a second Save after a
     failed photo upload edits that tile instead of creating a duplicate. */
  const [savedId, setSavedId] = useState<string | null>(tile?.id ?? null)
  const isNew = tile === null

  const [form, setForm] = useState(() => ({
    name: tile?.name ?? '',
    code: tile?.code ?? '',
    collectionId: tile?.collectionId ?? collections[0]?.id ?? '',
    /* The house brand unless this showroom sells under another one. */
    brand: tile?.brand ?? 'Varmora',
    category: tile?.category ?? '',
    pattern: tile?.pattern ?? '',
    /* What the photograph shows: one tile, or several tiles already laid. */
    faceShows: (tile?.faceShows ?? 'single') as 'single' | 'laid',
    /* Every format it is made in, the tile's own included. */
    sizes: tile?.sizes?.length ? tile.sizes : (tile ? [tile.size] : []),
    /* And every face, on the same reasoning. */
    finishes: tile?.finishes?.length ? tile.finishes : (tile?.finish ? [tile.finish] : []),
    type: tile?.type ?? '',
    finish: tile?.finish ?? '',
    colour: tile?.colour ?? '',
    size: tile?.size ?? '',
    thickness: tile?.thickness ?? '',
    description: tile?.description ?? '',
    price: tile?.price != null ? String(tile.price) : '',
    priceUnit: tile?.priceUnit ?? 'sqft',
    availability: (tile?.availability ?? '') as Availability,
    availabilityNote: tile?.availabilityNote ?? '',
    visible: tile ? tile.status === 'published' : true,
  }))
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  /* Chosen files wait here until Save. 'remove' detaches on Save. */
  const [pending, setPending] = useState<Partial<Record<Slot, File | 'remove'>>>({})
  const previews = useMemo(() => {
    const out: Partial<Record<Slot, string>> = {}
    for (const [slot, value] of Object.entries(pending) as [Slot, File | 'remove'][]) {
      if (value instanceof File) out[slot] = URL.createObjectURL(value)
    }
    return out
  }, [pending])
  useEffect(() => () => { Object.values(previews).forEach((u) => u && URL.revokeObjectURL(u)) }, [previews])

  const imageFor = (slot: Slot): string | null => {
    const p = pending[slot]
    if (p === 'remove') return null
    if (p instanceof File) return previews[slot] ?? null
    const key = tile?.[SLOT_KEY[slot]]
    return key ? assetUrl(key, 'card') : null
  }

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /*
    A TILE'S PHOTOGRAPHS — as many as it has.

    One strip, not a single slot with a folded-away "more images" drawer: a
    tile is photographed several times (the face, the variation, a corner), and
    the admin was being offered one square and no obvious way to add a second.

    The FIRST photograph is the tile's face — `imageKey`, what the card and
    the PDFs use. The rest are gallery rows the portfolio stacks. Removing the first promotes the next, so a tile that still has
    photographs never shows a generated face on the wall.

    Photographs save on the spot rather than on Save: a file is not a field
    being edited, and holding a dozen until the button is pressed risks losing
    the lot to one failure. A tile that does not exist yet has nowhere to put
    them, so they queue until it does — and the note under the strip says which
    of the two is happening.
  */
  const [mainKey, setMainKey] = useState<string | null>(tile?.imageKey ?? null)
  const [gallery, setGallery] = useState<{ id: string; storageKey: string }[]>([])
  const [queued, setQueued] = useState<File[]>([])
  const photoInput = useRef<HTMLInputElement>(null)

  const queuedUrls = useMemo(() => queued.map((f) => URL.createObjectURL(f)), [queued])
  useEffect(() => () => { queuedUrls.forEach((u) => URL.revokeObjectURL(u)) }, [queuedUrls])

  useEffect(() => {
    if (!savedId) { setGallery([]); return }
    let live = true
    void api<{ id: string; storageKey: string }[]>(`/api/admin/products/${savedId}/images`)
      .then((res) => { if (live && res.ok) setGallery(res.data) })
    return () => { live = false }
  }, [savedId])

  /* The shared rule, plus the one thing only the editor knows: which
     photograph is now on the face. */
  async function uploadPhotos(productId: string, files: File[], hasFace: boolean) {
    const result = await attachPhotos(productId, files, hasFace)
    if (result.faceKey) setMainKey(result.faceKey)
    return result
  }

  async function addPhotos(files: FileList | null) {
    const chosen = files ? [...files] : []
    if (chosen.length === 0) return
    if (!savedId) { setQueued((q) => [...q, ...chosen]); return }

    setBusy(true); setError(null)
    const { problem, added } = await uploadPhotos(savedId, chosen, Boolean(mainKey))
    if (added.length > 0) setGallery((g) => [...g, ...added])
    setBusy(false)
    if (problem) { setError(problem); return }
    await refreshCatalogue()
  }

  /* Taking the face off promotes the next photograph into it. A tile with
     photographs left should never fall back to the generated face. */
  async function removeMainPhoto() {
    if (!savedId || !mainKey) return
    const reason = await askReason({
      verb: 'remove', what: `the main photo of ${form.name}`, confirm: 'Remove photo', danger: true,
    })
    if (!reason) return
    setBusy(true); setError(null)
    const next = gallery[0]
    const problem = await withReason(reason, async () => {
      const att = await api(`/api/assets/attach/products/${savedId}/image`, {
        method: 'PUT', body: { storageKey: next ? next.storageKey : null },
      })
      if (!att.ok) return att.error
      if (next) {
        /* The promoted photo leaves the gallery; that is a move, not a loss. */
        const del = await api(`/api/admin/products/${savedId}/images/${next.id}`, { method: 'DELETE' })
        if (!del.ok) return del.error
        setGallery((g) => g.slice(1))
      }
      return null
    })
    if (problem) { setError(problem); setBusy(false); return }
    setMainKey(next ? next.storageKey : null)
    setBusy(false)
    await refreshCatalogue()
  }

  async function removeGalleryPhoto(imageId: string) {
    if (!savedId) return
    const reason = await askReason({
      verb: 'remove', what: `this photo of ${form.name}`, confirm: 'Remove photo', danger: true,
    })
    if (!reason) return
    setBusy(true)
    const res = await api(`/api/admin/products/${savedId}/images/${imageId}`, { method: 'DELETE', reason })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    setGallery((g) => g.filter((x) => x.id !== imageId))
    await refreshCatalogue()
  }

  const photoCount = (mainKey ? 1 : 0) + gallery.length + queued.length

  /*
    FORMATS AND FACES, AS CHIPS.

    The tile's own size and its own finish are always among them and cannot be
    taken off — a tile is made in the format and the face it IS. Everything
    else is another way the same body is sold, which is exactly what a client
    asking "does this come in matt?" wants to know.
  */
  const [sizeDraft, setSizeDraft] = useState('')
  const [finishDraft, setFinishDraft] = useState('')
  const tidySize = (v: string) => v.trim().replace(/\s*[xX×]\s*/g, 'x')
  const addSize = () => {
    const value = tidySize(sizeDraft)
    if (!value) return
    setForm((f) => (f.sizes.includes(value) ? f : { ...f, sizes: [...f.sizes, value] }))
    setSizeDraft('')
  }
  const addFinish = () => {
    const value = finishDraft.trim()
    if (!value) return
    setForm((f) => (f.finishes.some((x) => x.toLowerCase() === value.toLowerCase())
      ? f
      : { ...f, finishes: [...f.finishes, value] }))
    setFinishDraft('')
  }

  /* ---- a new collection, without leaving the form ---- */
  /* With no collection at all yet, the form opens straight on naming one. */
  const [addingCollection, setAddingCollection] = useState(collections.length === 0)
  const [newCollection, setNewCollection] = useState('')
  const [collectionBusy, setCollectionBusy] = useState(false)

  async function addCollection() {
    const name = newCollection.trim()
    if (!name) return
    setCollectionBusy(true)
    const res = await api<{ id: string }>('/api/admin/collections', { method: 'POST', body: { name } })
    setCollectionBusy(false)
    if (!res.ok) { setError(res.error); return }
    await onCollectionAdded()
    set('collectionId', res.data.id)
    setAddingCollection(false)
    setNewCollection('')
  }

  /*
    ---- delete: the tile AND everything built on it ----

    Deleting a tile deletes every TTMockup mockup, TT Virtual Showroom room,
    rendered mockup, moodboard and Free Style board that has it (the server's
    repo/productCascade.ts). So the confirmation lists exactly what goes,
    before anything does — and offers hiding the tile as the gentle way out.
  */
  type Usage = {
    catalogues: number; videos: number; total: number
    mockups: { name: string }[]; showroomRooms: { name: string }[]; renders: { name: string }[]
    moodboards: { name: string; number: number | null }[]; freestyle: { name: string }[]
  }
  const [confirming, setConfirming] = useState<null | { goes: string[] }>(null)

  async function askDelete() {
    if (!savedId) return
    const res = await api<Usage>(`/api/admin/products/${savedId}/references`)
    if (!res.ok) { setError(res.error); return }
    const r = res.data
    const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
    const names = (list: { name: string }[]) => list.slice(0, 4).map((x) => `“${x.name}”`).join(', ') + (list.length > 4 ? '…' : '')
    const goes = [
      r.mockups.length && `${n(r.mockups.length, 'TTMockup mockup')} — ${names(r.mockups)}`,
      r.showroomRooms.length && `${n(r.showroomRooms.length, 'TT Virtual Showroom room')} — ${names(r.showroomRooms)}`,
      r.renders.length && `${n(r.renders.length, 'rendered mockup')} — ${names(r.renders)}`,
      r.moodboards.length && `${n(r.moodboards.length, 'moodboard')} — ${r.moodboards.slice(0, 4)
        .map((b) => `“${b.number ? `TT-MB-${String(b.number).padStart(3, '0')} · ` : ''}${b.name}”`).join(', ')}${r.moodboards.length > 4 ? '…' : ''}`,
      r.freestyle.length && `${n(r.freestyle.length, 'Free Style board')} — ${names(r.freestyle)}`,
      (r.catalogues || r.videos) ? `its place in ${[r.catalogues && n(r.catalogues, 'brochure'), r.videos && n(r.videos, 'video')].filter(Boolean).join(' and ')}` : '',
    ].filter((x): x is string => Boolean(x))
    setConfirming({ goes })
  }

  async function doDelete() {
    if (!savedId) return
    const reason = await askReason({
      verb: 'delete', what: form.name, confirm: 'Delete for good', danger: true,
      detail: 'This cannot be undone. Everything built on this tile goes with it.',
    })
    if (!reason) return
    setBusy(true)
    const res = await api(`/api/admin/products/${savedId}`, { method: 'DELETE', reason })
    setBusy(false)
    if (!res.ok) { setError(res.error); setConfirming(null); return }
    await onDone(`${form.name} deleted`)
  }

  async function hideInstead() {
    if (!savedId) return
    const reason = await askReason({ verb: 'hide', what: form.name, confirm: 'Hide from showroom' })
    if (!reason) return
    setBusy(true)
    const res = await api(`/api/admin/products/${savedId}/unpublish`, { method: 'POST', reason })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    await onDone(`${form.name} is hidden from the showroom`)
  }

  /* ---- save: details first, then files ---- */
  const bodyOf = (f: typeof form) => {
    const price = f.price.trim() === '' ? null : Number(f.price)
    return {
      name: f.name, code: f.code, collectionId: f.collectionId,
      brand: f.brand, category: f.category, pattern: f.pattern, faceShows: f.faceShows,
      sizes: f.sizes, finishes: f.finishes,
      type: f.type, finish: f.finish, colour: f.colour,
      size: f.size, thickness: f.thickness, description: f.description,
      price: price === null ? null : Math.round(price),
      priceUnit: f.priceUnit,
      availability: f.availability,
      availabilityNote: f.availability ? f.availabilityNote.trim() : '',
      status: f.visible ? 'published' : 'draft',
    }
  }
  /* What was last saved, so an unchanged tile is not re-saved — and nobody is
     asked why they are "editing" a tile they only added a texture to. */
  const savedBody = useRef(JSON.stringify(bodyOf(form)))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    /* A tile lives in a collection: say so plainly instead of letting the server refuse it. */
    if (!form.collectionId || !collections.some((c) => c.id === form.collectionId)) {
      setError('Choose a collection for this tile, or add a new one with “+ New collection…”.')
      if (collections.length === 0) setAddingCollection(true)
      return
    }

    const price = form.price.trim() === '' ? null : Number(form.price)
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      setError('Price has to be a number — or leave it empty for “price on request”.')
      return
    }

    const body = bodyOf(form)
    const detailsChanged = !savedId || JSON.stringify(body) !== savedBody.current
    /* Filling an empty slot is adding; replacing or clearing one is a change. */
    const slotChanged = (['texture', 'application'] as Slot[]).some((slot) =>
      pending[slot] === 'remove' || (pending[slot] instanceof File && tile?.[SLOT_KEY[slot]]))

    let reason: string | null = null
    if (savedId && (detailsChanged || slotChanged)) {
      reason = await askReason({ verb: 'edit', what: form.name || 'this tile', confirm: 'Save changes' })
      if (!reason) return
    }
    await withReason(reason ?? '', () => saveWith(body, detailsChanged))
  }

  async function saveWith(body: ReturnType<typeof bodyOf>, detailsChanged: boolean) {
    setBusy(true)
    const res = !detailsChanged && savedId
      ? { ok: true as const, data: { id: savedId } }
      : savedId
        ? await api<AdminProduct>(`/api/admin/products/${savedId}`, { method: 'PATCH', body })
        : await api<AdminProduct>('/api/admin/products', { method: 'POST', body })
    if (!res.ok) { setBusy(false); setError(res.error); return }
    savedBody.current = JSON.stringify(body)

    const id = res.data.id
    setSavedId(id)

    /* The photographs chosen before this tile existed. */
    if (queued.length > 0) {
      const { problem, added, done } = await uploadPhotos(id, queued, Boolean(mainKey))
      if (added.length > 0) setGallery((g) => [...g, ...added])
      setQueued((q) => q.slice(done))
      if (problem) {
        setBusy(false)
        setError(`The tile was saved, but a photograph did not upload: ${problem}`)
        return
      }
    }

    const failed: string[] = []
    const stillPending: Partial<Record<Slot, File | 'remove'>> = {}
    for (const slot of ['texture', 'application'] as Slot[]) {
      const p = pending[slot]
      if (p === undefined) continue
      const problem = p === 'remove' ? await detachSlot(id, slot) : await uploadAndAttach(id, slot, p)
      if (problem) { failed.push(`${SLOT_LABEL[slot]} — ${problem}`); stillPending[slot] = p }
    }
    setPending(stillPending)
    setBusy(false)

    if (failed.length > 0) {
      setError(`The details were saved, but: ${failed.join(' · ')}`)
      return
    }
    await onDone(isNew ? `${form.name} added` : `${form.name} saved`)
  }

  /* Focus in, Tab kept inside, Escape to close (not while a save is running). */
  const card = useRef<HTMLElement>(null)
  useDialogFocus(card, () => { if (!busy) onClose() })

  const extrasSet = Boolean(imageFor('texture') || imageFor('application'))

  return (
    <>
      <div className="ted__scrim" onClick={() => { if (!busy) onClose() }} />
      <aside className="ted" ref={card} role="dialog" aria-modal="true" tabIndex={-1}
        aria-label={isNew ? 'Add a tile' : `Edit ${tile?.name}`}>
        <form onSubmit={save}>
          <header className="ted__head">
            <div>
              <span className="ted__kicker">{isNew ? 'New tile' : tile?.code}</span>
              <h2>{isNew ? 'Add a tile' : tile?.name}</h2>
            </div>
            <button type="button" className="ted__close" onClick={onClose} disabled={busy} aria-label="Close">
              <CloseGlyph />
            </button>
          </header>

          <div className="ted__body scroll">
            {/* -------------------------------------------------- photos */}
            <section className="ted__sect">
              <h3>
                Photos
                {photoCount > 0 && <em>{photoCount} · the first is the tile's face</em>}
              </h3>

              <div className="ted__photos">
                {mainKey && (
                  <figure className="ted__photo is-face">
                    <img src={assetUrl(mainKey, 'card')} alt="" />
                    <figcaption>On the card</figcaption>
                    <button type="button" onClick={removeMainPhoto} disabled={busy}
                      aria-label="Remove this photograph">×</button>
                  </figure>
                )}

                {gallery.map((g) => (
                  <figure className="ted__photo" key={g.id}>
                    <img src={assetUrl(g.storageKey, 'card')} alt="" />
                    <button type="button" onClick={() => removeGalleryPhoto(g.id)} disabled={busy}
                      aria-label="Remove this photograph">×</button>
                  </figure>
                ))}

                {queued.map((file, i) => (
                  <figure className="ted__photo is-queued" key={`${file.name}-${i}`}>
                    <img src={queuedUrls[i]} alt="" />
                    <figcaption>On save</figcaption>
                    <button type="button" disabled={busy}
                      onClick={() => setQueued((q) => q.filter((_, at) => at !== i))}
                      aria-label="Remove this photograph">×</button>
                  </figure>
                ))}

                <button type="button" className="ted__addphoto" disabled={busy}
                  onClick={() => photoInput.current?.click()}>
                  <b aria-hidden>+</b>
                  <em>{photoCount === 0 ? 'Add photos' : 'Add more'}</em>
                </button>
                <input ref={photoInput} type="file" accept={IMAGE_TYPES} multiple hidden name="tile-photos"
                  onChange={(e) => { void addPhotos(e.target.files); e.target.value = '' }} />
              </div>

              <p className="ted__note">
                The first is the tile's face — on its card and in the PDFs. The rest
                stack in the portfolio to show how it lays.
                Square, 1600px or larger.{' '}
                {savedId
                  ? 'Each one saves as soon as you add it.'
                  : 'They upload as soon as you add the tile.'}
              </p>
            </section>

            {/* ------------------------------------------------- details */}
            <section className="ted__sect">
              <h3>Details</h3>
              <div className="ted__row">
                <Field label="Name">
                  <input autoComplete="off" name="tile-name" value={form.name} onChange={(e) => set('name', e.target.value)}
                    placeholder="Salina White" required autoFocus={isNew} />
                </Field>
                <Field label="Code" narrow>
                  <input autoComplete="off" name="tile-code" value={form.code} onChange={(e) => set('code', e.target.value)}
                    placeholder="TE-001" required />
                </Field>
              </div>

              <Field label="Brand">
                <input autoComplete="off" name="tile-brand" list="ted-brands"
                  value={form.brand} onChange={(e) => set('brand', e.target.value)}
                  placeholder="Varmora" required />
                <datalist id="ted-brands">
                  {facets.brand.map((b) => <option key={b} value={b} />)}
                </datalist>
              </Field>

              <Field label="Collection">
                {addingCollection ? (
                  <div className="ted__inline">
                    <input autoComplete="off"
                      name="new-collection"
                      value={newCollection}
                      onChange={(e) => setNewCollection(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCollection() } }}
                      placeholder="Name of the new collection"
                      autoFocus
                    />
                    <button type="button" onClick={addCollection} disabled={!newCollection.trim() || collectionBusy}>
                      {collectionBusy ? 'Adding…' : 'Add'}
                    </button>
                    {collections.length > 0 && (
                      <button type="button" className="ted__ghost" onClick={() => setAddingCollection(false)}>Cancel</button>
                    )}
                  </div>
                ) : (
                  <select autoComplete="off"
                    name="tile-collection"
                    value={form.collectionId}
                    onChange={(e) => {
                      if (e.target.value === '__new') setAddingCollection(true)
                      else set('collectionId', e.target.value)
                    }}
                    required
                  >
                    {/* A real empty choice, so picking "+ New collection…" is always a change. */}
                    <option value="" disabled>Choose a collection…</option>
                    {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value="__new">+ New collection…</option>
                  </select>
                )}
              </Field>
            </section>

            {/* --------------------------------- where it goes, how it lays */}
            <section className="ted__sect">
              <h3>Category <em>where this tile may be laid</em></h3>
              <div className="ted__row">
                <Field label="Category">
                  <input autoComplete="off" name="tile-category" list="ted-categories"
                    value={form.category} onChange={(e) => set('category', e.target.value)}
                    placeholder="Floor & wall" />
                  <datalist id="ted-categories">
                    {[...new Set([...facets.category, ...CATEGORY_HINTS])].map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Pattern" narrow>
                  <select autoComplete="off" name="tile-pattern" value={form.pattern}
                    onChange={(e) => set('pattern', e.target.value)}>
                    <option value="">Not tagged</option>
                    <option value="endless">Endless</option>
                    <option value="random">Random</option>
                  </select>
                </Field>
                <Field label="The photo shows" narrow>
                  <select autoComplete="off" name="tile-face-shows" value={form.faceShows}
                    onChange={(e) => set('faceShows', e.target.value as 'single' | 'laid')}>
                    <option value="single">One tile</option>
                    <option value="laid">Several tiles, laid</option>
                  </select>
                </Field>
              </div>
              <p className="ted__note">
                Shown in the Product Portfolio exactly as written here. <b>Endless</b> means
                the face runs on across tiles; <b>Random</b> means each tile differs.
              </p>
              <p className="ted__note">
                <b>The photo shows</b> tells the AI how to lay it. <b>One tile</b>: the whole picture is a
                single tile at the size above — even if a pattern of diamonds or squares is printed on
                it. <b>Several tiles, laid</b>: the picture is a sheet or a wall of small tiles (a mosaic,
                hexagons), and each one in it is a tile of that size.
              </p>
            </section>

            {/* ----------------------------------------------- the facets */}
            <section className="ted__sect">
              <h3>Specification <em>pick one or type a new value</em></h3>
              <div className="ted__grid">
                <Suggest label="Type" value={form.type} options={facets.type} onChange={(v) => set('type', v)} placeholder="Tile" />
                <Suggest label="Finish" value={form.finish} options={facets.finish} onChange={(v) => set('finish', v)} placeholder="Matt" />
                <Suggest label="Colour" value={form.colour} options={facets.colour} onChange={(v) => set('colour', v)} placeholder="White" />
                <Suggest label="Size (mm)" value={form.size} options={facets.size} onChange={(v) => set('size', v)} placeholder="600x1200" />
                <Suggest label="Thickness" value={form.thickness} options={facets.thickness} onChange={(v) => set('thickness', v)} placeholder="9mm" />
              </div>

              {/* A tile is rarely sold in one format or one face, and a
                  separate product per variant is not how a showroom talks
                  about it. */}
              <Field label="Also available in — sizes">
                <div className="ted__sizes">
                  {form.sizes.map((s) => {
                    const own = tidySize(s) === tidySize(form.size)
                    return (
                      <span key={s} className={`ted__sizechip ${own ? 'is-own' : ''}`}>
                        {s.replace('x', ' × ')}
                        {own ? <em>this tile</em> : (
                          <button type="button" aria-label={`Remove ${s}`}
                            onClick={() => setForm((f) => ({ ...f, sizes: f.sizes.filter((x) => x !== s) }))}>
                            ×
                          </button>
                        )}
                      </span>
                    )
                  })}
                  <span className="ted__sizeadd">
                    <input autoComplete="off" name="tile-size-add" value={sizeDraft}
                      onChange={(e) => setSizeDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSize() } }}
                      placeholder="800x2400" />
                    <button type="button" onClick={addSize} disabled={!sizeDraft.trim()}>Add</button>
                  </span>
                </div>
              </Field>

              <Field label="Also available in — finishes">
                <div className="ted__sizes">
                  {form.finishes.map((s) => {
                    const own = s.toLowerCase() === form.finish.trim().toLowerCase()
                    return (
                      <span key={s} className={`ted__sizechip ${own ? 'is-own' : ''}`}>
                        {s}
                        {own ? <em>this tile</em> : (
                          <button type="button" aria-label={`Remove ${s}`}
                            onClick={() => setForm((f) => ({ ...f, finishes: f.finishes.filter((x) => x !== s) }))}>
                            ×
                          </button>
                        )}
                      </span>
                    )
                  })}
                  <span className="ted__sizeadd">
                    <input autoComplete="off" name="tile-finish-add" list="ted-finishes" value={finishDraft}
                      onChange={(e) => setFinishDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFinish() } }}
                      placeholder="Glossy" />
                    {/* The faces this showroom already sells, so nobody spells
                        "Lappato" three ways across the catalogue. */}
                    <datalist id="ted-finishes">
                      {facets.finish.map((f) => <option key={f} value={f} />)}
                    </datalist>
                    <button type="button" onClick={addFinish} disabled={!finishDraft.trim()}>Add</button>
                  </span>
                </div>
              </Field>
            </section>

            {/* ---------------------------------------------- price, text */}
            <section className="ted__sect">
              <h3>Price and description</h3>
              <div className="ted__row">
                <Field label="Price (₹)">
                  <input autoComplete="off" name="tile-price" inputMode="numeric" value={form.price}
                    onChange={(e) => set('price', e.target.value)} placeholder="Leave empty for on request" />
                </Field>
                <Field label="Per" narrow>
                  <select autoComplete="off" name="tile-price-unit" value={form.priceUnit}
                    onChange={(e) => set('priceUnit', e.target.value as typeof form.priceUnit)}>
                    <option value="sqft">sq ft</option>
                    <option value="sqm">sq m</option>
                    <option value="panel">panel</option>
                  </select>
                </Field>
              </div>
              <Field label="Description">
                <textarea autoComplete="off" name="tile-description" value={form.description} rows={3}
                  onChange={(e) => set('description', e.target.value)}
                  placeholder="How this tile reads in a room, and where it suits." />
              </Field>
            </section>

            {/* ------------------------------------------- availability */}
            <section className="ted__sect">
              <h3>Availability <em>what clients see in the Product Portfolio</em></h3>
              <div className="ted__avail" role="radiogroup" aria-label="Availability">
                {(['', 'in-stock', 'low-stock', 'out-of-stock', 'made-to-order'] as Availability[]).map((a) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={form.availability === a}
                    key={a || 'unset'}
                    className={`ted__availopt ted__availopt--${a || 'unset'} ${form.availability === a ? 'is-on' : ''}`}
                    onClick={() => set('availability', a)}
                  >
                    {a ? AVAILABILITY_LABEL[a] : 'Not set'}
                  </button>
                ))}
              </div>
              {form.availability && (
                <Field label="Note for clients (optional)">
                  <input autoComplete="off" name="tile-availability-note" maxLength={120}
                    value={form.availabilityNote}
                    onChange={(e) => set('availabilityNote', e.target.value)}
                    placeholder={form.availability === 'out-of-stock' ? 'Next batch 10 Oct' : 'About 40 boxes'} />
                </Field>
              )}
            </section>

            {/* --------------------------------------------- visibility */}
            <section className="ted__sect">
              <label className="ted__switch">
                <input type="checkbox" name="tile-visible" checked={form.visible}
                  onChange={(e) => set('visible', e.target.checked)} />
                <span className="ted__track" aria-hidden><i /></span>
                <span className="ted__switchtext">
                  <strong>Show in the showroom</strong>
                  <em>{form.visible ? 'Clients can see this tile' : 'Hidden — only visible here'}</em>
                </span>
              </label>
            </section>

            {/* ------------------------------------------ optional extras */}
            <details className="ted__extras" open={extrasSet}>
              <summary>More images <em>optional</em></summary>
              <div className="ted__extrarows">
                <ImagePick
                  src={imageFor('texture')}
                  pending={pending.texture instanceof File}
                  emptyTitle="Texture"
                  emptyNote="Only for large slabs — a crop that repeats without a visible join"
                  onPick={(f) => setPending((p) => ({ ...p, texture: f }))}
                  onRemove={() => setPending((p) => ({ ...p, texture: tile?.textureKey ? 'remove' : undefined }))}
                />
                <ImagePick
                  src={imageFor('application')}
                  pending={pending.application instanceof File}
                  emptyTitle="Room shot"
                  emptyNote="The tile installed in a space — shown in the portfolio under In a room"
                  onPick={(f) => setPending((p) => ({ ...p, application: f }))}
                  onRemove={() => setPending((p) => ({ ...p, application: tile?.applicationKey ? 'remove' : undefined }))}
                />
              </div>
            </details>

            {error && <p className="ted__error" role="alert">{error}</p>}

            {confirming && (
              <div className="ted__confirm" role="alert">
                {confirming.goes.length > 0 ? (
                  <>
                    <p>
                      <strong>Deleting {form.name} also deletes everything built on it:</strong>
                    </p>
                    <ul className="ted__goes">
                      {confirming.goes.map((g) => <li key={g}>{g}</li>)}
                    </ul>
                    <p>This cannot be undone. Hiding the tile instead keeps all of it and takes the tile off the showroom.</p>
                    <div>
                      <button type="button" className="ted__dangerfill" onClick={doDelete} disabled={busy}>Delete all of it</button>
                      <button type="button" onClick={hideInstead} disabled={busy}>Hide instead</button>
                      <button type="button" className="ted__ghost" onClick={() => setConfirming(null)}>Keep it</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p><strong>Delete {form.name} for good?</strong> This cannot be undone.</p>
                    <div>
                      <button type="button" className="ted__dangerfill" onClick={doDelete} disabled={busy}>Delete</button>
                      <button type="button" className="ted__ghost" onClick={() => setConfirming(null)}>Keep it</button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <footer className="ted__foot">
            {savedId && !confirming && (
              <button type="button" className="ted__delete" onClick={askDelete} disabled={busy}>Delete</button>
            )}
            <span className="ted__spacer" />
            <button type="button" className="ted__ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="ted__save" disabled={busy}>
              {busy ? 'Saving…' : savedId ? 'Save changes' : 'Add tile'}
            </button>
          </footer>
        </form>
      </aside>
    </>
  )
}

/* ============================================================== pieces */

function ImagePick({ src, big, pending, emptyTitle, filledTitle, emptyNote, onPick, onRemove }: {
  src: string | null
  big?: boolean
  /** Chosen but not uploaded yet — it goes up when Save is pressed. */
  pending?: boolean
  emptyTitle: string
  filledTitle?: string
  emptyNote: string
  onPick: (f: File) => void
  onRemove: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  return (
    <div
      className={`ipick ${big ? 'ipick--big' : ''} ${src ? 'is-filled' : ''} ${over ? 'is-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onPick(f) }}
    >
      <input ref={input} type="file" accept={IMAGE_TYPES} hidden name="tile-image"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = '' }} />

      <button type="button" className="ipick__face" onClick={() => input.current?.click()}>
        {src ? <img src={src} alt="" /> : <CameraGlyph />}
      </button>

      <div className="ipick__text">
        <strong>{src ? (filledTitle ?? emptyTitle) : emptyTitle}</strong>
        {pending
          ? <span className="ipick__pending">New file chosen — it is uploaded when you save</span>
          : <span>{emptyNote}</span>}
        <div className="ipick__acts">
          <button type="button" onClick={() => input.current?.click()}>{src ? 'Replace' : 'Choose file'}</button>
          {src && <button type="button" className="ted__ghost" onClick={onRemove}>Remove</button>}
        </div>
      </div>
    </div>
  )
}

function Field({ label, narrow, children }: { label: string; narrow?: boolean; children: React.ReactNode }) {
  return (
    <label className={`ted__field ${narrow ? 'ted__field--narrow' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

/*
  An existing value or a new one. Offering what the catalogue already uses
  matters: iPanel's filters build themselves from these values, so "matte"
  typed beside an existing "Matt" would split one finish into two chips.
*/
function Suggest({ label, value, options, onChange, placeholder }: {
  label: string; value: string; options: string[]; onChange: (v: string) => void; placeholder: string
}) {
  const id = `ted-${label.toLowerCase().replace(/[^a-z]/g, '')}`
  return (
    <label className="ted__field">
      <span>{label}</span>
      <input autoComplete="off" list={id} name={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} required />
      <datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist>
    </label>
  )
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function PlusGlyph() { return <svg viewBox="0 0 24 24" width="16" height="16" {...G}><path d="M12 5v14M5 12h14" /></svg> }
function SearchGlyph() { return <svg viewBox="0 0 24 24" width="16" height="16" {...G}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function CloseGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M6 6l12 12M18 6L6 18" /></svg> }
function CameraGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...G}>
      <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10H4z" />
      <circle cx="12" cy="13.2" r="3.4" />
    </svg>
  )
}
