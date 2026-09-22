import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, apiUpload, withReason } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { refreshCatalogue } from '../../data/repository'
import { useToastStore } from '../../store/useToastStore'
import { assetUrl } from '../../components/TileImage'
import { RoomCategoryIcon } from '../../components/RoomCategoryIcon'
import { AdminHead } from './AdminPage'
import { ProductPicker } from './ProductPicker'
import './AdminTiles.css'
import './AdminMockups.css'

/*
  TTMOCKUP — the mockups a client browses, and the "+" that adds one.

  A mockup is the picture, a name, a category (Living room, Bathroom,
  Kitchen…), a description, and the tiles used in it — picked from the Product
  Portfolio. TTMockup's Details shows the description and those tiles, and
  "More details" opens the Portfolio on exactly them.

  ── HOW IT STAYS SIMPLE ────────────────────────────────────────────────────

  · The first card is "+". It opens one editor with all of that, and
    Add mockup saves the words and uploads the picture in one go. Dropping a
    picture on the "+" opens the editor with it already in place.
  · Tap any mockup to change it, replace its picture, or delete it.
  · The categories along the top are the ones already in use, so filing a new
    mockup is a tap rather than a spelling.

  ── WHAT IS NOT HERE ───────────────────────────────────────────────────────

  Surfaces. This page used to ask for a mask per surface and the tile each
  surface opened with, so a tile could be laid into the photograph. The owner
  asked for that to go completely. The 360° panorama is an optional extra with
  its own page, linked at the bottom.
*/

type Mockup = {
  id: string
  name: string
  category: string
  description: string
  renderKey: string | null
  panoKey: string | null
  productIds: string[]
}

/*
  Offered alongside the categories already in use. Suggestions, not a list:
  anything typed becomes a category, and a spelling that differs only in case
  is filed under the one that exists (the server does that).
*/
const CATEGORY_HINTS = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial']

const PICTURE_TYPES = 'image/jpeg,image/png,image/webp,image/tiff'

/*
  The server's size rule, checked before the upload so a picture that is too
  small is refused in a moment rather than after a slow upload. The server
  stays the authority; a format the browser cannot decode (TIFF) is left for
  it to judge.
*/
async function pictureProblem(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return `${file.name} is not a picture.`
  try {
    const bitmap = await createImageBitmap(file)
    const { width, height } = bitmap
    bitmap.close()
    if (Math.max(width, height) < 1600) {
      return `This picture is ${width}×${height}. A mockup needs at least 1600px on its longer side, or it goes soft on an iPad.`
    }
  } catch {
    /* Undecodable here — the server decides. */
  }
  return null
}

/* ================================================================== screen */

export function AdminMockups() {
  const navigate = useNavigate()
  const push = useToastStore((s) => s.push)
  const [mockups, setMockups] = useState<Mockup[] | null>(null)
  const [offline, setOffline] = useState(false)
  const [category, setCategory] = useState('all')
  const [editing, setEditing] = useState<{ mockup: Mockup | null; file?: File } | null>(null)
  const [over, setOver] = useState(false)

  const load = useCallback(async () => {
    const res = await api<{ rooms: Mockup[] }>('/api/assets/targets')
    setOffline(!res.ok && res.offline)
    setMockups(res.ok ? res.data.rooms : [])
  }, [])

  useEffect(() => { void load() }, [load])

  const all = mockups ?? []
  const categories = useMemo(() => [...new Set(all.map((m) => m.category))].sort((a, b) => a.localeCompare(b)), [all])
  const shown = all.filter((m) => category === 'all' || m.category === category)
  const pictured = all.filter((m) => m.renderKey).length

  /* A category that no longer has any mockups falls back to All. */
  useEffect(() => {
    if (category !== 'all' && !categories.includes(category)) setCategory('all')
  }, [categories, category])

  return (
    <div className="ascr mocks">
      <AdminHead
        kicker="Showroom"
        title="TTMockup"
        lede={<>
          Each mockup is <strong>one picture of a finished room</strong>. Tap <strong>+</strong> to
          add one — the picture, a name, a category, a description and the tiles used in it.
          <strong>Details</strong> in TTMockup shows the description and the tiles.
        </>}
        feeds={{ label: 'TTMockup', to: '/mockup', says: 'where a client browses mockups by category' }}
        tally={[
          { label: 'Mockups', value: all.length },
          { label: 'With a picture', value: pictured, of: all.length },
          { label: 'Categories', value: categories.length },
        ]}
      />

      {categories.length > 1 && (
        <div className="mocks__cats" role="group" aria-label="Show which mockups">
          <button className={category === 'all' ? 'is-on' : ''} onClick={() => setCategory('all')}
            aria-pressed={category === 'all'}>
            All <em>{all.length}</em>
          </button>
          {categories.map((c) => (
            <button key={c} className={category === c ? 'is-on' : ''} onClick={() => setCategory(c)}
              aria-pressed={category === c}>
              <span className="mocks__caticon" aria-hidden><RoomCategoryIcon name={c} /></span>
              {c} <em>{all.filter((m) => m.category === c).length}</em>
            </button>
          ))}
        </div>
      )}

      {mockups === null ? (
        <div className="mocks__grid">
          {[0, 1, 2, 3].map((i) => <span key={i} className="mcard mcard--ghost" />)}
        </div>
      ) : offline ? (
        <p className="ascr__empty">Cannot reach the Tile Theory server, so mockups cannot be added or changed right now.</p>
      ) : (
        <div className="mocks__grid">
          {/* ---- the + ---- */}
          <button
            className={`mocks__add ${over ? 'is-over' : ''}`}
            onClick={() => setEditing({ mockup: null })}
            onDragOver={(e) => { e.preventDefault(); setOver(true) }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault(); setOver(false)
              const file = e.dataTransfer.files?.[0]
              setEditing({ mockup: null, file })
            }}
          >
            <span className="mocks__plus" aria-hidden>+</span>
            <strong>Add a mockup</strong>
            <em>Picture, name, category, description, tiles</em>
          </button>

          {shown.map((m) => (
            <MockupCard key={m.id} mockup={m} onOpen={() => setEditing({ mockup: m })} />
          ))}
        </div>
      )}

      <p className="mocks__foot">
        A 360° view is optional. To add one to a mockup, use{' '}
        <button onClick={() => navigate('/admin/panoramas')}>360° panoramas</button>.
      </p>

      {editing && (
        <MockupEditor
          key={editing.mockup?.id ?? 'new'}
          mockup={editing.mockup}
          initialFile={editing.file}
          categories={categories}
          onClose={() => setEditing(null)}
          onDone={async (message) => {
            setEditing(null)
            await refreshCatalogue()
            await load()
            push(message)
          }}
        />
      )}
    </div>
  )
}

/* ==================================================================== card */

function MockupCard({ mockup, onOpen }: { mockup: Mockup; onOpen: () => void }) {
  return (
    <button className={`mcard ${mockup.renderKey ? '' : 'is-bare'}`} onClick={onOpen} aria-label={`Edit ${mockup.name}`}>
      <span className="mcard__pic">
        {mockup.renderKey ? (
          <img src={assetUrl(mockup.renderKey, 'card')} alt="" loading="lazy" />
        ) : (
          <span className="mcard__nopic">
            <CameraGlyph />
            <b>No picture yet</b>
            <em>Not shown in TTMockup until it has one</em>
          </span>
        )}
        <span className="mcard__cat">{mockup.category}</span>
        {mockup.panoKey && <span className="mcard__pano">360°</span>}
      </span>
      <span className="mcard__meta">
        <strong>{mockup.name}</strong>
        <em className={mockup.description ? '' : 'is-empty'}>
          {mockup.description || 'No description yet'}
        </em>
        <small className={mockup.productIds.length ? '' : 'is-empty'}>
          {mockup.productIds.length === 0
            ? 'No tiles listed'
            : `${mockup.productIds.length} tile${mockup.productIds.length === 1 ? '' : 's'} used`}
        </small>
      </span>
    </button>
  )
}

/* ================================================================== editor */

function MockupEditor({ mockup, initialFile, categories, onClose, onDone }: {
  mockup: Mockup | null
  initialFile?: File
  categories: string[]
  onClose: () => void
  onDone: (message: string) => void | Promise<void>
}) {
  /* Once a new mockup has been created its id is kept, so Save after a failed
     picture upload retries the picture instead of creating a second mockup. */
  const [savedId, setSavedId] = useState<string | null>(mockup?.id ?? null)
  const isNew = mockup === null

  const [form, setForm] = useState({
    name: mockup?.name ?? '',
    category: mockup?.category ?? '',
    description: mockup?.description ?? '',
    productIds: mockup?.productIds ?? [],
  })
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  /* The chosen picture waits here until Save. */
  const [file, setFile] = useState<File | null>(null)
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const [pictureKey, setPictureKey] = useState<string | null>(mockup?.renderKey ?? null)
  const picture = preview ?? (pictureKey ? assetUrl(pictureKey, 'card') : null)

  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /* What was last saved, so re-saving the same details does not ask "why?". */
  const savedBody = useRef(JSON.stringify({
    name: form.name, category: form.category, description: form.description, productIds: form.productIds,
  }))

  async function choose(chosen: File | undefined | null) {
    if (!chosen) return
    setError(null)
    const problem = await pictureProblem(chosen)
    if (problem) { setError(problem); return }
    setFile(chosen)
  }

  /* A picture dropped on the "+" arrives with the editor. */
  useEffect(() => { if (initialFile) void choose(initialFile) }, [initialFile])

  /* The categories in use first, then the usual ones not yet used. */
  const suggestions = useMemo(() => {
    const seen = new Set(categories.map((c) => c.toLowerCase()))
    return [...categories, ...CATEGORY_HINTS.filter((h) => !seen.has(h.toLowerCase()))]
  }, [categories])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!pictureKey && !file) {
      setError('Add the picture first — a mockup is its picture, and TTMockup has nothing to show without one.')
      return
    }

    const body = {
      name: form.name, category: form.category, description: form.description,
      productIds: form.productIds,
    }
    const detailsChanged = !savedId || JSON.stringify(body) !== savedBody.current
    /* A new picture over an old one is a change; the first picture is not. */
    const pictureChanged = Boolean(file && pictureKey)
    let reason = ''
    if (savedId && (detailsChanged || pictureChanged)) {
      const answer = await askReason({ verb: 'edit', what: form.name || 'this mockup', confirm: 'Save changes' })
      if (!answer) return
      reason = answer
    }
    await withReason(reason, () => saveWith(body, detailsChanged))
  }

  async function saveWith(body: { name: string; category: string; description: string; productIds: string[] }, detailsChanged: boolean) {
    setBusy(true)
    setStage('Saving…')
    const res = !detailsChanged && savedId
      ? { ok: true as const, data: { id: savedId } }
      : savedId
        ? await api<Mockup>(`/api/admin/rooms/${savedId}`, { method: 'PATCH', body })
        : await api<Mockup>('/api/admin/rooms', { method: 'POST', body })
    if (!res.ok) { setBusy(false); setStage(null); setError(res.error); return }
    savedBody.current = JSON.stringify(body)

    const id = res.data.id
    setSavedId(id)

    if (file) {
      setStage('Uploading the picture…')
      const up = await apiUpload<{ storageKey: string }>('/api/assets/room', file, { timeoutMs: 300_000 })
      const att = up.ok
        ? await api(`/api/assets/attach/rooms/${id}/render`, { method: 'PUT', body: { storageKey: up.data.storageKey } })
        : up
      if (!att.ok) {
        setBusy(false); setStage(null)
        setError(`${isNew ? 'The mockup was added' : 'The details were saved'}, but the picture did not upload: ${att.error} Press ${isNew ? 'Add mockup' : 'Save'} to try the picture again.`)
        return
      }
      if (up.ok) setPictureKey(up.data.storageKey)
      setFile(null)
    }

    setBusy(false); setStage(null)
    await onDone(isNew ? `${form.name.trim()} added to TTMockup` : `${form.name.trim()} saved`)
  }

  async function doDelete() {
    if (!savedId) return
    const reason = await askReason({
      verb: 'delete', what: form.name || 'this mockup', confirm: 'Delete for good', danger: true,
      detail: 'Its picture goes too, and it leaves TTMockup. This cannot be undone.',
    })
    if (!reason) return
    setBusy(true)
    const res = await api(`/api/admin/rooms/${savedId}`, { method: 'DELETE', reason })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    await onDone(`${form.name || 'The mockup'} deleted`)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  return (
    <>
      <div className="ted__scrim" onClick={() => { if (!busy) onClose() }} />
      <aside className="ted mked" role="dialog" aria-label={isNew ? 'Add a mockup' : `Edit ${mockup?.name}`}>
        <form onSubmit={save}>
          <header className="ted__head">
            <div>
              <span className="ted__kicker">{isNew ? 'New mockup' : mockup?.category}</span>
              <h2>{isNew ? 'Add a mockup' : mockup?.name}</h2>
            </div>
            <button type="button" className="ted__close" onClick={onClose} disabled={busy} aria-label="Close">
              <CloseGlyph />
            </button>
          </header>

          <div className="ted__body scroll">
            {/* ------------------------------------------------- picture */}
            <section className="ted__sect">
              <h3>Picture <em>what TTMockup shows</em></h3>
              <button
                type="button"
                className={`mked__pic ${picture ? 'is-filled' : ''} ${over ? 'is-over' : ''}`}
                onClick={() => input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true) }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); void choose(e.dataTransfer.files?.[0]) }}
                disabled={busy}
                aria-label={picture ? 'Replace the picture' : 'Add the mockup picture'}
              >
                {picture ? (
                  <>
                    <img src={picture} alt="" />
                    <span className="mked__swap">{file ? 'Uploads when you save · tap to change' : 'Tap to replace'}</span>
                  </>
                ) : (
                  <span className="mked__drop">
                    <b aria-hidden>+</b>
                    <strong>Add the mockup picture</strong>
                    <em>Drop it here, or tap to choose a file</em>
                  </span>
                )}
              </button>
              <input ref={input} type="file" accept={PICTURE_TYPES} hidden name="mockup-picture"
                onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />
              <p className="ted__note">
                JPEG, PNG or WebP, at least 1600px on the longer side. A landscape picture
                fills the screen; an upright one is shown whole.
              </p>
            </section>

            {/* ------------------------------------------------- details */}
            <section className="ted__sect">
              <h3>Details</h3>
              <label className="ted__field">
                <span>Name</span>
                <input autoComplete="off" name="mockup-name" value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="Marble bathroom" required maxLength={160} />
              </label>

              <label className="ted__field">
                <span>Category</span>
                <input autoComplete="off" name="mockup-category" value={form.category}
                  onChange={(e) => set('category', e.target.value)}
                  placeholder="Bathroom" required maxLength={80} />
              </label>
              {/* One tap rather than a spelling — and the same spelling as the
                  mockups already filed there, so TTMockup's filter stays whole. */}
              <div className="mked__cats" role="group" aria-label="Pick a category">
                {suggestions.map((c) => {
                  const on = form.category.trim().toLowerCase() === c.toLowerCase()
                  return (
                    <button type="button" key={c} className={on ? 'is-on' : ''}
                      onClick={() => set('category', c)} aria-pressed={on}>
                      <span className="mked__caticon" aria-hidden><RoomCategoryIcon name={c} /></span>
                      {c}
                    </button>
                  )
                })}
              </div>

              <label className="ted__field">
                <span>Description</span>
                <textarea autoComplete="off" name="mockup-description" value={form.description} rows={5}
                  onChange={(e) => set('description', e.target.value)} maxLength={4000}
                  placeholder="What a client should know about this room — the tiles in it, the finish, where the look suits." />
              </label>
              <p className="ted__note">Shown when <b>Details</b> is tapped in TTMockup.</p>
            </section>

            {/* --------------------------------------------- tiles used */}
            <section className="ted__sect">
              <h3>Tiles used <em>picked from the Product Portfolio</em></h3>
              <ProductPicker
                label="Chosen"
                value={form.productIds}
                onChange={(ids) => set('productIds', ids)}
                max={60}
                emptyNote="Search by name or code for the tiles in this room."
              />
              <p className="ted__note">
                Listed under <b>Details</b> in TTMockup. <b>More details</b> there opens the
                Product Portfolio showing only these tiles.
              </p>
            </section>

            {mockup?.panoKey && (
              <p className="ted__note mked__pano">This mockup also has a 360° view, managed under 360° panoramas.</p>
            )}

            {error && <p className="ted__error" role="alert">{error}</p>}

          </div>

          <footer className="ted__foot">
            {savedId && (
              <button type="button" className="ted__delete" onClick={doDelete} disabled={busy}>Delete</button>
            )}
            <span className="ted__spacer" />
            <button type="button" className="ted__ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="ted__save" disabled={busy}>
              {busy ? (stage ?? 'Saving…') : isNew && !savedId ? 'Add mockup' : 'Save changes'}
            </button>
          </footer>
        </form>
      </aside>
    </>
  )
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function CloseGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M6 6l12 12M18 6L6 18" /></svg> }
function CameraGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" {...G}>
      <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10H4z" />
      <circle cx="12" cy="13.2" r="3.4" />
    </svg>
  )
}
