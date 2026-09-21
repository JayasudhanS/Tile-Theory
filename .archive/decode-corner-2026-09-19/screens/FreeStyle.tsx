import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Product, PatternKind } from '../data/types'
import { repository } from '../data/repository'
import { useDesignStore, productIdsOf } from '../store/useDesignStore'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { CountBadge } from '../components/CountBadge'
import { DesignCanvas } from '../components/DesignCanvas'
import { MaterialLibrary } from '../components/MaterialLibrary'
import { Slider } from './Moodboard'
import './FreeStyle.css'

/*
  FREE STYLE (spec §17, diagram §10c).

  Three columns exactly as specified: Material Library | Design Canvas | Selected
  Item. Top bar carries undo · redo · grid · reset. The canvas is the largest
  thing on screen because it is what the client is looking at.

  The ending matters: Reset · Cancel · Save · Submit. SUBMIT is the end of the
  pitch — it saves, freezes the composition and goes straight to the QR (spec
  §17), which is why it is the only filled button in the row.
*/

const PATTERNS: { key: PatternKind; label: string }[] = [
  { key: 'straight', label: 'Straight' },
  { key: 'brick', label: 'Brick' },
  { key: 'herringbone', label: 'Herringbone' },
]

export function FreeStyle() {
  const navigate = useNavigate()
  const [confirmCancel, setConfirmCancel] = useState(false)

  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const openShare = useShareStore((s) => s.openShare)
  const push = useToastStore((s) => s.push)

  const store = useDesignStore()
  const used = productIdsOf(store.items)

  const submit = () => {
    const design = store.save()
    openShare({ kind: 'design', design })
  }

  return (
    <div className="fs">
      <ModuleHeader
        title={store.name || 'Free Style'}
        kicker="Decode Corner"
        onBack={() => (store.dirty ? setConfirmCancel(true) : navigate('/deco'))}
        backLabel="Decode Corner"
        count={
          <CountBadge
            count={store.items.length}
            noun="pieces"
            suffix={`${used.length} product${used.length === 1 ? '' : 's'} used`}
          />
        }
      />

      <div className="fs__work">
        {/* LEFT — material library */}
        {!presentMode && (
          <MaterialLibrary
            title="Material Library"
            onPick={(p: Product) => store.addMaterial(p.id)}
            activeProductId={store.items.find((i) => i.id === store.selectedId)?.productId ?? null}
          />
        )}

        {/* CENTRE — the canvas */}
        <main className="fs__stage">
          {!presentMode && (
            <div className="fs__toolbar">
              <div className="fs__tools">
                <button className="tbtn" onClick={store.undo} disabled={store.past.length === 0}>Undo</button>
                <button className="tbtn" onClick={store.redo} disabled={store.future.length === 0}>Redo</button>
                <button className={`tbtn ${store.grid ? 'is-on' : ''}`} onClick={store.toggleGrid}>Grid</button>
                <button className="tbtn" onClick={store.reset} disabled={store.items.length === 0}>Reset</button>
              </div>
              <input name="design-name" autoComplete="off"
                className="fs__name"
                value={store.name}
                onChange={(e) => store.setName(e.target.value)}
                placeholder="Name this design"
              />
            </div>
          )}

          <div className="fs__canvaswrap">
            <div className="fs__canvas">
              <DesignCanvas
                items={store.items}
                selectedId={store.selectedId}
                editable={!presentMode}
                grid={store.grid}
                showGridLines
                onSelect={store.select}
                onBegin={store.begin}
                onPatch={store.patch}
                onOpenProduct={(id) => openProduct(id, 'freestyle')}
              />
              {store.items.length === 0 && !presentMode && (
                <div className="fs__empty">
                  <p>Blank canvas</p>
                  <span>Tap a material on the left and it lands here. Then move it, resize it, set the pattern and the grout.</span>
                </div>
              )}
            </div>
          </div>

          {!presentMode && (
            <div className="fs__endbar">
              <button className="btn btn--ghost" onClick={store.reset} disabled={store.items.length === 0}>Reset</button>
              <button className="btn btn--ghost" onClick={() => (store.dirty ? setConfirmCancel(true) : navigate('/deco'))}>
                Cancel
              </button>
              <button
                className="btn btn--ghost"
                disabled={store.items.length === 0}
                onClick={() => { const d = store.save(); push(`Saved “${d.name}”`) }}
              >
                Save
              </button>
              <button className="btn btn--primary fs__submit" disabled={store.items.length === 0} onClick={submit}>
                Submit → QR
              </button>
            </div>
          )}
        </main>

        {/* RIGHT — selected item properties */}
        {!presentMode && <SelectedItem />}
      </div>

      {confirmCancel && (
        <div className="fs__confirm" onClick={() => setConfirmCancel(false)}>
          <div className="fs__confirmbox" onClick={(e) => e.stopPropagation()}>
            <h3>Leave this design?</h3>
            <p>It has unsaved changes. The client is still looking at it.</p>
            <div className="fs__confirmrow">
              <button className="btn btn--ghost" onClick={() => setConfirmCancel(false)}>Stay</button>
              <button className="btn btn--ghost" onClick={() => { const d = store.save(); push(`Saved “${d.name}”`); navigate('/deco') }}>
                Save & leave
              </button>
              <button className="btn btn--primary" onClick={() => navigate('/deco')}>Discard</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SelectedItem() {
  const store = useDesignStore()
  const item = store.items.find((i) => i.id === store.selectedId)

  if (!item) {
    return (
      <aside className="fs__side">
        <span className="caps">Selected item</span>
        <p className="fs__sideempty">
          Tap a piece on the canvas to set its size, rotation, pattern and grout.
        </p>
      </aside>
    )
  }

  const product = item.productId ? repository.getProduct(item.productId) : undefined

  return (
    <aside className="fs__side scroll">
      <span className="caps">Selected item</span>

      {product ? (
        <>
          <div className="fs__sidename">{product.name}</div>
          <div className="fs__sidemeta">
            {product.code} · {product.size.replace('x', ' × ')} mm · {product.finish}
          </div>
          <button className="fs__sidelink" onClick={() => useUiStore.getState().openProduct(product.id, 'freestyle')}>
            Product information →
          </button>
        </>
      ) : (
        <div className="fs__sidename">{item.kind === 'swatch' ? 'Colour swatch' : 'Text label'}</div>
      )}

      <Slider label="Width" value={Math.round(item.w * 100)} min={4} max={140} step={1} suffix="%"
        onCommit={store.begin} onChange={(v) => store.patch(item.id, { w: v / 100 })} />
      <Slider label="Height" value={Math.round(item.h * 100)} min={4} max={140} step={1} suffix="%"
        onCommit={store.begin} onChange={(v) => store.patch(item.id, { h: v / 100 })} />
      <Slider label="Rotation" value={item.rot} min={-180} max={180} step={1} suffix="°"
        onCommit={store.begin} onChange={(v) => store.patch(item.id, { rot: v })} />

      {item.kind === 'material' && (
        <>
          <div className="fs__group">
            <span className="caps">Pattern</span>
            <div className="fs__patterns">
              {PATTERNS.map((p) => (
                <button
                  key={p.key}
                  className={`fs__pattern ${(item.pattern ?? 'straight') === p.key ? 'is-on' : ''}`}
                  onClick={() => store.commit(item.id, { pattern: p.key })}
                >
                  <PatternGlyph kind={p.key} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          <Slider label="Grout" value={item.grout ?? 0} min={0} max={3} step={1} suffix="mm"
            onCommit={store.begin} onChange={(v) => store.patch(item.id, { grout: v })} />
        </>
      )}

      <div className="fs__siderow">
        <button className="btn btn--tiny" onClick={() => store.bringForward(item.id)}>Bring forward</button>
        <button className="btn btn--tiny" onClick={() => store.sendBackward(item.id)}>Send back</button>
      </div>
      <div className="fs__siderow">
        <button className="btn btn--tiny" onClick={() => store.duplicate(item.id)}>Duplicate</button>
        <button className="btn btn--tiny btn--danger" onClick={() => store.remove(item.id)}>Delete</button>
      </div>
    </aside>
  )
}

function PatternGlyph({ kind }: { kind: PatternKind }) {
  const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }
  if (kind === 'straight') {
    return (
      <svg width="34" height="26" viewBox="0 0 34 26">
        <rect x="1" y="1" width="15" height="11" {...s} /><rect x="18" y="1" width="15" height="11" {...s} />
        <rect x="1" y="14" width="15" height="11" {...s} /><rect x="18" y="14" width="15" height="11" {...s} />
      </svg>
    )
  }
  if (kind === 'brick') {
    return (
      <svg width="34" height="26" viewBox="0 0 34 26">
        <rect x="1" y="1" width="15" height="11" {...s} /><rect x="18" y="1" width="15" height="11" {...s} />
        <rect x="-6" y="14" width="15" height="11" {...s} /><rect x="11" y="14" width="15" height="11" {...s} />
        <rect x="28" y="14" width="15" height="11" {...s} />
      </svg>
    )
  }
  return (
    <svg width="34" height="26" viewBox="0 0 34 26">
      <rect x="2" y="6" width="14" height="6" {...s} transform="rotate(45 9 9)" />
      <rect x="9" y="13" width="14" height="6" {...s} transform="rotate(-45 16 16)" />
      <rect x="18" y="6" width="14" height="6" {...s} transform="rotate(45 25 9)" />
    </svg>
  )
}
