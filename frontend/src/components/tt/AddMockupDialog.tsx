import { useEffect, useMemo, useRef, useState } from 'react'
import { api, apiUpload } from '../../data/apiClient'
import { repository, refreshCatalogue } from '../../data/repository'
import type { Product } from '../../data/types'
import { TileImage } from '../TileImage'
import './AddMockupDialog.css'

/*
  ADD A MOCKUP FROM A MOODBOARD — the admin's own picture of the room.

  For when the room was photographed or rendered elsewhere: the picture, a
  name and a category, and the board's tiles go with it as the mockup's
  "tiles used", so TTMockup's Details and More details work at once. Same
  three calls the Admin → Mockups "+" makes: create, upload, attach.
*/

const CATEGORY_HINTS = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Dining', 'Outdoor', 'Commercial']
const TYPES = 'image/jpeg,image/png,image/webp'

export function AddMockupDialog({ tiles, boardName, onClose, onAdded }: {
  tiles: Product[]
  boardName: string
  onClose: () => void
  onAdded: (mockupId: string, name: string) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const [name, setName] = useState(boardName)
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const categories = useMemo(() => {
    const inUse = [...new Set(repository.allRooms().map((r) => r.category))]
    const seen = new Set(inUse.map((c) => c.toLowerCase()))
    return [...inUse, ...CATEGORY_HINTS.filter((h) => !seen.has(h.toLowerCase()))]
  }, [])

  async function choose(f: File | undefined) {
    if (!f) return
    setError(null)
    try {
      const bmp = await createImageBitmap(f)
      const long = Math.max(bmp.width, bmp.height)
      bmp.close()
      if (long < 1600) { setError(`This picture is ${long}px on its longer side. A mockup needs at least 1600px.`); return }
    } catch { /* the server decides */ }
    setFile(f)
  }

  async function save() {
    if (!file) { setError('Add the mockup picture first.'); return }
    if (!name.trim() || !category.trim()) { setError('Give the mockup a name and a category.'); return }
    setError(null)
    setBusy('Saving…')
    const made = await api<{ id: string }>('/api/admin/rooms', {
      method: 'POST', body: { name, category, description, productIds: tiles.map((t) => t.id) },
    })
    if (!made.ok) { setBusy(null); setError(made.error); return }
    setBusy('Uploading the picture…')
    const up = await apiUpload<{ storageKey: string }>('/api/assets/room', file, { timeoutMs: 300_000 })
    const att = up.ok
      ? await api(`/api/assets/attach/rooms/${made.data.id}/render`, { method: 'PUT', body: { storageKey: up.data.storageKey } })
      : up
    if (!att.ok) {
      setBusy(null)
      setError(`The mockup was added, but its picture did not upload: ${att.error} Finish it in Admin → Mockups.`)
      return
    }
    await refreshCatalogue()
    setBusy(null)
    onAdded(made.data.id, name.trim())
  }

  return (
    <div className="aimk" role="dialog" aria-label="Add a mockup to TTMockup">
      <div className="aimk__scrim" onClick={() => { if (!busy) onClose() }} />
      <div className="aimk__sheet">
        <header className="aimk__head">
          <div>
            <span className="aimk__kicker">Moodboard · add to TTMockup</span>
            <h2>Add a mockup picture</h2>
          </div>
          <button className="aimk__close" onClick={onClose} disabled={Boolean(busy)} aria-label="Close">×</button>
        </header>

        <ol className="aimk__placed" aria-label="Tiles that go with it">
          {tiles.map((t) => (
            <li key={t.id}>
              <span className="aimk__face"><TileImage product={t} /></span>
              <span><b>Tile used</b><em>{t.name}</em></span>
            </li>
          ))}
        </ol>

        <div className="aimk__body aimk__preview">
          <button
            type="button"
            className={`aimk__drop ${preview ? 'is-filled' : ''}`}
            onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files?.[0]) }}
            disabled={Boolean(busy)}
          >
            {preview
              ? <img src={preview} alt="" />
              : <span><b>+</b><strong>Add the mockup picture</strong><em>Drop it here, or tap to choose · 1600px or larger</em></span>}
          </button>
          <input ref={input} type="file" accept={TYPES} hidden name="board-mockup-picture"
            onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />

          <div className="aimk__approve">
            <label>
              <span>Name in TTMockup</span>
              <input name="board-mockup-name" autoComplete="off" value={name} maxLength={160}
                onChange={(e) => setName(e.target.value)} placeholder="Marble bathroom" />
            </label>
            <label>
              <span>Category</span>
              <input name="board-mockup-category" autoComplete="off" value={category} maxLength={80}
                onChange={(e) => setCategory(e.target.value)} placeholder="Bathroom" />
            </label>
            <div className="aimk__cats">
              {categories.map((c) => (
                <button type="button" key={c} className={category.toLowerCase() === c.toLowerCase() ? 'is-on' : ''}
                  onClick={() => setCategory(c)}>{c}</button>
              ))}
            </div>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Description (shown under Details)</span>
              <input name="board-mockup-description" autoComplete="off" value={description} maxLength={4000}
                onChange={(e) => setDescription(e.target.value)} placeholder="What a client should know about this room" />
            </label>
          </div>
        </div>

        {error && <p className="aimk__error" role="alert">{error}</p>}

        <footer className="aimk__foot">
          <button className="aimk__ghost" onClick={onClose} disabled={Boolean(busy)}>Cancel</button>
          <span className="aimk__grow" />
          <button className="aimk__primary" onClick={save} disabled={Boolean(busy)}>{busy ?? 'Save to TTMockup'}</button>
        </footer>
      </div>
    </div>
  )
}
