import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Design, Product } from '../data/types'
import { repository, getCatalogueVersion } from '../data/repository'
import { useDesignStore, productIdsOf, roleLabel } from '../store/useDesignStore'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { CountBadge } from '../components/CountBadge'
import { DesignCanvas } from '../components/DesignCanvas'
import { MaterialLibrary } from '../components/MaterialLibrary'
import { TileImage } from '../components/TileImage'
import './Moodboard.css'

/*
  MOODBOARD (spec §16, diagram §10b).

  Browse shows THREE BOARDS SIDE BY SIDE, which is the whole point of the screen:
  "I like the middle one more than the left one" is an easy thing for a client to
  say when they can see both at once, and a hard thing when they are swiping one
  at a time (spec §16). More than three scrolls sideways.

  Create uses the shared design engine, so a board and a Free Style layout are
  the same object with different framing.
*/

const SWATCH_COLOURS = ['#d9c8a8', '#9d9993', '#efece5', '#2b2824', '#6f8467', '#b4552b', '#7d8ea0', '#c9a227']

export function Moodboard() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // Arriving from a Product Information Panel with a material already placed
  // opens straight into the board rather than the gallery.
  const [mode, setMode] = useState<'browse' | 'edit'>(params.get('edit') ? 'edit' : 'browse')
  const [viewing, setViewing] = useState<Design | null>(null)

  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)
  const push = useToastStore((s) => s.push)

  const store = useDesignStore()
  const savedBoards = store.saved.filter((d) => d.kind === 'moodboard')
  const boards = useMemo<Design[]>(
    () => [...savedBoards, ...repository.seededMoodboards()],
    /* Seeded boards come from the catalogue, so a refresh must re-run this. */
    [savedBoards, getCatalogueVersion()],
  )

  /* ---------------- CREATE / EDIT ---------------- */
  if (mode === 'edit') {
    const used = productIdsOf(store.items)

    return (
      <div className="mb mb--edit">
        <ModuleHeader
          title={store.name || 'New moodboard'}
          kicker="Moodboard · create"
          onBack={() => { setMode('browse'); store.select(null) }}
          backLabel="Boards"
          count={
            <CountBadge
              count={store.items.length}
              noun="pieces"
              suffix={`${used.length} product${used.length === 1 ? '' : 's'} used`}
            />
          }
        />

        <div className="mb__work">
          {!presentMode && (
            <MaterialLibrary
              title="Material Library"
              onPick={(p: Product) => store.addMaterial(p.id, { w: 0.3, h: 0.3 })}
            />
          )}

          <main className="mb__stage">
            {!presentMode && (
              <div className="mb__toolbar">
                <div className="mb__tools">
                  <ToolBtn label="Undo" onClick={store.undo} disabled={store.past.length === 0} />
                  <ToolBtn label="Redo" onClick={store.redo} disabled={store.future.length === 0} />
                  <ToolBtn label="Grid" onClick={store.toggleGrid} active={store.grid} />
                  <ToolBtn label="Reset" onClick={store.reset} disabled={store.items.length === 0} />
                </div>

                <div className="mb__adders">
                  <span className="caps">Add</span>
                  <div className="mb__swatchrow">
                    {SWATCH_COLOURS.map((c) => (
                      <button key={c} className="mb__addswatch" style={{ background: c }}
                        onClick={() => store.addSwatch(c)} title="Add colour swatch" />
                    ))}
                  </div>
                  <button className="mb__addtext" onClick={() => store.addText('Label')}>
                    Text label
                  </button>
                </div>
              </div>
            )}

            <div className="mb__canvaswrap">
              <div className="mb__canvas">
                <DesignCanvas
                  items={store.items}
                  selectedId={store.selectedId}
                  editable={!presentMode}
                  grid={store.grid}
                  showGridLines
                  onSelect={store.select}
                  onBegin={store.begin}
                  onPatch={store.patch}
                  onOpenProduct={(id) => openProduct(id, 'moodboard')}
                />
                {store.items.length === 0 && !presentMode && (
                  <div className="mb__empty">
                    <p>Empty board</p>
                    <span>Tap a material on the left to place it. Add colour swatches and a label to finish the story.</span>
                  </div>
                )}
              </div>
            </div>
          </main>

          {!presentMode && (
            <aside className="mb__side">
              <SelectedPanel />
              <div className="mb__save">
                <input name="board-name" autoComplete="off"
                  className="mb__nameinput"
                  value={store.name}
                  onChange={(e) => store.setName(e.target.value)}
                  placeholder="Board name"
                />
                <button
                  className="btn btn--ghost"
                  onClick={() => { const d = store.save(); push(`Saved “${d.name}”`); setMode('browse') }}
                  disabled={store.items.length === 0}
                >
                  Save
                </button>
                <button
                  className="btn btn--primary"
                  disabled={store.items.length === 0}
                  onClick={() => {
                    const d = store.save()
                    openShare({ kind: 'design', design: d })
                  }}
                >
                  Share / QR
                </button>
              </div>
            </aside>
          )}
        </div>
      </div>
    )
  }

  /* ---------------- FULLSCREEN VIEW ---------------- */
  if (viewing) {
    const used = repository.productsIn(productIdsOf(viewing.items))
    return (
      <div className="mb mb--view">
        <ModuleHeader
          title={viewing.name}
          kicker="Moodboard"
          onBack={() => setViewing(null)}
          backLabel="Boards"
          count={<CountBadge count={used.length} noun="products used" />}
        />

        <div className="mb__viewbody">
          <div className="mb__viewcanvas">
            <div className="mb__canvas mb__canvas--view">
              <DesignCanvas
                items={viewing.items}
                editable={false}
                onOpenProduct={(id) => openProduct(id, 'moodboard')}
              />

              {/*
                The plate, composited INTO the board rather than living in a
                share sheet — the reference puts a brass nameplate and a QR at
                the foot of the finished board, captioned "Tap link to Share"
                (REFERENCE.md §8). The board is meant to be photographed or
                handed over with the code already part of it.

                The QR panel is a prompt, not a picture of a code. Drawing a
                decorative QR that scans to nothing would be worse than useless
                in front of a client — the real one is generated server-side
                when this is tapped.
              */}
              <button
                className="bplate"
                onClick={() => openShare({ kind: 'design', design: viewing })}
                title="Create a link and QR for this board"
              >
                <span className="bplate__text">
                  <strong>{viewing.name}</strong>
                  <em>{used.length} materials · HYBRID</em>
                </span>
                <span className="bplate__qr" aria-hidden>
                  <QrGlyph />
                </span>
                <span className="bplate__cta">Tap to share</span>
              </button>
            </div>
          </div>

          {!presentMode && (
            <aside className="mb__used">
              <div className="mb__usedhead">
                <span className="caps">Materials in this board</span>
                <span className="mb__usedcount">{used.length}</span>
              </div>
              <div className="mb__usedlist scroll">
                {used.map((p) => {
                  const item = viewing.items.find((i) => i.productId === p.id)
                  return (
                    <button key={p.id} className="mb__useditem" onClick={() => openProduct(p.id, 'moodboard')}>
                      <span className="mb__usedimg"><TileImage product={p} /></span>
                      <span className="mb__usedmeta">
                        <strong>{p.name}</strong>
                        <em>{roleLabel(item?.role)}</em>
                        <span>{p.code} · {p.size.replace('x', '×')}</span>
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="mb__viewactions">
                <button
                  className="btn btn--ghost"
                  onClick={() => { store.load(viewing); setViewing(null); setMode('edit') }}
                >
                  {viewing.seeded ? 'Edit a copy' : 'Edit board'}
                </button>
                <button
                  className="btn btn--primary"
                  onClick={() => openShare({ kind: 'design', design: viewing })}
                >
                  Share / QR
                </button>
              </div>
            </aside>
          )}
        </div>
      </div>
    )
  }

  /* ---------------- BROWSE ---------------- */
  return (
    <div className="mb">
      <ModuleHeader
        title="Moodboard"
        kicker="Decode Corner"
        onBack={() => navigate('/deco')}
        backLabel="Decode Corner"
        count={<CountBadge count={boards.length} noun="moodboards" />}
      />

      {!presentMode && (
        <div className="mb__browsebar">
          <p className="mb__hint">Three boards side by side — compare, don't swipe.</p>
          <button
            className="btn btn--primary"
            onClick={() => { store.startNew('moodboard'); setMode('edit') }}
          >
            + New board
          </button>
        </div>
      )}

      <div className="mb__row scroll">
        {boards.map((b, i) => {
          const used = productIdsOf(b.items)
          return (
            <button
              key={b.id}
              className="mb__card"
              style={{ animationDelay: `${i * 50}ms` }}
              onClick={() => setViewing(b)}
            >
              <div className="mb__cardcanvas">
                <DesignCanvas items={b.items} editable={false} />
              </div>
              <div className="mb__cardfoot">
                <div>
                  <div className="mb__cardname">{b.name}</div>
                  <div className="mb__cardmeta">
                    {used.length} products{b.seeded ? '' : ' · saved on this iPad'}
                  </div>
                </div>
              </div>
            </button>
          )
        })}

        {boards.length === 0 && (
          <div className="mb__nozero">
            <p>No boards yet.</p>
            <button className="btn btn--primary" onClick={() => { store.startNew('moodboard'); setMode('edit') }}>
              Create the first board
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/* Properties for the selected piece — the same idea as Free Style's right rail,
   trimmed to what a moodboard actually needs. */
function SelectedPanel() {
  const store = useDesignStore()
  const item = store.items.find((i) => i.id === store.selectedId)

  if (!item) {
    return (
      <div className="mb__props mb__props--empty">
        <span className="caps">Selected piece</span>
        <p>Tap a piece on the board to move, resize, rotate or layer it.</p>
      </div>
    )
  }

  const product = item.productId ? repository.getProduct(item.productId) : undefined

  return (
    <div className="mb__props">
      <span className="caps">Selected piece</span>
      <div className="mb__propname">
        {product ? product.name : item.kind === 'swatch' ? 'Colour swatch' : 'Text label'}
      </div>

      {item.kind === 'text' && (
        <input name="board-label" autoComplete="off"
          className="mb__nameinput"
          value={item.text ?? ''}
          onChange={(e) => store.patch(item.id, { text: e.target.value })}
          placeholder="Label"
        />
      )}

      {item.kind === 'material' && (
        <div className="mb__roles">
          {(['main', 'secondary', 'decorative'] as const).map((r) => (
            <button
              key={r}
              className={`mb__role ${item.role === r ? 'is-on' : ''}`}
              onClick={() => store.commit(item.id, { role: r })}
            >
              {r === 'main' ? 'Main' : r === 'secondary' ? 'Support' : 'Accent'}
            </button>
          ))}
        </div>
      )}

      <Slider label="Rotation" value={item.rot} min={-180} max={180} step={1} suffix="°"
        onChange={(v) => store.patch(item.id, { rot: v })} onCommit={store.begin} />

      <div className="mb__proprow">
        <button className="btn btn--tiny" onClick={() => store.bringForward(item.id)}>Bring forward</button>
        <button className="btn btn--tiny" onClick={() => store.sendBackward(item.id)}>Send back</button>
      </div>
      <div className="mb__proprow">
        <button className="btn btn--tiny" onClick={() => store.duplicate(item.id)}>Duplicate</button>
        <button className="btn btn--tiny btn--danger" onClick={() => store.remove(item.id)}>Delete</button>
      </div>
    </div>
  )
}

export function Slider({ label, value, min, max, step, suffix, onChange, onCommit }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  onChange: (v: number) => void
  onCommit?: () => void
}) {
  return (
    <label className="mslider">
      <span className="mslider__top">
        <span>{label}</span>
        <em>{value}{suffix}</em>
      </span>
      <input name="board-slider"
        type="range"
        min={min} max={max} step={step} value={value}
        onPointerDown={onCommit}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

function ToolBtn({ label, onClick, disabled, active }: {
  label: string
  onClick: () => void
  disabled?: boolean
  active?: boolean
}) {
  return (
    <button className={`tbtn ${active ? 'is-on' : ''}`} onClick={onClick} disabled={disabled}>
      {label}
    </button>
  )
}

/*
  A QR's outline — the three finder squares and a scatter of modules.

  Deliberately NOT a scannable code. It marks where the real one will be, and
  the real one is generated server-side when the board is shared. A decorative
  code that scans to nothing, held up in front of a client, is the worst of
  both worlds.
*/
function QrGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M3 3h7v7H3V3zm2 2v3h3V5H5z" />
      <path d="M14 3h7v7h-7V3zm2 2v3h3V5h-3z" />
      <path d="M3 14h7v7H3v-7zm2 2v3h3v-3H5z" />
      <path d="M14 14h2.5v2.5H14V14zm4.5 0H21v2.5h-2.5V14zM14 18.5h2.5V21H14v-2.5zm4.5 0H21V21h-2.5v-2.5z" />
    </svg>
  )
}
