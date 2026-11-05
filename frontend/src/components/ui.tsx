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
