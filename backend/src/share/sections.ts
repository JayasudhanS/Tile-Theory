import { z } from 'zod'

/*
  What may go into a share bundle (diagram §12 step 2).

  This schema exists because of a specific failure mode: a malformed section used
  to be ACCEPTED at share time and only blow up later, when the PDF was rendered
  — which is precisely when the client is watching the QR go up on the wall. A
  bad payload must fail at creation, with a message the owner can act on, not
  three steps later.

  Sections carry REFERENCES to catalogue entities, never copies, so PDFs always
  resolve against live data. A design is the one exception: it is the owner's own
  composition rather than a catalogue entity, so it travels inline.
*/

const id = z.string().min(1).max(64)

/* An item on a moodboard or Free Style canvas. */
const designItemSchema = z.object({
  id: z.string().max(64).optional(),
  kind: z.enum(['material', 'swatch', 'text']),
  productId: id.optional(),
  colour: z.string().max(32).optional(),
  text: z.string().max(200).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  w: z.number().optional(),
  h: z.number().optional(),
  rot: z.number().optional(),
  z: z.number().optional(),
  role: z.string().max(32).optional(),
  pattern: z.string().max(32).optional(),
  grout: z.union([z.number(), z.string()]).optional(),
}).passthrough()

/* `items` is required, not optional — a design without it crashed the renderer. */
const designSchema = z.object({
  id: id.optional(),
  kind: z.enum(['moodboard', 'freestyle']),
  name: z.string().max(120).optional(),
  items: z.array(designItemSchema).max(200),
})

export const shareSectionSchema = z.discriminatedUnion('kind', [
  /* `areaSqft`: for an estimate, the area this tile is wanted for. */
  z.object({ kind: z.literal('product'), productId: id, areaSqft: z.number().positive().max(1_000_000).optional(),
    /* The salesperson's own rate per sq ft, replacing the catalogue price for this share. */
    ratePerSqft: z.number().positive().max(10_000_000).optional() }),
  z.object({ kind: z.literal('collection'), collectionId: id }),
  z.object({ kind: z.literal('catalogue'), catalogueId: id }),
  /* A TTMockup mockup. Older clients also sent surface assignments; zod
     strips the key, since there are no surfaces left to assign. */
  z.object({ kind: z.literal('room'), roomId: id }),
  /* A mockup kept in Rendered Mockups (TT Moodboards). */
  z.object({ kind: z.literal('render'), renderId: id }),
  /* A room in TT Virtual Showroom: its picture and its tiles, shared as a mockup. */
  z.object({ kind: z.literal('showroom'), roomId: id }),
  z.object({ kind: z.literal('design'), design: designSchema }),
])

export type ShareSection = z.infer<typeof shareSectionSchema>

export const shareInputSchema = z.object({
  title: z.string().max(200).optional(),
  subtitle: z.string().max(300).optional(),
  clientName: z.string().max(120).optional(),
  projectName: z.string().max(120).optional(),
  clientPhone: z.string().max(30).optional(),
  clientAddress: z.string().max(300).optional(),
  expiresAt: z.string().datetime().nullish(),
  /* A Product Portfolio selection: 'details' or 'estimate' (see db/schema.ts shares.format). */
  format: z.enum(['details', 'estimate']).optional(),
  sections: z.array(shareSectionSchema)
    .min(1, 'nothing selected to share')
    .max(50, 'too many items in one share'),
})
