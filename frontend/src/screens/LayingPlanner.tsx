import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { repository } from '../data/repository'
import type { Product } from '../data/types'
import { MaterialLibrary } from '../components/MaterialLibrary'
import { TileImage } from '../components/TileImage'
import './LayingPlanner.css'

/*
  THE LAYING PLANNER — rebuilt to the recording (REFERENCE.md §9), frame at 7:56.

  Three columns and no header bar:

    · sizes, a scrolling column of pills, the chosen one WHITE
    · VERTICAL / HORIZONTAL / TILE ROTATE, then the tiles in the wall as a
      vertical strip of stills
    · the stage: Random and Render as dark pills, a gold "Add More Tiles",
      two rows of grout swatches with a custom picker, a hairline, and the
      graph-paper canvas

  THE CANVAS IS GRAPH PAPER, which is what the reference actually draws. Both
  frames — 600x600 empty and 600x1200 filled — show the same ~16 × 11 lattice,
  so the number of cells does NOT come from the panel size there. What does
  follow the size here is the cell's SHAPE: a 600×600 gives square cells, a
  600×1200 laid horizontally gives cells twice as wide as they are tall. That
  keeps the reference's look and still answers the only question the screen is
  for — what will this size look like laid out.

  The reference labels these VERTICLE and HORIZANTAL. Spelled correctly here;
  a typo in a client-facing showroom app is a defect, not a detail to copy.
*/

/*
  The canvas keeps its SHAPE and roughly its cell COUNT whatever panel is
  chosen — which is what the reference does, its lattice reading ~16 × 11 for
  both 600x600 and 600x1200. What changes is the proportion of a cell.
*/
const WALL_ASPECT = 1.5
const CELL_TARGET = 176

/* The two rows of grout the reference shows, in its order. */
const GROUT_ROW_1 = ['#141414', '#2F2B27', '#4A3728', '#C6C6C6', '#DCCFC6', '#EFEFEF']
const GROUT_ROW_2 = ['#6E3B22', '#8A5433', '#FFFFFF', '#D2D2D2', '#DFD4C6']

type Orient = 'vertical' | 'horizontal'

const dims = (size: string): [number, number] => {
  const [a, b] = size.toLowerCase().split('x').map((n) => parseInt(n, 10))
  return [a || 600, b || 600]
}

export function LayingPlanner() {
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const sizes = useMemo(() => repository.facetValues('size'), [])
  const [size, setSize] = useState(() => sizes[0] ?? '600x1200')
  const [orient, setOrient] = useState<Orient>('horizontal')
  const [rotated, setRotated] = useState(false)
  const [picked, setPicked] = useState<Product[]>([])
  const [grout, setGrout] = useState('#8C8C8C')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [cells, setCells] = useState<string[]>([])
  const custom = useRef<HTMLInputElement>(null)

  /* Tiles handed over from iPanel. The size follows the first of them, because
     a wall is laid in one size and arriving on another shows an empty wall. */
  useEffect(() => {
    const ids = (params.get('tiles') ?? '').split(',').filter(Boolean)
    if (ids.length === 0) return
    const ps = ids.map((id) => repository.getProduct(id)).filter(Boolean) as Product[]
    if (ps.length === 0) return
    setSize(ps[0].size)
    setPicked(ps.filter((p) => p.size === ps[0].size))
  }, [params])

  const pool = useMemo(
    () => repository.filter([{ facet: 'size', value: size }], ''),
    [size],
  )

  /* Derived, never synchronised — an effect on [size] closes over the previous
     one and empties a wall the moment iPanel hands tiles to it. */
  const inWall = useMemo(
    () => (picked.length > 0 ? picked.filter((p) => p.size === size) : []),
    [picked, size],
  )

  /*
    The lattice. Columns are fixed so the canvas keeps the reference's density;
    the CELL takes the panel's proportion, and the row count falls out of it so
    the wall stays roughly 3:2 whatever is selected.
  */
  const [cellW, cellH] = useMemo(() => {
    const [w, h] = dims(size)
    return orient === 'vertical' ? [w, h] : [h, w]
  }, [size, orient])

  /*
    Solve for a lattice of about CELL_TARGET cells whose overall shape is
    WALL_ASPECT while each cell keeps the panel proportion.

      cols/rows = WALL_ASPECT ÷ (cellW/cellH)   and   cols × rows ≈ CELL_TARGET

    A first attempt fixed the columns at 16 and solved only for rows, which for
    a 200×1200 laid flat asked for 64 rows of 6:1 slivers — physically correct
    and visually useless. Solving both keeps 600×600 at 16 × 11, as the
    reference draws it, and a 200×1200 at 7 × 26.
  */
  const [cols, rows] = useMemo(() => {
    const k = WALL_ASPECT / (cellW / cellH)
    const r = Math.sqrt(CELL_TARGET / k)
    return [
      Math.max(3, Math.min(30, Math.round(k * r))),
      Math.max(3, Math.min(30, Math.round(r))),
    ]
  }, [cellW, cellH])

  const lay = (shuffle: boolean) => {
    const src = inWall.length > 0 ? inWall : pool.slice(0, 5)
    if (src.length === 0) { setCells([]); return }
    const n = cols * rows
    const out: string[] = []
    for (let i = 0; i < n; i++) {
      out.push(shuffle
        ? src[Math.floor(Math.random() * src.length)].id
        : src[i % src.length].id)
    }
    setCells(out)
  }

  useEffect(() => { lay(false) /* eslint-disable-next-line */ }, [cols, rows, cellW, cellH, inWall.length])

  const strip = inWall.length > 0 ? inWall : pool.slice(0, 5)

  return (
    <div className="lay">
      {/* --------------------------------------------------- panel sizes */}
      <section className="lay__sizes">
        <button className="lay__back" onClick={() => navigate(-1)} aria-label="Back">
          <BackIcon />
        </button>
        <div className="lay__sizelist scroll">
          {sizes.map((s) => (
            <button
              key={s}
              className={`laypill ${size === s ? 'is-on' : ''}`}
              onClick={() => setSize(s)}
              aria-pressed={size === s}
            >
              {s.replace('x', 'X')}
            </button>
          ))}
        </div>
      </section>

      {/* ----------------------------------------- orientation + the tiles */}
      <section className="lay__orient">
        <button className={`laypill ${orient === 'vertical' ? 'is-on' : ''}`}
          onClick={() => setOrient('vertical')} aria-pressed={orient === 'vertical'}>Vertical</button>
        <button className={`laypill ${orient === 'horizontal' ? 'is-on' : ''}`}
          onClick={() => setOrient('horizontal')} aria-pressed={orient === 'horizontal'}>Horizontal</button>
        <button className={`laypill ${rotated ? 'is-on' : ''}`}
          onClick={() => setRotated((v) => !v)} aria-pressed={rotated}>Tile rotate</button>

        <div className="lay__strip scroll">
          {strip.map((p) => (
            <button
              key={p.id}
              className="lay__still"
              onClick={() => setPicked((x) => x.filter((y) => y.id !== p.id))}
              title={inWall.length > 0 ? `Remove ${p.name}` : p.name}
            >
              <TileImage product={p} />
            </button>
          ))}
          {pool.length === 0 && <p className="lay__none">No product is made at this size.</p>}
        </div>
      </section>

      {/* --------------------------------------------------------- the stage */}
      <section className="lay__stage">
        <div className="lay__tools">
          <div className="lay__acts">
            <button className="lay__act" onClick={() => lay(true)} disabled={pool.length === 0}>
              <SunIcon /> Random
            </button>
            <button className="lay__act" onClick={() => lay(false)} disabled={pool.length === 0}>
              <ArrowIcon /> Render
            </button>
          </div>

          {/* Two rows, as the reference lays them out: the greys and neutrals
              above, the browns and whites below, then the custom picker. */}
          <div className="lay__grouts" role="group" aria-label="Grout colour">
            <div className="lay__groutrow">
              {GROUT_ROW_1.map((c) => (
                <button key={c} className={`lay__grout ${grout === c ? 'is-on' : ''}`}
                  style={{ backgroundColor: c }} onClick={() => setGrout(c)}
                  aria-label={`Grout ${c}`} aria-pressed={grout === c} />
              ))}
              {/* No grout at all — the tiles butt together. */}
              <button className={`lay__grout lay__grout--none ${grout === 'none' ? 'is-on' : ''}`}
                onClick={() => setGrout('none')} aria-label="No grout" aria-pressed={grout === 'none'} />
              <button className="lay__groutadd" onClick={() => custom.current?.click()} aria-label="Add a colour">
                <PlusIcon />
              </button>
            </div>
            <div className="lay__groutrow">
              {GROUT_ROW_2.map((c) => (
                <button key={c} className={`lay__grout ${grout === c ? 'is-on' : ''}`}
                  style={{ backgroundColor: c }} onClick={() => setGrout(c)}
                  aria-label={`Grout ${c}`} aria-pressed={grout === c} />
              ))}
              {/*
                The rainbow disc is a real colour input, not a picture of one —
                it opens the platform picker, so any grout the client names can
                actually be shown rather than approximated from six swatches.
              */}
              <label className="lay__grout lay__grout--wheel" title="Custom grout colour">
                <input ref={custom} name="grout-colour" type="color" value={grout === 'none' ? '#8C8C8C' : grout}
                  onChange={(e) => setGrout(e.target.value)} aria-label="Custom grout colour" />
              </label>
              <button className="lay__groutadd" onClick={() => custom.current?.click()} aria-label="Add a colour">
                <PlusIcon />
              </button>
            </div>
          </div>
        </div>

        <button className="lay__add" onClick={() => setPickerOpen(true)} disabled={pool.length === 0}>
          Add More Tiles
        </button>

        <span className="lay__hr" aria-hidden />

        <div className="lay__wallbox">
          <div
            className="lay__grid"
            style={{
              gridTemplateColumns: `repeat(${cols}, 1fr)`,
              /* The wall's aspect as a NUMBER, so the stylesheet can fit it
                 inside the stage on whichever axis runs out first. */
              ['--a' as string]: (cols * cellW) / (rows * cellH),
              /* 'none' collapses the gap rather than painting a colour. */
              gap: grout === 'none' ? '0px' : '1px',
              backgroundColor: grout === 'none' ? 'transparent' : grout,
            }}
          >
            {Array.from({ length: cols * rows }, (_, i) => {
              const p = cells[i] ? repository.getProduct(cells[i]) : undefined
              return (
                <span key={i} className={`lay__cell ${rotated && i % 2 === 1 ? 'is-turned' : ''}`}>
                  {p ? <TileImage product={p} /> : null}
                </span>
              )
            })}
          </div>
        </div>
      </section>

      {pickerOpen && (
        <div className="lay__picker">
          <div className="lay__pickerscrim" onClick={() => setPickerOpen(false)} />
          <div className="lay__pickerbody">
            <MaterialLibrary
              title={`Tiles at ${size.replace('x', ' × ')}`}
              pool={pool}
              onPick={(p) => setPicked((x) => (x.some((y) => y.id === p.id) ? x : [...x, p]))}
            />
            <button className="lay__pickerdone" onClick={() => setPickerOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  )
}

const S = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}
function BackIcon() { return <svg viewBox="0 0 24 24" {...S}><path d="M20 12H4M10 6l-6 6 6 6" /></svg> }
function ArrowIcon() { return <svg viewBox="0 0 24 24" {...S}><path d="M4 12h15M13 6l6 6-6 6" /></svg> }
/* The reference marks Random with a small sun. */
function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" {...S}>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M12 2.6v2.4M12 19v2.4M2.6 12h2.4M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
    </svg>
  )
}
function PlusIcon() { return <svg viewBox="0 0 24 24" {...S}><circle cx="12" cy="12" r="9" /><path d="M12 8.4v7.2M8.4 12h7.2" /></svg> }
