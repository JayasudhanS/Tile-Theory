import sharp from 'sharp'
import { storage } from '../storage/index.js'
import * as rendersRepo from '../repo/renders.js'

/*
  Rendered mockups in a share.

  The share page and the PDF read catalogue entities from the in-memory cache,
  synchronously. Renders are not in it — they are made all day long and are
  nobody's catalogue — so the routes load them first and hand them in on the
  section: the record for the page, and for the PDF the picture itself as a
  JPEG (PDFKit draws JPEG and PNG, never the WebP the store keeps).

  Only KEPT renders travel. A draft or a deleted one simply drops out of the
  document rather than breaking it.
*/

interface Section { kind: string; renderId?: string; render?: unknown; renderImage?: Buffer }

export async function attachRenders(
  sections: Section[],
  opts: { withImages: boolean },
): Promise<void> {
  for (const s of sections) {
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
    if (s.kind !== 'render' || !s.renderId) continue
    const row = await rendersRepo.getRender(s.renderId)
    if (!row) return 'One of the mockups in this share has been deleted.'
    if (row.status !== 'saved') return 'Approve a mockup before sharing it.'
  }
  return null
}
