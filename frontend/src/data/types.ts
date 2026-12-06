/*
  Tile Theory shared data model — ONE catalogue, referenced everywhere.

  These types mirror the backend contract exactly (backend/src/data/catalogue.js).
  A "Material" in DECO COVER is not a new entity: it is a Product playing a
  placeable role. Every module resolves back to these types so a rename or spec
  change propagates once and shows everywhere (spec §14 rule 1).
*/

export type ProductStatus = 'published' | 'draft'

export interface Product {
  id: string
  name: string
  code: string
  collectionId: string

  /*
    THE THREE THE ADMIN CLASSIFIES (Product Portfolio).

    `brand`    — who makes it.
    `category` — where it may be laid: "Floor & wall", "Floor only", "Wall only",
                 or whatever the showroom decides in the admin portal.
    `pattern`  — 'endless' (the face runs on across tiles) or 'random' (each
                 tile differs), or '' while it has not been tagged.

    Optional here because the bundled snapshot the app boots from predates
    them; the server always sends all three, and every screen falls back to
    "—" rather than inventing a value.
  */
  brand?: string
  category?: string
  pattern?: string

  type: string
  /* The face — glossy, matt, rough. ONE field: `surface` used to sit
     beside it holding the same idea in different words, and nobody could
     say which of the two to fill in. */
  finish: string
  colour: string
  /** The format this row is: what the laying planner measures. */
  size: string
  /** Every format it is made in. The portfolio lists them all. */
  sizes?: string[]
  /** Every face it is made in — matt, glossy, carved. Its own is among them. */
  finishes?: string[]
  /** The tile photographed again, in the order the admin set. Stacked in
      the portfolio, they show whether the face runs on or changes. */
  images?: string[]
  thickness: string
  description: string
  variantGroup?: string
  status: ProductStatus

  /*
    Uploaded photography. Both null until an asset is attached, in which case
    every renderer falls back to the generated face — so a partly photographed
    catalogue shows a mix rather than holes.

    They are two DIFFERENT uploads doing different jobs:
      imageKey   — the product photograph, shown on cards and in PDFs
      textureKey — the seamlessly tileable surface, repeated across a floor,
                   a wall or a design canvas
  */
  imageKey?: string | null
  textureKey?: string | null
  /*
    The material INSTALLED, rather than the material itself — a slab on a
    reception wall. The portfolio panel shows it under "In a room", because a
    customer looking at three metres of marble is really asking where it goes.
  */
  applicationKey?: string | null

  /*
    Whole rupees, and what they buy. A slab is quoted per PANEL because that is
    the unit a customer buys; a tile is quoted per square foot.

    Null means genuinely unpriced — a sample, or a range quoted on request — and
    every screen must say so rather than printing a confident zero.
  */
  price?: number | null
  priceUnit?: 'panel' | 'sqft' | 'sqm'

  /*
    Whether the showroom can supply it, as the admin last said. '' is "not
    said" — the portfolio shows nothing rather than guessing "in stock".
    The note carries the specifics: "40 boxes", "next batch 10 Oct".
  */
  availability?: Availability
  availabilityNote?: string
  /** What the photograph shows: one tile (default), or several tiles already laid. */
  faceShows?: 'single' | 'laid'
}

export type Availability = '' | 'in-stock' | 'low-stock' | 'out-of-stock' | 'made-to-order'

export const AVAILABILITY_LABEL: Record<Exclude<Availability, ''>, string> = {
  'in-stock': 'In stock',
  'low-stock': 'Low stock',
  'out-of-stock': 'Out of stock',
  'made-to-order': 'Made to order',
}

export interface Collection {
  id: string
  name: string
  story: string
  sizes: string[]
}

export interface Catalogue {
  id: string
  title: string
  kind: 'collection' | 'full'
  collectionId: string | null
  productIds: string[]
}

export interface Video {
  id: string
  title: string
  durationLabel: string
  file: string
  collectionId: string
  productIds: string[]
}

export type FacetKey =
  | 'collection' | 'brand' | 'category' | 'pattern'
  | 'type' | 'colour' | 'finish' | 'size'
  | 'availability'

export interface ActiveFilter {
  facet: FacetKey
  value: string
}

/* ---- TTMockup ---- */

/*
  A MOCKUP — one picture of a finished room, filed under a category, with a
  description the Details button shows. Still called Room in code because the
  API and old share links say rooms; everywhere a person reads it, it is a
  mockup.

  It used to carry surfaces a tile could be laid on, a mask per surface and a
  generated fallback room. All of that was removed at the owner's request.
*/
export interface Room {
  id: string
  name: string
  /** Living room, Bathroom, Kitchen… — whatever the admin filed it under. */
  category: string
  description: string
  /*
    TWO DIFFERENT PICTURES, because they are shown two different ways.

    `renderKey` is THE MOCKUP — a flat picture, framed like a photograph.
    TTMockup shows it; a mockup without one has nothing to show and is left
    out of the gallery.

    `panoKey` is an optional 360° EQUIRECTANGULAR at 2:1, which the panorama
    viewer maps onto the inside of a sphere. An equirectangular shown flat is
    stretched everywhere except the horizon, and a flat picture wrapped on a
    sphere bends the room, so one key cannot serve both.
  */
  renderKey?: string | null
  panoKey?: string | null
  /** The tiles used in it, picked in the admin from the Product Portfolio. */
  productIds: string[]
}

/* ---- Designs: the shared geometry behind Moodboard, Free Style and panels ---- */

export type ItemKind = 'material' | 'swatch' | 'text'
export type PatternKind = 'straight' | 'brick' | 'herringbone'
export type ItemRole = 'main' | 'secondary' | 'decorative'

/*
  One placed piece. Coordinates are FRACTIONS of the canvas box (0–1), never
  pixels, so a design renders identically on the iPad, on the cast display and in
  the PDF the client downloads.
*/
export interface DesignItem {
  id: string
  kind: ItemKind
  productId?: string
  colour?: string
  text?: string
  x: number
  y: number
  w: number
  h: number
  rot: number
  z: number
  role?: ItemRole
  pattern?: PatternKind
  /** Grout line in arbitrary units, 0–3; only meaningful for materials. */
  grout?: number
  /** A moodboard sample on the wooden tray (see data/trayLayout.ts). */
  tray?: boolean
  /** The tile size the sample stands for, in mm: "600x1200". */
  size?: string
  /** Where the USER put this tile in the room (Floor, Walls, Feature wall, …); absent = not yet said. */
  surface?: string
}

export type DesignKind = 'moodboard' | 'freestyle'

export interface Design {
  id: string
  kind: DesignKind
  name: string
  /** A moodboard's number, given by the server — shown as MB-007. */
  number?: number | null
  items: DesignItem[]
  /** Seeded boards ship with the app; owner-made designs are saved on device. */
  seeded?: boolean
  createdAt: string | null
}

/* ---- Share (diagram §12) ---- */

/* What the owner chose to include. References only — never copies of product
   data — so the client's page and PDF resolve against the live catalogue. */
export type ShareSection =
  /* `areaSqft`: the area this tile is wanted for, in an estimate. */
  | { kind: 'product'; productId: string; areaSqft?: number; ratePerSqft?: number }
  | { kind: 'collection'; collectionId: string }
  | { kind: 'catalogue'; catalogueId: string }
  /* A TTMockup mockup: the picture and what was said about it. */
  | { kind: 'room'; roomId: string }
  /* Designs travel with their geometry, because the owner composed them during
     the visit — but every piece inside still references a product by id, so
     the specs in the PDF resolve against the live catalogue. */
  | { kind: 'design'; design: Design }
  /* A mockup kept in Rendered Mockups (TT Moodboards). */
  | { kind: 'render'; renderId: string }
  /* A room in TT Virtual Showroom: its picture and its tiles, shared as a mockup. */
  | { kind: 'showroom'; roomId: string }

/* ---- TT Moodboards: mockups made from a board ---- */

export type RenderSource = 'moodboard' | 'freestyle' | 'iva'

export interface Render {
  id: string
  source: RenderSource
  status: 'draft' | 'saved'
  /** The generated picture. */
  imageKey: string
  /** The client's own room, when Free Style was given a photo of one. */
  roomImageKey: string | null
  name: string
  description: string
  productIds: string[]
  /** Which tile the AI was asked to put where. */
  placements: { surface: string; productId: string; size?: string }[]
  boardId: string | null
  /** The TTMockup mockup and the showroom room made from this picture, if any. */
  mockupId?: string | null
  showroomRoomId?: string | null
  provider: string
  createdBy: string | null
  createdAt: string
  /** True when the local SAMPLE generator made it (no AI connected). */
  sample?: boolean
  /** True when the picture was finished on the way in. Kept for the record; the app does not announce it. */
  enhanced?: boolean
  enhancedBy?: 'realesrgan' | 'sharpen' | 'fast' | null
  /*
    What the picture was drawn to, when the AI invented the room: the room's
    size (from the description, or the usual size of such a room) and how many
    floor tiles it holds. Absent for a client's own room photo.
  */
  scale?: {
    room: { widthM: number; depthM: number; heightM: number; label: string; stated: boolean }
    floor: { size: string; across: number; deep: number; total: number } | null
  } | null
}

export interface ShareResult {
  id: string
  url: string
  qr: string
  createdAt: string
}
