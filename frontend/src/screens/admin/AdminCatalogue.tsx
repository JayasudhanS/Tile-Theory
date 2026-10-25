import { useEffect, useState, useCallback, useRef } from 'react'
import { api, apiUpload } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { repository, refreshCatalogue } from '../../data/repository'
import { useToastStore } from '../../store/useToastStore'
import { ProductPicker } from './ProductPicker'
import { Dialog } from './AdminUsers'
import { AdminHead } from './AdminPage'
import './AdminScreens.css'
import './AdminCatalogue.css'

/*
  Creating and editing the things iCollections and iShelf are built from:
  collections, brochures and videos.

  Until now the admin portal could only edit PRODUCTS. Everything else was
  reachable by API alone, which meant a new collection or a new brochure needed
  someone comfortable with curl — so in practice the catalogue could not be
  extended without a developer.

  One component serves all three because the shape is identical: a list, a
  dialog to create or edit, a product assignment, and for brochures and videos a
  file. Three near-identical screens would have drifted apart within a month.
*/

type Kind = 'collections' | 'catalogues' | 'videos'

type Row = {
  id: string
  /* collections */
  name?: string
  story?: string
  sizes?: string[]
  /* catalogues + videos */
  title?: string
  kind?: 'collection' | 'full'
  collectionId?: string | null
  productIds?: string[]
  fileKey?: string | null
  durationLabel?: string
  placeholder?: string | null
}

const label = (r: Row) => r.title ?? r.name ?? 'Untitled'

const COPY: Record<Kind, {
  /* Which showroom module this feeds, stated on the screen, and the route
     that opens it so the admin can go and look at what they just changed. */
  module: string
  to: string
  says: string
  heading: string
  lede: string
  singular: string
  newLabel: string
  /* Brochures and videos take a file; collections do not. */
  file?: { accept: string; hint: string; endpoint: string; attach: (id: string) => string; noun: string }
}> = {
  collections: {
    module: 'TT Collections',
    to: '/collections',
    says: 'Where a client explores a family of products and its story',
    heading: 'Collections',
    lede: 'A family of products with its own story. Collections drive TT Collections and group the catalogue everywhere else.',
    singular: 'collection',
    newLabel: '+ New collection',
  },
  catalogues: {
    module: 'TT Shelf',
    to: '/shelf',
    says: 'Where the owner answers \"do you have a brochure on that?\" in three seconds',
    heading: 'Brochures',
    lede: 'The PDFs that open in TT Shelf. Without a file, Tile Theory generates a brochure from the catalogue instead.',
    singular: 'brochure',
    newLabel: '+ New brochure',
    file: {
      accept: 'application/pdf',
      hint: 'PDF, up to 500MB',
      endpoint: '/api/assets/doc/catalogue',
      attach: (id) => `/api/assets/attach/catalogues/${id}/file`,
      noun: 'PDF',
    },
  },
  videos: {
    module: 'TT Shelf',
    to: '/shelf',
    says: 'Played inside Tile Theory, next to the brochures',
    heading: 'Videos',
    lede: 'Product films, played inside Tile Theory. Until footage is supplied the player shows an “asset pending” panel and still lists the products.',
    singular: 'video',
    newLabel: '+ New video',
    file: {
      accept: 'video/mp4,video/webm',
      hint: 'MP4 or WebM, up to 500MB',
      endpoint: '/api/assets/doc/video',
      attach: (id) => `/api/assets/attach/videos/${id}/file`,
      noun: 'video',
    },
  },
}

export function AdminCatalogue({ kind }: { kind: Kind }) {
  const push = useToastStore((s) => s.push)
  const copy = COPY[kind]

  const [rows, setRows] = useState<Row[] | null>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)

  /*
    Read from the catalogue snapshot the app already holds rather than a
    separate admin list. It is the same data the showroom renders, so what an
    admin sees here is exactly what a client will see — and after any write
    refreshCatalogue() brings both into step at once.
  */
  const load = useCallback(async () => {
    await refreshCatalogue()
    const data = kind === 'collections'
      ? repository.allCollections().map((c) => ({ id: c.id, name: c.name, story: c.story, sizes: c.sizes }))
      : kind === 'catalogues'
        ? repository.allCatalogues().map((c) => ({
            id: c.id, title: c.title, kind: c.kind,
            collectionId: c.collectionId, productIds: c.productIds,
            fileKey: (c as { fileKey?: string | null }).fileKey ?? null,
          }))
        : repository.allVideos().map((v) => ({
            id: v.id, title: v.title, durationLabel: v.durationLabel,
            collectionId: v.collectionId, productIds: v.productIds,
            fileKey: v.file?.startsWith('video/') ? v.file : null,
            placeholder: v.file && !v.file.startsWith('video/') ? v.file : null,
          }))
    setRows(data as Row[])
  }, [kind])

  useEffect(() => { void load() }, [load])
  /* Switching section must not carry the previous one's dialog with it. */
  useEffect(() => { setEditing(null); setQuery('') }, [kind])

  const q = query.trim().toLowerCase()
  const shown = (rows ?? []).filter((r) => !q || label(r).toLowerCase().includes(q))

  /* The "why?" is the confirmation: one step, and it names the consequence. */
  async function remove(row: Row) {
    const reason = await askReason({
      verb: 'delete', what: label(row), confirm: 'Delete', danger: true,
      detail: kind === 'collections'
        ? 'A collection that still holds tiles cannot be deleted — move them first.'
        : `Tiles are untouched, and PDFs already shared keep working.`,
    })
    if (!reason) return
    const res = await api(`/api/admin/${kind}/${row.id}`, { method: 'DELETE', reason })
    if (!res.ok) { push(res.error); return }
    push(`${label(row)} deleted`)
    await load()
  }

  return (
    <div className="ascr">
      <AdminHead
        kicker="Catalogue"
        title={copy.heading}
        lede={copy.lede}
        feeds={{ label: copy.module, to: copy.to, says: copy.says }}
      />
      <div className="ascr__newrow">
        <button className="ascr__primary" onClick={() => setEditing('new')}>{copy.newLabel}</button>
      </div>

      {(rows?.length ?? 0) > 8 && (
        <div className="ascr__controls">
          <input name="library-search" autoComplete="off" className="ascr__search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={`Find a ${copy.singular}`} aria-label={`Find a ${copy.singular}`} />
        </div>
      )}

      {rows === null ? (
        <div className="ascr__skeleton">{[0, 1, 2].map((i) => <span key={i} />)}</div>
      ) : shown.length === 0 ? (
        <p className="ascr__empty">
          {q ? `Nothing matches “${query}”.` : `No ${copy.heading.toLowerCase()} yet. Create the first one.`}
        </p>
      ) : (
        <div className="ccrud">
          {shown.map((r) => (
            <article key={r.id} className="ccrud__row">
              <button className="ccrud__open" onClick={() => setEditing(r)}>
                <span className="ccrud__meta">
                  <strong>{label(r)}</strong>
                  <small>{describe(kind, r)}</small>
                </span>
              </button>
              <div className="ccrud__acts">
                {copy.file && (
                  <span className={`ccrud__file ${r.fileKey ? 'is-on' : ''}`}>
                    {r.fileKey ? `${copy.file.noun} supplied` : `No ${copy.file.noun}`}
                  </span>
                )}
                <button onClick={() => setEditing(r)}>Edit</button>
                <button className="ccrud__del" onClick={() => void remove(r)}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <EditDialog
          kind={kind}
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load() }}
        />
      )}

    </div>
  )
}

function describe(kind: Kind, r: Row): string {
  if (kind === 'collections') {
    const n = repository.productsInCollection(r.id).length
    return `${n} product${n === 1 ? '' : 's'}${r.sizes?.length ? ` · ${r.sizes.join(', ')}` : ''}`
  }
  const n = r.productIds?.length ?? 0
  const collection = r.collectionId ? repository.getCollection(r.collectionId)?.name : null
  const bits = [
    kind === 'catalogues' ? (r.kind === 'full' ? 'Full range' : 'Collection catalogue') : (r.durationLabel || 'Product video'),
    collection,
    `${n} product${n === 1 ? '' : 's'}`,
  ].filter(Boolean)
  return bits.join(' · ')
}

/* ---------------------------------------------------------------- dialog */

function EditDialog({ kind, row, onClose, onSaved }: {
  kind: Kind
  row: Row | null
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const push = useToastStore((s) => s.push)
  const copy = COPY[kind]
  const isNew = row === null

  const [name, setName] = useState(row?.name ?? '')
  const [story, setStory] = useState(row?.story ?? '')
  const [sizes, setSizes] = useState((row?.sizes ?? []).join(', '))
  const [title, setTitle] = useState(row?.title ?? '')
  const [catKind, setCatKind] = useState<'collection' | 'full'>(row?.kind ?? 'collection')
  const [collectionId, setCollectionId] = useState(row?.collectionId ?? '')
  const [duration, setDuration] = useState(row?.durationLabel ?? '')
  const [productIds, setProductIds] = useState<string[]>(row?.productIds ?? [])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const collections = repository.allCollections()

  const bodyNow = () => kind === 'collections'
      ? {
          name: name.trim(),
          story: story.trim(),
          sizes: sizes.split(',').map((s) => s.trim()).filter(Boolean),
        }
      : kind === 'catalogues'
        ? {
            title: title.trim(),
            ...(isNew ? { kind: catKind } : {}),   /* kind is fixed after creation */
            collectionId: collectionId || null,
            productIds,
          }
        : {
            title: title.trim(),
            durationLabel: duration.trim(),
            collectionId: collectionId || null,
            productIds,
          }
  const original = useRef(JSON.stringify(bodyNow()))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const body = bodyNow()
    if (!isNew && JSON.stringify(body) === original.current) { onClose(); return }

    const reason = isNew ? '' : await askReason({ verb: 'edit', what: label(row!), confirm: 'Save changes' })
    if (reason === null) return
    setBusy(true); setError(null)

    const res = isNew
      ? await api<{ id: string }>(`/api/admin/${kind}`, { method: 'POST', body })
      : await api<{ id: string }>(`/api/admin/${kind}/${row!.id}`, { method: 'PATCH', body, reason })

    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    push(isNew ? `${copy.heading.replace(/s$/, '')} created` : 'Saved')
    await onSaved()
  }

  const heading = isNew ? `New ${copy.singular}` : `Edit ${copy.singular}`

  return (
    <Dialog title={heading} onClose={onClose}>
      <form className="adrw__form" onSubmit={save}>
        {kind === 'collections' ? (
          <>
            <label className="adrw__field">
              <span>Name</span>
              <input name="collection-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoFocus />
            </label>
            <label className="adrw__field">
              <span>Story</span>
              <textarea name="collection-story" autoComplete="off" value={story} onChange={(e) => setStory(e.target.value)} rows={4} maxLength={4000}
                placeholder="What this collection is, in the words the owner would use aloud." />
            </label>
            <label className="adrw__field">
              <span>Sizes</span>
              <input name="collection-sizes" autoComplete="off" value={sizes} onChange={(e) => setSizes(e.target.value)}
                placeholder="600x600, 600x1200" />
              <small className="adrw__note">Comma separated. Shown on the collection page.</small>
            </label>
          </>
        ) : (
          <>
            <label className="adrw__field">
              <span>Title</span>
              <input name="entry-title" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required autoFocus />
            </label>

            {kind === 'catalogues' && (
              <label className="adrw__field">
                <span>Kind</span>
                <select name="brochure-kind" autoComplete="off" value={catKind} onChange={(e) => setCatKind(e.target.value as 'collection' | 'full')}
                  disabled={!isNew}>
                  <option value="collection">Collection catalogue</option>
                  <option value="full">Full range</option>
                </select>
                {!isNew && <small className="adrw__note">Fixed after creation.</small>}
              </label>
            )}

            {kind === 'videos' && (
              <label className="adrw__field">
                <span>Duration</span>
                <input name="video-duration" autoComplete="off" value={duration} onChange={(e) => setDuration(e.target.value)}
                  maxLength={20} placeholder="2:40" />
              </label>
            )}

            <label className="adrw__field">
              <span>Collection</span>
              <select name="entry-collection" autoComplete="off" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                <option value="">None</option>
                {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>

            <ProductPicker value={productIds} onChange={setProductIds}
              max={kind === 'catalogues' ? 2000 : 500} />
          </>
        )}

        {error && <div className="adrw__error" role="alert">{error}</div>}

        <button className="adrw__primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : isNew ? `Create ${copy.singular}` : 'Save changes'}
        </button>
      </form>

      {/*
        The file comes after creation, not with it. A new brochure has no id to
        attach an upload to until it exists, and forcing the two into one step
        would mean a failed upload discarding the whole form.
      */}
      {copy.file && (
        isNew ? (
          <p className="adrw__note">
            Create the {copy.singular} first — the {copy.file.noun} can be uploaded to it straight after.
          </p>
        ) : (
          <FileField
            row={row!}
            file={copy.file}
            onChanged={onSaved}
          />
        )
      )}
    </Dialog>
  )
}

/* ------------------------------------------------------------ file field */

function FileField({ row, file, onChanged }: {
  row: Row
  file: NonNullable<(typeof COPY)[Kind]['file']>
  onChanged: () => Promise<void>
}) {
  const push = useToastStore((s) => s.push)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function take(f: File | undefined) {
    if (!f || busy) return
    /* Asked before the upload, so a cancelled answer costs no bytes. */
    const reason = row.fileKey
      ? await askReason({ verb: 'replace', what: `the ${file.noun} of ${label(row)}`, confirm: 'Replace' })
      : ''
    if (reason === null) return
    setBusy(true)
    const up = await apiUpload<{ storageKey: string }>(file.endpoint, f, { timeoutMs: 900_000 })
    if (!up.ok) { push(up.error); setBusy(false); return }
    const att = await api(file.attach(row.id), { method: 'PUT', body: { storageKey: up.data.storageKey }, reason })
    setBusy(false)
    if (!att.ok) { push(att.error); return }
    push(`${file.noun} uploaded`)
    await onChanged()
  }

  async function clear() {
    const reason = await askReason({
      verb: 'remove', what: `the ${file.noun} of ${label(row)}`, confirm: 'Remove', danger: true,
    })
    if (!reason) return
    setBusy(true)
    const res = await api(file.attach(row.id), { method: 'PUT', body: { storageKey: null }, reason })
    setBusy(false)
    if (!res.ok) { push(res.error); return }
    push(`${file.noun} removed`)
    await onChanged()
  }

  return (
    <div className="ffield">
      <span className="ffield__label">{file.noun}</span>
      <input name="document-file" ref={input} type="file" accept={file.accept} hidden
        onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} />

      {row.fileKey ? (
        <div className="ffield__has">
          <span className="ffield__ok">Supplied</span>
          <div className="ffield__acts">
            <button type="button" onClick={() => input.current?.click()} disabled={busy}>
              {busy ? 'Working…' : 'Replace'}
            </button>
            <button type="button" className="ffield__ghost" onClick={clear} disabled={busy}>Remove</button>
          </div>
        </div>
      ) : (
        <button type="button" className="ffield__drop" onClick={() => input.current?.click()} disabled={busy}>
          <span aria-hidden>+</span>
          <strong>{busy ? 'Uploading…' : `Upload ${file.noun}`}</strong>
          <small>{file.hint}</small>
        </button>
      )}
    </div>
  )
}
