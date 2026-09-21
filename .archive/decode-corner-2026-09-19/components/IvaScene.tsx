import { useId } from 'react'
import type { Product } from '../data/types'
import type { SceneSpec } from '../data/iva'
import { tileFaceUri, tileAspect } from './TileImage'

/*
  The IVA picture: a one-point-perspective interior composed from the
  interpretation, with the chosen product laid on the described surface.

  It is a mood-setting impression and the surrounding UI labels it as one. Scale,
  grout and lighting here are approximations, exactly as the spec insists they be
  described (spec §18).
*/

const W = 1600
const H = 1000

const PALETTES: Record<string, { wall: string; ceiling: string; ambient: string; glow: string; ink: string }> = {
  warm:   { wall: '#e8ddcd', ceiling: '#f2e9db', ambient: 'rgba(196,124,54,.16)', glow: '#ffd9a0', ink: 'rgba(60,44,28,.30)' },
  cool:   { wall: '#e2e5e6', ceiling: '#eef0f1', ambient: 'rgba(80,110,140,.13)', glow: '#dcecff', ink: 'rgba(40,52,62,.30)' },
  bright: { wall: '#eeece6', ceiling: '#f7f5f0', ambient: 'rgba(255,255,255,.10)', glow: '#fffaf0', ink: 'rgba(50,46,40,.28)' },
  dim:    { wall: '#3b3730', ceiling: '#2c2924', ambient: 'rgba(0,0,0,.32)', glow: '#ffbe72', ink: 'rgba(0,0,0,.45)' },
}

export function IvaScene({ product, spec, className }: {
  product: Product
  spec: SceneSpec
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const pal = PALETTES[spec.light]
  const face = tileFaceUri(product)
  const aspect = tileAspect(product)

  // One-point perspective: the back wall sits centred, everything converges on it.
  const bx = W * 0.24, by = H * 0.20, bw = W * 0.52, bh = H * 0.46
  const floorTop = by + bh
  const dark = spec.light === 'dim'

  const floorRows = buildFloorRows(floorTop, H)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} preserveAspectRatio="xMidYMid slice"
      role="img" aria-label={`Impression of a ${spec.room} with ${product.name}`}>
      <defs>
        {/* Floor rows — tiles grow toward the viewer. */}
        {spec.target === 'floor' && floorRows.map((r, i) => {
          const tw = 300 * r.scale
          const th = Math.max(5, (tw / aspect) * 0.8)
          return (
            <pattern key={i} id={`if${uid}-${i}`} width={tw} height={th} patternUnits="userSpaceOnUse"
              patternTransform={`translate(${i % 2 ? tw / 2 : 0} 0)`}>
              <rect width={tw} height={th} fill="rgba(60,54,48,.5)" />
              <image href={face} x="1" y="1" width={tw - 2} height={th - 2} preserveAspectRatio="none" />
            </pattern>
          )
        })}

        {/* Back wall tiling */}
        {spec.target === 'wall' && (
          <pattern id={`iw${uid}`} width="150" height={150 / aspect} patternUnits="userSpaceOnUse">
            <rect width="150" height={150 / aspect} fill="rgba(60,54,48,.5)" />
            <image href={face} x="1.5" y="1.5" width="147" height={150 / aspect - 3} preserveAspectRatio="none" />
          </pattern>
        )}

        <clipPath id={`floorclip${uid}`}>
          <path d={`M0 ${H} L${bx} ${floorTop} L${bx + bw} ${floorTop} L${W} ${H} Z`} />
        </clipPath>

        <linearGradient id={`depth${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={dark ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.26)'} />
          <stop offset="1" stopColor="rgba(0,0,0,.02)" />
        </linearGradient>
        <radialGradient id={`glow${uid}`} cx="50%" cy="34%" r="62%">
          <stop offset="0" stopColor={pal.glow} stopOpacity={dark ? '.34' : '.30'} />
          <stop offset="1" stopColor={pal.glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`side${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="rgba(0,0,0,.30)" />
          <stop offset="1" stopColor="rgba(0,0,0,.04)" />
        </linearGradient>
      </defs>

      {/* ceiling */}
      <path d={`M0 0 L${W} 0 L${bx + bw} ${by} L${bx} ${by} Z`} fill={pal.ceiling} />
      <path d={`M0 0 L${W} 0 L${bx + bw} ${by} L${bx} ${by} Z`} fill="url(#side${uid})" opacity=".25" />

      {/* side walls */}
      <path d={`M0 0 L${bx} ${by} L${bx} ${floorTop} L0 ${H} Z`} fill={pal.wall} />
      <path d={`M0 0 L${bx} ${by} L${bx} ${floorTop} L0 ${H} Z`} fill={`url(#side${uid})`} />
      <path d={`M${W} 0 L${bx + bw} ${by} L${bx + bw} ${floorTop} L${W} ${H} Z`} fill={pal.wall} />
      <path d={`M${W} 0 L${bx + bw} ${by} L${bx + bw} ${floorTop} L${W} ${H} Z`}
        fill={`url(#side${uid})`} transform={`translate(${W} 0) scale(-1 1)`} style={{ transformOrigin: 'center' }} opacity=".7" />

      {/* back wall */}
      <rect x={bx} y={by} width={bw} height={bh} fill={pal.wall} />
      {spec.target === 'wall' && <rect x={bx} y={by} width={bw} height={bh} fill={`url(#iw${uid})`} />}

      {/* floor */}
      <g clipPath={`url(#floorclip${uid})`}>
        {spec.target === 'floor' ? (
          floorRows.map((r, i) => (
            <rect key={i} x="0" y={r.y} width={W} height={r.h} fill={`url(#if${uid}-${i})`} />
          ))
        ) : (
          <rect x="0" y={floorTop} width={W} height={H - floorTop} fill={dark ? '#2e2b26' : '#d8d2c6'} />
        )}
        <rect x="0" y={floorTop} width={W} height={H - floorTop} fill={`url(#depth${uid})`} />
      </g>

      {/* furniture for the interpreted room */}
      <Furniture room={spec.room} bx={bx} by={by} bw={bw} bh={bh} floorTop={floorTop} ink={pal.ink} glow={pal.glow} />

      {/* light */}
      <rect x="0" y="0" width={W} height={H} fill={`url(#glow${uid})`} />
      <rect x="0" y="0" width={W} height={H} fill={pal.ambient} />
    </svg>
  )
}

function buildFloorRows(top: number, bottom: number) {
  const rows: { y: number; h: number; scale: number }[] = []
  const N = 10
  const depth = bottom - top
  for (let i = 0; i < N; i++) {
    const t0 = Math.pow(i / N, 2.0)
    const t1 = Math.pow((i + 1) / N, 2.0)
    rows.push({
      y: top + depth * t0,
      h: depth * (t1 - t0) + 1,
      scale: 0.16 + 0.84 * Math.pow((i + 0.5) / N, 1.4),
    })
  }
  return rows
}

function Furniture({ room, bx, by, bw, bh, floorTop, ink, glow }: {
  room: SceneSpec['room']
  bx: number; by: number; bw: number; bh: number; floorTop: number
  ink: string; glow: string
}) {
  const cx = bx + bw / 2
  const soft = 'rgba(255,255,255,.10)'

  switch (room) {
    case 'lobby':
      return (
        <g>
          {/* reception desk */}
          <rect x={cx - bw * 0.30} y={floorTop - bh * 0.06} width={bw * 0.60} height={bh * 0.30} rx="8" fill={ink} />
          <rect x={cx - bw * 0.32} y={floorTop - bh * 0.09} width={bw * 0.64} height={bh * 0.05} rx="6" fill={soft} />
          {/* pendant cluster */}
          {[-0.18, 0, 0.18].map((o, i) => (
            <g key={i}>
              <line x1={cx + bw * o} y1={by} x2={cx + bw * o} y2={by + bh * 0.24} stroke={ink} strokeWidth="3" />
              <circle cx={cx + bw * o} cy={by + bh * 0.28} r={bh * 0.045} fill={glow} opacity=".85" />
            </g>
          ))}
        </g>
      )
    case 'kitchen':
      return (
        <g>
          <rect x={bx + bw * 0.06} y={by + bh * 0.10} width={bw * 0.88} height={bh * 0.26} rx="6" fill={ink} opacity=".55" />
          <rect x={cx - bw * 0.34} y={floorTop - bh * 0.02} width={bw * 0.68} height={bh * 0.34} rx="8" fill={ink} />
          <rect x={cx - bw * 0.36} y={floorTop - bh * 0.05} width={bw * 0.72} height={bh * 0.055} rx="6" fill={soft} />
          {[-0.15, 0.15].map((o, i) => (
            <g key={i}>
              <line x1={cx + bw * o} y1={by} x2={cx + bw * o} y2={by + bh * 0.30} stroke={ink} strokeWidth="3" />
              <path d={`M${cx + bw * o - 26} ${by + bh * 0.38} L${cx + bw * o} ${by + bh * 0.30} L${cx + bw * o + 26} ${by + bh * 0.38} Z`} fill={ink} />
            </g>
          ))}
        </g>
      )
    case 'restaurant':
      return (
        <g>
          <rect x={bx + bw * 0.04} y={floorTop - bh * 0.18} width={bw * 0.92} height={bh * 0.20} rx="10" fill={ink} opacity=".5" />
          {[-0.28, 0, 0.28].map((o, i) => (
            <g key={i}>
              <ellipse cx={cx + bw * o} cy={floorTop + bh * 0.16} rx={bw * 0.10} ry={bh * 0.035} fill={ink} />
              <line x1={cx + bw * o} y1={by + bh * 0.02} x2={cx + bw * o} y2={by + bh * 0.30} stroke={ink} strokeWidth="3" />
              <circle cx={cx + bw * o} cy={by + bh * 0.33} r={bh * 0.035} fill={glow} opacity=".9" />
            </g>
          ))}
        </g>
      )
    case 'bedroom':
      return (
        <g>
          <rect x={cx - bw * 0.30} y={floorTop - bh * 0.04} width={bw * 0.60} height={bh * 0.34} rx="10" fill={ink} />
          <rect x={cx - bw * 0.26} y={by + bh * 0.52} width={bw * 0.52} height={bh * 0.20} rx="8" fill={ink} opacity=".6" />
          {[-0.36, 0.36].map((o, i) => (
            <rect key={i} x={cx + bw * o - 26} y={floorTop + bh * 0.06} width="52" height={bh * 0.10} rx="5" fill={ink} opacity=".6" />
          ))}
        </g>
      )
    case 'office':
      return (
        <g>
          <rect x={cx - bw * 0.34} y={floorTop - bh * 0.02} width={bw * 0.68} height={bh * 0.26} rx="6" fill={ink} />
          <rect x={bx + bw * 0.10} y={by + bh * 0.16} width={bw * 0.30} height={bh * 0.22} rx="4" fill={soft} />
          <rect x={bx + bw * 0.60} y={by + bh * 0.16} width={bw * 0.30} height={bh * 0.22} rx="4" fill={soft} />
        </g>
      )
    case 'retail':
      return (
        <g>
          {[-0.30, 0.30].map((o, i) => (
            <rect key={i} x={cx + bw * o - bw * 0.10} y={by + bh * 0.30} width={bw * 0.20} height={bh * 0.68} rx="4" fill={ink} opacity=".55" />
          ))}
          <rect x={cx - bw * 0.14} y={floorTop + bh * 0.04} width={bw * 0.28} height={bh * 0.16} rx="6" fill={ink} />
        </g>
      )
    default: // living
      return (
        <g>
          <rect x={cx - bw * 0.32} y={floorTop - bh * 0.02} width={bw * 0.64} height={bh * 0.26} rx="12" fill={ink} />
          <rect x={cx - bw * 0.28} y={floorTop - bh * 0.10} width={bw * 0.56} height={bh * 0.12} rx="10" fill={ink} opacity=".6" />
          <rect x={cx - bw * 0.12} y={floorTop + bh * 0.18} width={bw * 0.24} height={bh * 0.07} rx="5" fill={ink} opacity=".7" />
          <line x1={cx + bw * 0.42} y1={by} x2={cx + bw * 0.42} y2={by + bh * 0.26} stroke={ink} strokeWidth="3" />
          <circle cx={cx + bw * 0.42} cy={by + bh * 0.30} r={bh * 0.04} fill={glow} opacity=".85" />
        </g>
      )
  }
}
