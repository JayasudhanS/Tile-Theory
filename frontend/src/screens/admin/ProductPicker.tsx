import { useState, useMemo } from 'react'
import { repository } from '../../data/repository'
import { TileImage } from '../../components/TileImage'
import './ProductPicker.css'

/*
  Choosing which products belong to a brochure, a video or a collection.

  The catalogue runs to hundreds of tiles, so this is a SEARCH first and a list
  second — scrolling a wall of 111 identical-looking cards to find "Salina
  White" is not selection, it is hunting.

  Chosen items pin to the top as removable chips. Without that, an admin who has
  picked twelve products across three searches has no way to see what they have
  actually got, and the count alone does not tell them which twelve.
*/

export function ProductPicker({ value, onChange, max, label = 'Products', emptyNote }: {
  value: string[]
  onChange: (ids: string[]) => void
  max?: number
  /** What the chosen set is called — "Products", "Tiles used"… */
  label?: string
  /** Shown when nothing is chosen and nothing is being searched. */
  emptyNote?: string
}) {
  const [query, setQuery] = useState('')
  const all = repository.allProducts()

  const chosen = useMemo(
    () => value.map((id) => all.find((p) => p.id === id)).filter(Boolean),
    [value, all],
  )

  const q = query.trim().toLowerCase()
  const results = useMemo(() => {
    if (!q) return []
    return all
      .filter((p) => `${p.name} ${p.code}`.toLowerCase().includes(q))
      .slice(0, 40)
  }, [q, all])

  const atLimit = max !== undefined && value.length >= max

  const toggle = (id: string) => {
    if (value.includes(id)) onChange(value.filter((v) => v !== id))
    else if (!atLimit) onChange([...value, id])
  }

  return (
    <div className="ppick">
      <div className="ppick__head">
        <span className="ppick__label">
          {label} <em>{value.length}{max ? ` / ${max}` : ''}</em>
        </span>
        {value.length > 0 && (
          <button type="button" className="ppick__clear" onClick={() => onChange([])}>
            Clear all
          </button>
        )}
      </div>

      {chosen.length > 0 && (
        <div className="ppick__chosen">
          {chosen.map((p) => p && (
            <button
              type="button"
              key={p.id}
              className="ppick__chip"
              onClick={() => toggle(p.id)}
              aria-label={`Remove ${p.name}`}
            >
              <span className="ppick__chipface"><TileImage product={p} /></span>
              {p.name}
              <em aria-hidden>×</em>
            </button>
          ))}
        </div>
      )}

      <input name="product-picker-search" autoComplete="off"
        className="ppick__search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search a tile by name or code to add it"
        aria-label="Search products to add"
      />

      {q && (
        results.length === 0 ? (
          <p className="ppick__none">No tile matches “{query}”.</p>
        ) : (
          <div className="ppick__results">
            {results.map((p) => {
              const on = value.includes(p.id)
              return (
                <button
                  type="button"
                  key={p.id}
                  className={`ppick__row ${on ? 'is-on' : ''}`}
                  onClick={() => toggle(p.id)}
                  disabled={!on && atLimit}
                >
                  <span className="ppick__face"><TileImage product={p} /></span>
                  <span className="ppick__meta">
                    <strong>{p.name}</strong>
                    <small>{p.code}</small>
                  </span>
                  <span className="ppick__mark" aria-hidden>{on ? '✓' : '+'}</span>
                </button>
              )
            })}
          </div>
        )
      )}

      {!q && value.length === 0 && (
        <p className="ppick__none">{emptyNote ?? 'Search above to add the tiles this should contain.'}</p>
      )}
      {atLimit && <p className="ppick__none">That is the maximum for this item.</p>}
    </div>
  )
}
