import sharp from 'sharp'
import { storage } from '../storage/index.js'
import * as rendersRepo from '../repo/renders.js'
import { getRoom } from '../showroom/studioRooms.js'

/*
  Rendered mockups in a share.

  The share page and the PDF read catalogue entities from the in-memory cache,
  synchronously. Renders are not in it — they are made all day long and are
  nobody's catalogue — so the routes load them first and hand them in on the
  section: the record for the page, and for the PDF the picture itself as a
  JPEG (PDFKit draws JPEG and PNG, never the WebP the store keeps).

  Only KEPT renders travel. A draft or a deleted one simply drops out of the
  document rather than breaking it.

  A ROOM FROM TT VIRTUAL SHOWROOM (kind 'showroom') is shared the same way. It
  is a mockup that was approved into the showroom — a picture and the tiles it
  was made from — so here it is turned into exactly that: a 'render' section
  carrying the room's record. Everything downstream (the board pages, the
  client's page, the PDF, the tile codes) then needs no second code path.
*/

interface Section {
  kind: string
  renderId?: string
  roomId?: string
  render?: unknown
  renderImage?: Buffer
}

export async function attachRenders(
  sections: Section[],
  opts: { withImages: boolean },
): Promise<void> {
  for (const s of sections) {
    if (s.kind === 'showroom') {
      /* Whatever happens next it is a mockup from here on; a room that has
         since been removed simply has no render, and drops out of the document. */
      s.kind = 'render'
      const room = s.roomId ? await getRoom(s.roomId) : undefined
      if (!room) continue
      s.render = {
        id: room.id, name: room.name, description: room.description, imageKey: room.imageKey,
        source: room.source, placements: room.placements, productIds: room.productIds,
      }
      if (opts.withImages) {
        const bytes = await storage.get(`${room.imageKey}/full.webp`)
        if (bytes) s.renderImage = await sharp(bytes).jpeg({ quality: 86 }).toBuffer()
      }
      continue
    }

    if (s.kind !== 'render' || !s.renderId) continue
    const row = await rendersRepo.getRender(s.renderId)
    if (!row || row.status !== 'saved') continue
    s.render = rendersRepo.toApiRender(row)
    if (opts.withImages) {
      const bytes = await storage.get(`${row.imageKey}/full.webp`)
      if (bytes) s.renderImage = await sharp(bytes).jpeg({ quality: 86 }).toBuffer()
    }
  }
}

/** Refuses a share naming a render that is not kept — at creation, not at print. */
export async function renderSectionProblem(sections: Section[]): Promise<string | null> {
  for (const s of sections) {
    if (s.kind === 'showroom' && s.roomId) {
      if (!(await getRoom(s.roomId))) return 'That room is no longer in the showroom.'
      continue
    }
    if (s.kind !== 'render' || !s.renderId) continue
    const row = await rendersRepo.getRender(s.renderId)
    if (!row) return 'One of the mockups in this share has been deleted.'
    if (row.status !== 'saved') return 'Approve a mockup before sharing it.'
  }
  return null
}
