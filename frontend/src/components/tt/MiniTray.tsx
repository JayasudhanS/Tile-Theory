import { repository } from '../../data/repository'
import { TileImage } from '../TileImage'
import { layoutOf } from '../../data/trayLayout'
import type { Design } from '../../data/types'
import trayArt from '../../assets/tt/tray.webp'
import './MiniTray.css'

/*
  A MOODBOARD AS IT WAS LAID — the same wooden tray as the builder, small
  enough for a card in the list. Samples sit exactly where the board was
  saved; a board made before the tray existed falls back to the standard
  arrangement, so every card reads the same way.
*/
export function MiniTray({ design, max = 8 }: { design: Pick<Design, 'items'>; max?: number }) {
  const sizeOf = (id: string) => repository.getProduct(id)?.size ?? ''
  const layout = layoutOf(design, sizeOf)
  const ids = layout.ids.slice(0, max)

  return (
    <span className="mtray" aria-hidden>
      <img className="mtray__art" src={trayArt} alt="" draggable={false} />
      <span className="mtray__floor">
        {ids.map((id, i) => {
          const tile = repository.getProduct(id)
          const r = layout.at[id]
          if (!tile || !r) return null
          return (
            <span key={id} className="mtray__piece" style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}>
              <TileImage product={tile} sampleSize={r.size || tile.size} />
              <b>{i + 1}</b>
            </span>
          )
        })}
      </span>
    </span>
  )
}
