import type { ReactNode } from 'react'
import './ui.css'

/*
  Shared card and toolbar furniture.

  These are the small pieces that repeat across every module in the design — the
  favourite heart on a card corner, the "New" badge, the search field, the sort
  control, the grid/list toggle, the bottom statistics strip. Defining them once
  is what makes six modules look like one product rather than six screens.
*/

/* ---------- search ---------- */

export function SearchField({ value, onChange, placeholder, wide, onMic, onScan }: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  wide?: boolean
  onMic?: () => void
  onScan?: () => void
}) {
  return (
    <div className={`searchfield ${wide ? 'searchfield--wide' : ''}`}>
      <SearchIcon />
      <input
        type="search"
        name="search"
        aria-label={placeholder ?? 'Search'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? 'Search…'}
        spellCheck={false}
        autoComplete="off"
      />
      {value && (
        <button className="searchfield__clear" onClick={() => onChange('')} aria-label="Clear search">✕</button>
      )}
      {onMic && (
        <button className="searchfield__icon" onClick={onMic} aria-label="Search by voice"><MicIcon /></button>
      )}
      {onScan && (
        <button className="searchfield__icon" onClick={onScan} aria-label="Scan a product code"><ScanIcon /></button>
      )}
    </div>
  )
}

/* ---------- card corner controls ---------- */

export function HeartButton({ on, onClick, label }: {
  on: boolean
  onClick: (e: React.MouseEvent) => void
  label?: string
}) {
  return (
    <button
      className={`heart ${on ? 'is-on' : ''}`}
      onClick={(e) => { e.stopPropagation(); onClick(e) }}
      aria-label={label ?? (on ? 'Remove from favourites' : 'Add to favourites')}
      aria-pressed={on}
    >
      <svg viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M12 20.3l-1.3-1.2C6 14.9 3.2 12.3 3.2 9.1 3.2 6.6 5.2 4.6 7.7 4.6c1.4 0 2.8.7 3.7 1.8l.6.7.6-.7c.9-1.1 2.3-1.8 3.7-1.8 2.5 0 4.5 2 4.5 4.5 0 3.2-2.8 5.8-7.5 10z" />
      </svg>
    </button>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'dark' }) {
  return <span className={`badge badge--${tone}`}>{children}</span>
}

export function MoreButton({ onClick }: { onClick?: (e: React.MouseEvent) => void }) {
  return (
    <button className="morebtn" onClick={(e) => { e.stopPropagation(); onClick?.(e) }} aria-label="More options">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <circle cx="12" cy="5.5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.5" r="1.6" />
      </svg>
    </button>
  )
}

/* ---------- toolbar ---------- */

export function SortSelect({ value, onChange, options }: {
  value: string
  onChange: (v: string) => void
  options: string[]
}) {
  return (
    <label className="sortsel">
      <span className="sortsel__label">Sort by</span>
      <select autoComplete="off" name="sort" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown />
    </label>
  )
}

export type ViewKind = 'board' | 'grid' | 'list'

export function ViewToggle({ view, onChange, board = false }: {
  view: ViewKind
  onChange: (v: ViewKind) => void
  /*
    Whether this screen offers the hanging-board wall. iPanel does — it is how
    the reference presents a range (REFERENCE.md §3). iCollection does not, so
    it keeps the two views it always had rather than growing a third that would
    show one board per collection.
  */
  board?: boolean
}) {
  return (
    <div className="vtoggle" role="group" aria-label="View">
      {board && (
        <button className={view === 'board' ? 'is-on' : ''} onClick={() => onChange('board')} aria-label="Board wall">
          {/* Three boards hanging from a rail. */}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M2.5 4.5h19" />
            <rect x="3.5" y="7" width="4.4" height="13" rx="1" />
            <rect x="9.8" y="7" width="4.4" height="13" rx="1" />
            <rect x="16.1" y="7" width="4.4" height="13" rx="1" />
          </svg>
        </button>
      )}
      <button className={view === 'grid' ? 'is-on' : ''} onClick={() => onChange('grid')} aria-label="Grid view">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.4" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.4" />
        </svg>
      </button>
      <button className={view === 'list' ? 'is-on' : ''} onClick={() => onChange('list')} aria-label="List view">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M4 6.5h16M4 12h16M4 17.5h16" />
        </svg>
      </button>
    </div>
  )
}

/* ---------- bottom statistics strip ---------- */

export function StatBar({ stats, tip }: {
  stats: { icon?: ReactNode; label: string; value: string }[]
  tip?: ReactNode
}) {
  return (
    <div className="statbar">
      {stats.map((s) => (
        <div className="statbar__item" key={s.label}>
          {s.icon && <span className="statbar__icon">{s.icon}</span>}
          <span className="statbar__text">
            <em>{s.label}</em>
            <strong>{s.value}</strong>
          </span>
        </div>
      ))}
      {tip && (
        <div className="statbar__tip">
          <span className="statbar__bulb"><BulbIcon /></span>
          <span>{tip}</span>
        </div>
      )}
    </div>
  )
}

/* ---------- section heading used inside side panels ---------- */

export function PanelSection({ title, aside, children }: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="psec">
      <div className="psec__head">
        <span className="psec__title">{title}</span>
        {aside}
      </div>
      {children}
    </section>
  )
}

/* ---------- icons ---------- */

const S = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}

export function SearchIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></svg>
}
export function MicIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
}
export function ScanIcon() {
  return (
    <svg className="ico" viewBox="0 0 24 24" {...S}>
      <path d="M3 8V4.5h3.5M20.5 8V4.5H17M3 16v3.5h3.5M20.5 16v3.5H17M3.5 12h17" />
    </svg>
  )
}
export function ChevronDown() {
  return <svg className="ico ico--sm" viewBox="0 0 24 24" {...S}><path d="M5 9l7 7 7-7" /></svg>
}
export function ChevronRight() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M9 5l7 7-7 7" /></svg>
}
export function BulbIcon() {
  return (
    <svg className="ico" viewBox="0 0 24 24" {...S}>
      <path d="M9.5 17.5h5M10 21h4M12 3a6 6 0 0 1 3.6 10.8c-.6.5-.9 1.1-.9 1.7H9.3c0-.6-.3-1.2-.9-1.7A6 6 0 0 1 12 3z" />
    </svg>
  )
}
export function EyeIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></svg>
}
export function DownloadIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 20h16" /></svg>
}
export function BookmarkIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M6 3.5h12v17l-6-4-6 4z" /></svg>
}
export function PlusIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M12 5v14M5 12h14" /></svg>
}
export function ExternalIcon() {
  return <svg className="ico" viewBox="0 0 24 24" {...S}><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5.5H4.5V6H10" /></svg>
}
