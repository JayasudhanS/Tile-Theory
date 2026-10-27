import { useEffect, useRef, useState, useCallback } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './PdfViewer.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

/*
  In-app PDF viewer (spec §12, §14 rule 3, diagram §8).

  "Nothing leaves the app" is the rule this component exists to keep: the
  catalogue opens INSIDE Tile Theory, never in Safari or a file viewer, because
  bouncing out in front of a client breaks the illusion of one polished system.

  Supports what the diagram asks for: page turning, zoom, jump to a page, search
  inside, and download.
*/

export function PdfViewer({ url, title, onClose, onShare }: {
  url: string
  title: string
  onClose: () => void
  onShare?: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const docRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null)

  const [pageCount, setPageCount] = useState(0)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<number[] | null>(null)
  const [searching, setSearching] = useState(false)

  // Load the document once.
  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    const task = pdfjsLib.getDocument(url)
    task.promise.then(
      (doc) => {
        if (cancelled) { doc.destroy(); return }
        docRef.current = doc
        setPageCount(doc.numPages)
        setPage(1)
        setStatus('ready')
      },
      () => { if (!cancelled) setStatus('error') },
    )
    return () => {
      cancelled = true
      renderTaskRef.current?.cancel()
      docRef.current?.destroy()
      docRef.current = null
    }
  }, [url])

  // Render the current page at the current zoom.
  useEffect(() => {
    const doc = docRef.current
    const canvas = canvasRef.current
    if (status !== 'ready' || !doc || !canvas) return

    let cancelled = false
    ;(async () => {
      const pdfPage = await doc.getPage(page)
      if (cancelled) return

      // Fit the page to the viewport, then apply the owner's zoom on top.
      const base = pdfPage.getViewport({ scale: 1 })
      const host = canvas.parentElement
      const fit = host ? Math.min(host.clientWidth / base.width, host.clientHeight / base.height) : 1
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const viewport = pdfPage.getViewport({ scale: fit * zoom * dpr })

      canvas.width = viewport.width
      canvas.height = viewport.height
      canvas.style.width = `${viewport.width / dpr}px`
      canvas.style.height = `${viewport.height / dpr}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      renderTaskRef.current?.cancel()
      const task = pdfPage.render({ canvasContext: ctx, viewport })
      renderTaskRef.current = task
      try { await task.promise } catch { /* superseded by a newer render */ }
    })()

    return () => { cancelled = true }
  }, [page, zoom, status])

  const go = useCallback((n: number) => {
    setPage(Math.min(Math.max(1, n), Math.max(1, pageCount) || 1))
  }, [pageCount])

  // Keyboard parity for testing the cast view from a desk.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(page + 1)
      else if (e.key === 'ArrowLeft') go(page - 1)
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [page, go, onClose])

  /* Search inside the document — returns the pages that contain the phrase. */
  const runSearch = useCallback(async () => {
    const doc = docRef.current
    const q = query.trim().toLowerCase()
    if (!doc || !q) { setHits(null); return }
    setSearching(true)
    const found: number[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await doc.getPage(i).then((p) => p.getTextContent())
      const text = content.items.map((it) => ('str' in it ? it.str : '')).join(' ').toLowerCase()
      if (text.includes(q)) found.push(i)
    }
    setHits(found)
    setSearching(false)
    if (found.length > 0) go(found[0])
  }, [query, go])

  return (
    <div className="pdfv">
      <header className="pdfv__bar">
        <button className="pdfv__btn" onClick={onClose}>
          <Chevron /> Shelf
        </button>
        <h2 className="pdfv__title">{title}</h2>

        <div className="pdfv__search">
          <input name="pdf-search" autoComplete="off"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setHits(null) }}
            onKeyDown={(e) => e.key === 'Enter' && runSearch()}
            placeholder="Search inside"
            spellCheck={false}
          />
          <button className="pdfv__searchgo" onClick={runSearch} disabled={searching || !query.trim()}>
            {searching ? '…' : 'Find'}
          </button>
        </div>

        {hits && (
          <div className="pdfv__hits">
            {hits.length === 0
              ? 'no matches'
              : <>{hits.length} page{hits.length === 1 ? '' : 's'}: {hits.slice(0, 6).map((h) => (
                  <button key={h} className="pdfv__hit" onClick={() => go(h)}>{h}</button>
                ))}</>}
          </div>
        )}

        <div className="pdfv__spacer" />

        <div className="pdfv__zoom">
          <button className="pdfv__zbtn" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} aria-label="Zoom out">−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button className="pdfv__zbtn" onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))} aria-label="Zoom in">+</button>
        </div>

        {onShare && <button className="pdfv__btn pdfv__btn--dark" onClick={onShare}>Share</button>}
        <a className="pdfv__btn" href={url} download>Download</a>
      </header>

      <div className="pdfv__stage">
        {status === 'loading' && <p className="pdfv__msg">Opening…</p>}
        {status === 'error' && (
          <div className="pdfv__msg">
            <p className="pdfv__msgbig">This catalogue could not be opened</p>
            <p>The Tile Theory server may not be running. The rest of the app is unaffected.</p>
          </div>
        )}
        <canvas ref={canvasRef} className="pdfv__canvas" style={{ display: status === 'ready' ? 'block' : 'none' }} />
      </div>

      <footer className="pdfv__pager">
        <button className="pdfv__page" onClick={() => go(page - 1)} disabled={page <= 1}>
          <Chevron /> Previous
        </button>
        <div className="pdfv__pagenum">
          <input name="pdf-page" autoComplete="off"
            value={page}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10)
              if (!Number.isNaN(n)) go(n)
            }}
            aria-label="Page number"
          />
          <span>of {pageCount || '—'}</span>
        </div>
        <button className="pdfv__page" onClick={() => go(page + 1)} disabled={page >= pageCount}>
          Next <Chevron flip />
        </button>
      </footer>
    </div>
  )
}

function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      style={flip ? { transform: 'rotate(180deg)' } : undefined}>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}
