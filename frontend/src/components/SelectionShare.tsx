import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Product, ShareSection } from '../data/types'
import { listedRate, ratePerSqft, rupees } from '../data/pricing'
import { useShareStore } from '../store/useShareStore'
import { useAuthStore } from '../store/useAuthStore'
import { TileImage } from './TileImage'
import './SelectionShare.css'
import { sizeLabel } from '../data/trayLayout'

/*
  SHARE THE SELECTED TILES — from the Product Portfolio, to one customer.

  The salesperson ticks the tiles a customer asked about and sends just those,
  as ONE of two documents (the PDF and the page the QR opens both follow the
  choice):

    Product details   each tile with its specifications and its rate;
    Estimate          the amount for each tile over an area in square feet —
                      rate per sq ft × area — and a total.

  A tile is shown to a customer by its CODE only, never its name (the owner's
  rule), so the code is what leads every row here too.

  The document is signed with the salesperson's name and phone number, taken
  from their account.
*/

type Format = 'details' | 'estimate'

export function SelectionShare({ tiles, onRemove, onClose, onShared }: {
  /** The selected tiles, in the order they were ticked. */
  tiles: Product[]
  onRemove: (id: string) => void
  onClose: () => void
  /** The share was made: the QR is on screen. */
  onShared: () => void
}) {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const {
    clientName, projectName, clientPhone, clientAddress,
    setClientName, setProjectName, setClientPhone, setClientAddress, shareSelection,
  } = useShareStore()
  const [format, setFormat] = useState<Format>('details')
  /* The rate per sq ft the salesperson typed for a tile, as text. Absent = the catalogue price. */
  const [rates, setRates] = useState<Record<string, string>>({})
  /* Square feet per tile, as typed — kept as text so "12." is not fought with. */
  const [areas, setAreas] = useState<Record<string, string>>({})
  const [all, setAll] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /* Nothing left to share: the dialog has no reason to stay. */
  useEffect(() => { if (tiles.length === 0) onClose() }, [tiles.length, onClose])

  const areaOf = (id: string): number | null => {
    const v = parseFloat((areas[id] ?? '').replace(/,/g, ''))
    return Number.isFinite(v) && v > 0 ? v : null
  }
  /* The catalogue rate in rupees per sq ft, as the text the box starts with. */
  const defaultText = (p: Product) => {
    const d = ratePerSqft(p)
    return d == null ? '' : String(Math.round(d * 100) / 100)
  }
  /* What the box shows: what was typed, else the catalogue rate. */
  const rateText = (p: Product) => rates[p.id] ?? defaultText(p)
  /* The rate that counts: a typed rate when there is a valid one, else the catalogue's. */
  const rateOf = (p: Product): { rate: number | null; edited: boolean } => {
    const typed = parseFloat((rates[p.id] ?? '').replace(/,/g, ''))
    if (rates[p.id] !== undefined && Number.isFinite(typed) && typed > 0) {
      const d = ratePerSqft(p)
      return { rate: typed, edited: d == null || Math.abs(typed - d) > 0.005 }
    }
    return { rate: ratePerSqft(p), edited: false }
  }
  const rows = useMemo(() => tiles.map((p) => {
    const area = areaOf(p.id)
    const { rate, edited } = rateOf(p)
    return { p, rate, edited, area, amount: rate != null && area != null ? Math.round(rate * area) : null }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [tiles, areas, rates])
  const total = rows.reduce((n, r) => n + (r.amount ?? 0), 0)
  const totalArea = rows.reduce((n, r) => n + (r.area ?? 0), 0)
  const missing = rows.filter((r) => r.amount == null).length

  function applyAll() {
    const v = all.trim()
    if (!v) return
    setAreas(Object.fromEntries(tiles.map((t) => [t.id, v])))
  }

  function share() {
    setError(null)
    if (format === 'estimate' && rows.every((r) => r.area == null)) {
      setError('Enter the area in square feet for at least one tile.')
      return
    }
    const sections: ShareSection[] = rows.map((r) => ({
      kind: 'product', productId: r.p.id,
      ...(format === 'estimate' && r.area != null ? { areaSqft: r.area } : {}),
      /* Only a rate the salesperson changed travels; an untouched tile keeps the catalogue price. */
      ...(r.edited && r.rate != null ? { ratePerSqft: r.rate } : {}),
    }))
    const n = tiles.length
    const title = format === 'estimate'
      ? `Estimate for ${n} tile${n === 1 ? '' : 's'}`
      : `${n} tile${n === 1 ? '' : 's'} selected for you`
    void shareSelection(sections, title, format)
    onShared()
  }

  return (
    <div className="sels" role="dialog" aria-modal="true" aria-label="Share the selected tiles">
      <div className="sels__scrim" onClick={onClose} />
      <section className="sels__panel">
        <header className="sels__head">
          <div>
            <span className="sels__kicker">Product Portfolio</span>
            <h2>Share {tiles.length} selected tile{tiles.length === 1 ? '' : 's'}</h2>
          </div>
          <button className="sels__x" onClick={onClose} aria-label="Close">×</button>
        </header>

        <div className="sels__body scroll">
          {/* ---- which document ---- */}
          <div className="sels__formats" role="radiogroup" aria-label="What to send">
            <button role="radio" aria-checked={format === 'details'} className={format === 'details' ? 'is-on' : ''}
              onClick={() => setFormat('details')}>
              <b>Product details</b>
              <span>Each tile with its code, size, finish, availability and rate.</span>
            </button>
            <button role="radio" aria-checked={format === 'estimate'} className={format === 'estimate' ? 'is-on' : ''}
              onClick={() => setFormat('estimate')}>
              <b>Amount per sq ft</b>
              <span>Rate per square foot × the area for each tile, with a total.</span>
            </button>
          </div>

          {format === 'estimate' && (
            <div className="sels__all">
              <label htmlFor="sels-all">Same area for every tile</label>
              <input id="sels-all" name="area-all" inputMode="decimal" autoComplete="off" value={all}
                onChange={(e) => setAll(e.target.value)} placeholder="e.g. 100"
                onKeyDown={(e) => { if (e.key === 'Enter') applyAll() }} />
              <span>sq ft</span>
              <button onClick={applyAll} disabled={!all.trim()}>Apply to all</button>
            </div>
          )}

          {/* ---- the tiles ---- */}
          <ul className={`sels__list is-${format}`}>
            {rows.map(({ p, edited, amount }) => (
              <li key={p.id}>
                <span className="sels__face"><TileImage product={p} /></span>
                <span className="sels__what">
                  <b>{p.code}</b>
                  <em>{sizeLabel(p.size)} · {p.finish}</em>
                  {format === 'details' && !edited && p.price != null && <em>Listed {listedRate(p)}</em>}
                </span>
                {/* The rate is the salesperson's to change before the PDF is made. */}
                <label className={`sels__rate sels__rate--edit ${edited ? 'is-edited' : ''}`}>
                  <span aria-hidden>₹</span>
                  <input name={`rate-${p.id}`} inputMode="decimal" autoComplete="off"
                    aria-label={`Rate for ${p.code} in rupees per square foot`}
                    value={rateText(p)} placeholder="Rate"
                    onChange={(e) => setRates((r) => ({ ...r, [p.id]: e.target.value }))} />
                  <small>/ sq ft</small>
                </label>
                {format === 'estimate' && (
                  <>
                    <label className="sels__area">
                      <input name={`area-${p.id}`} inputMode="decimal" autoComplete="off" aria-label={`Area for ${p.code} in square feet`}
                        value={areas[p.id] ?? ''} placeholder="Area"
                        onChange={(e) => setAreas((a) => ({ ...a, [p.id]: e.target.value }))} />
                      <span>sq ft</span>
                    </label>
                    <span className="sels__amount">{amount == null ? '—' : rupees(amount)}</span>
                  </>
                )}
                <button className="sels__remove" onClick={() => onRemove(p.id)} aria-label={`Remove ${p.code}`}>×</button>
              </li>
            ))}
          </ul>

          {format === 'estimate' && (
            <div className="sels__total">
              <span>
                {missing > 0 ? 'Total of the amounts shown' : 'Total'}
                {totalArea > 0 && <em> · {totalArea.toLocaleString('en-IN', { maximumFractionDigits: 2 })} sq ft</em>}
              </span>
              <b>{rupees(total)}</b>
              {missing > 0 && (
                <small>{missing} tile{missing === 1 ? ' has' : 's have'} no amount (no area, or its price is on request) and {missing === 1 ? 'is' : 'are'} not in the total.</small>
              )}
            </div>
          )}

          {/* ---- who it is for, and who it is from ---- */}
          <div className="sels__fields">
            <label>
              <span>Customer name <em>optional</em></span>
              <input name="client-name" autoComplete="off" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Meera Raghavan" />
            </label>
            <label>
              <span>Project <em>optional</em></span>
              <input name="project-name" autoComplete="off" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Lobby refit" />
            </label>
            <label>
              <span>Customer phone <em>optional</em></span>
              <input name="client-phone" type="tel" inputMode="tel" autoComplete="off" value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} placeholder="e.g. +91 98765 43210" />
            </label>
            <label>
              <span>Customer address <em>optional</em></span>
              <input name="client-address" autoComplete="off" value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} placeholder="e.g. 12 Lake View Road, Chennai" />
            </label>
          </div>
          <p className="sels__from">A rate you change here applies to this PDF only — the catalogue price is not touched.</p>
          <p className="sels__from">
            The PDF is signed <b>{user?.name ?? 'with your name'}</b>
            {user?.phone
              ? <> · <b>{user.phone}</b></>
              : <> — no phone number yet. <button onClick={() => { onClose(); navigate('/account') }}>Add your number</button> so it prints on the PDF.</>}
          </p>
          {error && <p className="sels__error" role="alert">{error}</p>}
        </div>

        <footer className="sels__foot">
          <button className="sels__ghost" onClick={onClose}>Cancel</button>
          <button className="sels__primary" onClick={share}>
            Create PDF &amp; QR
          </button>
        </footer>
      </section>
    </div>
  )
}
