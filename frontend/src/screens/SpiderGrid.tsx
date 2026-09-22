import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import type { FacetKey } from '../data/types'
import { useFilterStore } from '../store/useFilterStore'
import './SpiderGrid.css'

/*
  SPIDERGRID (REFERENCE.md §9).

  A cascading attribute explorer. The reference reaches it from a web icon in
  the global bar and lays it out as three columns: pick a ROOT, pick one of that
  root's VALUES, then narrow again. The result is handed to iPanel — in the
  recording, choosing "800X1600 MM" leaves iPanel filtered to it.

  Two decisions where this goes further than the reference, both for the same
  reason — the reference's third column is an empty search box, which tells a
  salesperson nothing:

  · EVERY PILL CARRIES ITS COUNT. A drill-down whose steps do not say how much
    is behind them is a guessing game, and the whole point of standing at this
    screen with a client is to answer "how much do you have in that".
  · A value with nothing behind it is never offered. The counts come from the
    same repository.filter() the catalogue uses, so what this screen promises
    and what iPanel then shows cannot drift apart.
*/

const ROOTS: { key: FacetKey; label: string }[] = [
  { key: 'finish', label: 'Finish' },
  { key: 'size', label: 'Size' },
  { key: 'colour', label: 'Colour' },
  { key: 'type', label: 'Type' },
  { key: 'collection', label: 'Collection' },
]

const fmt = (facet: FacetKey, v: string) =>
  facet === 'size' ? `${v.replace('x', ' × ')} MM` : v

export function SpiderGrid() {
  const navigate = useNavigate()
  const setFilters = useFilterStore((s) => s.setFilters)

  const [root, setRoot] = useState<FacetKey | null>(null)
  const [value, setValue] = useState<string | null>(null)
  const [branch, setBranch] = useState<FacetKey | null>(null)
  const [q2, setQ2] = useState('')
  const [q3, setQ3] = useState('')

  /* Column two: every value of the chosen root, with how much sits behind it. */
  const values = useMemo(() => {
    if (!root) return []
    const q = q2.trim().toLowerCase()
    return repository.facetValues(root)
      .map((v) => ({ v, n: repository.filter([{ facet: root, value: v }], '').length }))
      .filter((x) => x.n > 0 && (!q || fmt(root, x.v).toLowerCase().includes(q)))
  }, [root, q2])

  /*
    Column three: the same question asked again inside the answer. Having chosen
    a size, "what finishes exist AT that size" is the next thing a client asks,
    and the count is the answer.
  */
  const branches = useMemo(() => {
    if (!root || !value || !branch) return []
    const q = q3.trim().toLowerCase()
    return repository.facetValues(branch)
      .map((v) => ({
        v,
        n: repository.filter([{ facet: root, value }, { facet: branch, value: v }], '').length,
      }))
      .filter((x) => x.n > 0 && (!q || fmt(branch, x.v).toLowerCase().includes(q)))
  }, [root, value, branch, q3])

  /* The handover. iPanel owns the catalogue; this screen only decides what it
     should be showing when the salesperson gets there. */
  const open = (extra?: { facet: FacetKey; value: string }) => {
    if (!root || !value) return
    setFilters(extra
      ? [{ facet: root, value }, { facet: extra.facet, value: extra.value }]
      : [{ facet: root, value }])
    navigate('/panel')
  }

  const total = root && value
    ? repository.filter([{ facet: root, value }], '').length
    : repository.totalCount()

  return (
    <div className="sg">
      <header className="sg__bar">
        <button className="sg__back" onClick={() => navigate(-1)} aria-label="Back">
          <BackIcon />
        </button>
        <span className="sg__brand"><WebIcon /> SpiderGrid</span>
        <span className="sg__count">{total} <em>products</em></span>
      </header>

      <div className="sg__cols">
        {/* ---------------------------------------------------- select roots */}
        <section className="sg__col">
          <div className="sg__colhead"><span>Select roots</span><GridIcon /></div>
          <div className="sg__list scroll">
            {ROOTS.map((r) => (
              <button
                key={r.key}
                className={`sg__root ${root === r.key ? 'is-on' : ''}`}
                onClick={() => { setRoot(r.key); setValue(null); setBranch(null); setQ2(''); setQ3('') }}
                aria-pressed={root === r.key}
              >
                {r.label}
                <em>{repository.facetValues(r.key).length}</em>
              </button>
            ))}
          </div>
        </section>

        {/* --------------------------------------------------------- values */}
        <section className={`sg__col ${root ? '' : 'is-idle'}`}>
          {root ? (
            <>
              <div className="sg__search">
                <SearchIcon />
                <input name="spider-search-level2" autoComplete="off" value={q2} onChange={(e) => setQ2(e.target.value)}
                  placeholder={`Search ${ROOTS.find((r) => r.key === root)!.label.toLowerCase()}…`} />
              </div>
              <div className="sg__list scroll">
                {values.map((x) => (
                  <div key={x.v} className={`sg__val ${value === x.v ? 'is-on' : ''}`}>
                    <button className="sg__valname"
                      onClick={() => { setValue(x.v); setBranch(null); setQ3('') }}>
                      {fmt(root, x.v)} <em>{x.n}</em>
                    </button>
                    {/* The magnifier is the shortcut: skip the third column and
                        go straight to the catalogue with this one filter. */}
                    <button className="sg__go"
                      onClick={() => { setValue(x.v); setFilters([{ facet: root, value: x.v }]); navigate('/panel') }}
                      aria-label={`Show ${fmt(root, x.v)} in iPanel`}>
                      <SearchIcon />
                    </button>
                  </div>
                ))}
                {values.length === 0 && <p className="sg__none">Nothing matches that.</p>}
              </div>
            </>
          ) : (
            <p className="sg__idle">Choose a root to begin.</p>
          )}
        </section>

        {/* ------------------------------------------------------- narrow it */}
        <section className={`sg__col ${value ? '' : 'is-idle'}`}>
          {value ? (
            <>
              <div className="sg__branches">
                {ROOTS.filter((r) => r.key !== root).map((r) => (
                  <button
                    key={r.key}
                    className={`sg__branch ${branch === r.key ? 'is-on' : ''}`}
                    onClick={() => { setBranch(r.key); setQ3('') }}
                    aria-pressed={branch === r.key}
                  >{r.label}</button>
                ))}
              </div>

              {branch ? (
                <>
                  <div className="sg__search">
                    <SearchIcon />
                    <input name="spider-search-level3" autoComplete="off" value={q3} onChange={(e) => setQ3(e.target.value)} placeholder="Search…" />
                  </div>
                  <div className="sg__list scroll">
                    {branches.map((x) => (
                      <div key={x.v} className="sg__val">
                        <button className="sg__valname"
                          onClick={() => open({ facet: branch, value: x.v })}>
                          {fmt(branch, x.v)} <em>{x.n}</em>
                        </button>
                        <button className="sg__go"
                          onClick={() => open({ facet: branch, value: x.v })}
                          aria-label={`Show ${fmt(branch, x.v)} in iPanel`}>
                          <SearchIcon />
                        </button>
                      </div>
                    ))}
                    {branches.length === 0 && <p className="sg__none">Nothing matches that.</p>}
                  </div>
                </>
              ) : (
                <p className="sg__idle">Narrow {fmt(root!, value)} by another attribute — or open it as it is.</p>
              )}

              <button className="sg__open" onClick={() => open()}>
                Open {total} products in iPanel <ArrowIcon />
              </button>
            </>
          ) : (
            <p className="sg__idle">Pick a value to narrow it further.</p>
          )}
        </section>
      </div>
    </div>
  )
}

const S = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}
function BackIcon() { return <svg viewBox="0 0 24 24" {...S}><path d="M15 5l-7 7 7 7" /></svg> }
function SearchIcon() { return <svg viewBox="0 0 24 24" {...S}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function ArrowIcon() { return <svg viewBox="0 0 24 24" {...S}><path d="M5 12h13M12.5 6l6 6-6 6" /></svg> }
function GridIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="7.5" height="7.5" rx="1.4" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.4" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.4" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.4" /></svg> }
/* The reference marks this module with a spider's web; the radiating threads
   are also the clearest picture of what the screen does. */
export function WebIcon() {
  return (
    <svg viewBox="0 0 24 24" {...S}>
      <path d="M12 2.5v19M2.5 12h19M5.2 5.2l13.6 13.6M18.8 5.2L5.2 18.8" />
      <path d="M12 6.4l4 5.6-4 5.6-4-5.6z" />
      <path d="M12 2.9l8 9.1-8 9.1-8-9.1z" />
    </svg>
  )
}
