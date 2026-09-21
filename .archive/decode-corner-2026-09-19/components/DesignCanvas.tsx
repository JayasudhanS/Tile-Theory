import { useRef, useCallback } from 'react'
import type { DesignItem } from '../data/types'
import { repository } from '../data/repository'
import { TileSurface } from './TileSurface'
import './DesignCanvas.css'

/*
  THE DESIGN CANVAS — the surface Moodboard and Free Style both work on.

  Everything is expressed as a fraction of the canvas box, so the composition the
  owner builds on the iPad is the same composition on the cast screen and in the
  PDF. Nothing here is measured in pixels.

  Touch first (spec §25): drag to move, corner handles to resize, a single handle
  above the piece to rotate. Handles are sized for fingers, not cursors, and they
  disappear entirely in Present Mode so the client sees only the design.

  One gesture is one undo step: `onBegin` fires on pointer-down, then moves patch
  without recording. Undo in front of a client should step back a whole action.
*/

const GRID_DIV = 24 // snap resolution when the grid is on

export function DesignCanvas({
  items,
  selectedId,
  editable = true,
  grid = false,
  showGridLines = false,
  onSelect,
  onBegin,
  onPatch,
  onOpenProduct,
  surfaceWidthMm,
  className,
}: {
  items: DesignItem[]
  selectedId?: string | null
  editable?: boolean
  grid?: boolean
  showGridLines?: boolean
  onSelect?: (id: string | null) => void
  onBegin?: () => void
  onPatch?: (id: string, patch: Partial<DesignItem>) => void
  /** Tap-and-hold a material to open the Product Information Panel (spec §15). */
  onOpenProduct?: (productId: string) => void
  /*
    The real width the whole canvas represents, in millimetres. When set (an
    board knows its real size), tiles are laid at true scale — a
    600 mm tile across a 1200 mm panel reads as two tiles, not ten. Free Style
    has no real-world size, so it omits this and falls back to a zoom heuristic.
  */
  surfaceWidthMm?: number
  className?: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const holdTimer = useRef<number>()

  const snap = useCallback(
    (n: number) => (grid ? Math.round(n * GRID_DIV) / GRID_DIV : n),
    [grid],
  )

  /* One pointer handler drives move, resize and rotate — they differ only in
     how the delta is applied. */
  const startGesture = (
    e: React.PointerEvent,
    item: DesignItem,
    mode: 'move' | 'rotate' | ResizeCorner,
  ) => {
    if (!editable) return
    e.preventDefault()
    e.stopPropagation()
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return

    onSelect?.(item.id)
    onBegin?.()

    const startX = e.clientX
    const startY = e.clientY
    const origin = { ...item }
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture?.(e.pointerId)

    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / box.width
      const dy = (ev.clientY - startY) / box.height

      if (mode === 'move') {
        onPatch?.(item.id, {
          x: clamp(snap(origin.x + dx), -0.4, 1.4),
          y: clamp(snap(origin.y + dy), -0.4, 1.4),
        })
        return
      }

      if (mode === 'rotate') {
        const cx = box.left + (origin.x + origin.w / 2) * box.width
        const cy = box.top + (origin.y + origin.h / 2) * box.height
        const angle = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90
        // Snap to 15° while the grid is on — keeps compositions square.
        onPatch?.(item.id, { rot: grid ? Math.round(angle / 15) * 15 : Math.round(angle) })
        return
      }

      const r = resize(origin, mode, dx, dy, snap)
      onPatch?.(item.id, r)
    }

    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const ordered = [...items].sort((a, b) => a.z - b.z)

  return (
    <div
      ref={boxRef}
      className={`dcanvas ${showGridLines && grid ? 'dcanvas--grid' : ''} ${className ?? ''}`}
      onPointerDown={() => editable && onSelect?.(null)}
    >
      {ordered.map((item) => {
        const selected = editable && item.id === selectedId
        return (
          <div
            key={item.id}
            className={`ditem ${selected ? 'is-selected' : ''} ${editable ? 'is-editable' : ''}`}
            style={{
              left: `${item.x * 100}%`,
              top: `${item.y * 100}%`,
              width: `${item.w * 100}%`,
              height: `${item.h * 100}%`,
              transform: `rotate(${item.rot}deg)`,
              zIndex: item.z + 1,
            }}
            onPointerDown={(e) => {
              startGesture(e, item, 'move')
              // Hold opens the product — the library gesture, repeated here.
              if (item.kind === 'material' && item.productId && onOpenProduct) {
                const pid = item.productId
                holdTimer.current = window.setTimeout(() => onOpenProduct(pid), 550)
              }
            }}
            onPointerUp={() => clearTimeout(holdTimer.current)}
            onPointerCancel={() => clearTimeout(holdTimer.current)}
            onPointerMove={() => clearTimeout(holdTimer.current)}
            onClick={(e) => {
              e.stopPropagation()
              if (!editable && item.kind === 'material' && item.productId) {
                onOpenProduct?.(item.productId)
              }
            }}
          >
            <ItemBody item={item} surfaceWidthMm={surfaceWidthMm} />

            {selected && (
              <>
                <span className="ditem__frame" />
                <button className="dhandle dhandle--rot"
                  onPointerDown={(e) => startGesture(e, item, 'rotate')} aria-label="Rotate" />
                {(['nw', 'ne', 'se', 'sw'] as ResizeCorner[]).map((c) => (
                  <button key={c} className={`dhandle dhandle--${c}`}
                    onPointerDown={(e) => startGesture(e, item, c)} aria-label={`Resize ${c}`} />
                ))}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ItemBody({ item, surfaceWidthMm }: { item: DesignItem; surfaceWidthMm?: number }) {
  if (item.kind === 'swatch') {
    return <div className="ditem__swatch" style={{ background: item.colour }} />
  }
  if (item.kind === 'text') {
    return (
      <div className="ditem__text">
        <span>{item.text}</span>
      </div>
    )
  }
  const product = item.productId ? repository.getProduct(item.productId) : undefined
  if (!product) {
    // A design referencing a product that has left the catalogue must say so
    // rather than render an empty box (spec §14 rule 1).
    return <div className="ditem__missing">Product no longer in catalogue</div>
  }
  /*
    How many tile widths span this item. With a real surface size, derive it
    from the product's true tile width so the laying pattern matches reality;
    otherwise fall back to a zoom heuristic for the free canvas.
  */
  const tileWidthMm = parseInt(product.size, 10) || 600
  const tilesAcross = surfaceWidthMm
    ? Math.max(1, Math.round((surfaceWidthMm * item.w) / tileWidthMm))
    : Math.max(1, Math.round(item.w * 10))

  return (
    <TileSurface
      product={product}
      pattern={item.pattern ?? 'straight'}
      grout={item.grout ?? 0}
      tilesAcross={tilesAcross}
      className="ditem__surface"
    />
  )
}

type ResizeCorner = 'nw' | 'ne' | 'se' | 'sw'

/* Resize from the dragged corner, keeping the opposite corner pinned. */
function resize(
  o: DesignItem,
  corner: ResizeCorner,
  dx: number,
  dy: number,
  snap: (n: number) => number,
): Partial<DesignItem> {
  const MIN = 0.04
  let { x, y, w, h } = o
  if (corner === 'se') { w = o.w + dx; h = o.h + dy }
  if (corner === 'ne') { w = o.w + dx; h = o.h - dy; y = o.y + dy }
  if (corner === 'sw') { w = o.w - dx; x = o.x + dx; h = o.h + dy }
  if (corner === 'nw') { w = o.w - dx; x = o.x + dx; h = o.h - dy; y = o.y + dy }

  // Pin the opposite edge when a drag would invert the box.
  if (w < MIN) { if (corner === 'sw' || corner === 'nw') x = o.x + o.w - MIN; w = MIN }
  if (h < MIN) { if (corner === 'nw' || corner === 'ne') y = o.y + o.h - MIN; h = MIN }

  return { x: snap(x), y: snap(y), w: snap(w), h: snap(h) }
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
