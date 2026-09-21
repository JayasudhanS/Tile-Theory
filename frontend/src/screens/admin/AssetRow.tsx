import { useState, useRef } from 'react'
import { api, apiUpload } from '../../data/apiClient'
import { askReason } from '../../components/ReasonPrompt'
import { refreshCatalogue } from '../../data/repository'
import { useToastStore } from '../../store/useToastStore'
import './AssetRow.css'

/*
  One thing that needs one file.

  Shared by every admin screen that attaches an asset — a room's photograph, a
  surface mask, a panorama, a panel photograph. Extracted from the old
  catch-all "Everything else" tab so each kind can live on the screen for the
  module it actually feeds, without copies of the same upload logic drifting
  apart.
*/

interface AttachTarget {
  title: string
  /** Whether a file is there now: replacing one needs a reason, filling an empty slot does not. */
  attached: boolean
  uploadTo: string
  attachTo: string
  onChanged: () => Promise<void> | void
}

/*
  The server's SHAPE rules, checked in the browser before anything is sent.

  The server stays the authority — this only answers sooner. Without it, a
  normal photo dropped on the 360° slot travelled all the way up, came back as
  a 400, and left a red "Failed to load resource" in the console for what is
  simply the wrong file. A format the browser cannot decode (TIFF) is passed
  through for the server to judge.
*/
async function shapeProblem(uploadTo: string, file: File): Promise<string | null> {
  const kind = uploadTo.split('/').pop()
  if (kind !== 'pano' && kind !== 'room') return null

  let w: number, h: number
  try {
    /* Upright size — the EXIF turn of a phone photo applied, as the server does. */
    const bitmap = await createImageBitmap(file)
    w = bitmap.width; h = bitmap.height
    bitmap.close()
  } catch {
    return null
  }

  if (kind === 'pano') {
    if (Math.abs(w / h - 2) > 0.04) {
      return `A 360° panorama must be exactly 2:1 (equirectangular). This one is ${w}×${h}. ` +
        `A normal picture goes on Admin → TTMockup instead.`
    }
    if (w < 4096) return `A 360° panorama needs to be at least 4096×2048. This one is ${w}×${h}.`
    return null
  }
  if (Math.max(w, h) < 1600) return `A mockup picture needs at least 1600px on its longer side. This one is ${w}×${h}.`
  return null
}

/* Upload, then attach, then refresh — the one sequence every slot performs. */
function useAttach({ title, attached, uploadTo, attachTo, onChanged }: AttachTarget) {
  const push = useToastStore((s) => s.push)
  const [busy, setBusy] = useState(false)

  async function take(file: File | undefined) {
    if (!file || busy) return
    const problem = await shapeProblem(uploadTo, file)
    if (problem) { push(problem); return }
    const reason = attached ? await askReason({ verb: 'replace', what: `the file for ${title}`, confirm: 'Replace' }) : ''
    if (reason === null) return
    setBusy(true)

    /*
      Videos and brochures can be very large, so the upload gets a long ceiling
      of its own rather than inheriting the default request timeout.
    */
    const up = await apiUpload<{ storageKey: string }>(uploadTo, file, { timeoutMs: 900_000 })
    if (!up.ok) { push(up.error); setBusy(false); return }

    const att = await api(attachTo, { method: 'PUT', body: { storageKey: up.data.storageKey }, reason })
    setBusy(false)
    if (!att.ok) { push(att.error); return }

    await refreshCatalogue()
    await onChanged()
    push(`${title} updated`)
  }

  async function clear() {
    const reason = await askReason({ verb: 'remove', what: `the file for ${title}`, confirm: 'Remove', danger: true })
    if (!reason) return
    setBusy(true)
    const res = await api(attachTo, { method: 'PUT', body: { storageKey: null }, reason })
    setBusy(false)
    if (!res.ok) { push(res.error); return }
    await refreshCatalogue()
    await onChanged()
    push('Removed')
  }

  return { busy, take, clear }
}

/* ------------------------------------------------------------------ row */

export function AssetRow({ title, sub, attached, preview, accept, hint, uploadTo, attachTo, emptyNote, nested, onChanged }: {
  title: string
  sub: string
  attached: string | null
  preview?: string | null
  accept: string
  hint: string
  uploadTo: string
  attachTo: string
  emptyNote: string
  nested?: boolean
  onChanged: () => Promise<void> | void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const { busy, take, clear } = useAttach({ title, attached: Boolean(attached), uploadTo, attachTo, onChanged })

  return (
    <div
      className={`atgr ${attached ? 'is-filled' : ''} ${over ? 'is-over' : ''} ${nested ? 'atgr--nested' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files?.[0]) }}
    >
      <input name="asset-file" ref={input} type="file" accept={accept} hidden
        onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} />

      <div className="atgr__thumb">
        {preview
          ? <img src={preview} alt="" />
          : <span className={`atgr__badge ${attached ? 'is-on' : ''}`}>{attached ? '✓' : '+'}</span>}
      </div>

      <div className="atgr__meta">
        <strong>{title}</strong>
        <span>{sub}</span>
      </div>

      <div className="atgr__state">
        {attached
          ? <span className="atgr__ok">Supplied</span>
          : <span className="atgr__hint">{emptyNote} · {hint}</span>}
      </div>

      <div className="atgr__acts">
        <button onClick={() => input.current?.click()} disabled={busy}>
          {busy ? 'Working…' : attached ? 'Replace' : 'Upload'}
        </button>
        {attached && <button className="atgr__ghost" onClick={clear} disabled={busy}>Remove</button>}
      </div>
    </div>
  )
}
