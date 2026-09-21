import { useId, useMemo } from 'react'
import type { Product, PatternKind } from '../data/types'
import { tileFaceUri, tileAspect } from './TileImage'

/*
  A product laid as a SURFACE rather than shown as a picture — tiled, with a
  laying pattern and a grout line.

  This is the single renderer behind every place a material is "applied": the
  Free Style canvas and Moodboard fields. One implementation means a
  herringbone with a 2mm grout looks identical in both, and in the PDF the
  client downloads.

  Tile proportions come from the product's real size (600×1200 lays as 1:2), so
  the pattern on screen matches the pattern that would be laid.
*/

export function TileSurface({
  product,
  pattern = 'straight',
  grout = 0,
  tilesAcross = 4,
  rounded = 0,
  className,
}: {
  product: Product
  pattern?: PatternKind
  grout?: number
  /** How many tile widths span the box — the zoom level of the laying pattern. */
  tilesAcross?: number
  rounded?: number
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const face = useMemo(() => tileFaceUri(product), [product.id])
  const aspect = tileAspect(product)

  // Pattern cell in a 100-wide user space; height follows the real tile ratio.
  const tw = 100 / Math.max(1, tilesAcross)
  const th = tw / aspect
  const g = grout * 0.5 // grout in the same user space; 0–3 reads as a hairline to a clear joint

  const groutColour = 'rgba(72,66,58,0.55)'

  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ width: '100%', height: '100%', display: 'block', borderRadius: rounded || undefined }}
      aria-label={`${product.name} laid ${pattern}`}
      role="img"
    >
      <defs>
        {pattern === 'straight' && (
          <pattern id={`p${uid}`} width={tw} height={th} patternUnits="userSpaceOnUse">
            <rect width={tw} height={th} fill={groutColour} />
            <image href={face} x={g / 2} y={g / 2} width={tw - g} height={th - g} preserveAspectRatio="none" />
          </pattern>
        )}

        {pattern === 'brick' && (
          // Two courses; the second offset by half a tile, with a wrap piece so
          // the joint continues across the cell boundary.
          <pattern id={`p${uid}`} width={tw} height={th * 2} patternUnits="userSpaceOnUse">
            <rect width={tw} height={th * 2} fill={groutColour} />
            <image href={face} x={g / 2} y={g / 2} width={tw - g} height={th - g} preserveAspectRatio="none" />
            <image href={face} x={tw / 2 + g / 2} y={th + g / 2} width={tw - g} height={th - g} preserveAspectRatio="none" />
            <image href={face} x={-tw / 2 + g / 2} y={th + g / 2} width={tw - g} height={th - g} preserveAspectRatio="none" />
          </pattern>
        )}

        {pattern === 'herringbone' && (
          // Classic 90° herringbone: planks at ±45°, interlocking in an L.
          // Drawn oversized inside the cell and clipped by the pattern tile.
          <pattern id={`p${uid}`} width={tw * 2} height={tw * 2} patternUnits="userSpaceOnUse">
            <rect width={tw * 2} height={tw * 2} fill={groutColour} />
            <g>
              <image href={face} x={g / 2} y={g / 2} width={tw * 2 - g} height={tw - g}
                preserveAspectRatio="none" transform={`rotate(45 ${tw} ${tw})`} />
              <image href={face} x={g / 2} y={tw + g / 2} width={tw * 2 - g} height={tw - g}
                preserveAspectRatio="none" transform={`rotate(-45 ${tw} ${tw})`} />
            </g>
          </pattern>
        )}
      </defs>

      <rect width="100" height="100" fill={`url(#p${uid})`} />
    </svg>
  )
}
