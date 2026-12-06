import { sqliteTable, text, integer, real, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core'

/*
  Tile Theory database schema.

  Two shapes of data live here and they are treated differently on purpose:

  · RELATIONAL — products, collections, mockups. These are queried,
    filtered and counted from several directions, so they get real columns,
    foreign keys and indexes.

  · DOCUMENTS — the items on a moodboard or a Free Style design. These are
    read and written whole and never
    queried by inner field, so they are stored as JSON. Modelling every canvas
    item as a row would buy nothing and cost joins on every render.

  Join tables exist only where the relationship is genuinely traversed both ways
  (which catalogues feature this product / which products are in this catalogue).
*/

/* ------------------------------------------------------------------ catalogue */

export const collections = sqliteTable('collections', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  story: text('story').notNull().default(''),
  /** Available sizes, e.g. ["600x600","600x1200"] */
  sizes: text('sizes', { mode: 'json' }).$type<string[]>().notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull(),
  collectionId: text('collection_id').notNull().references(() => collections.id, { onDelete: 'restrict' }),

  /*
    WHO MAKES IT. A showroom carries more than one label, and the first thing a
    client asks about an unfamiliar tile is whose it is. Defaults to the house
    brand so an existing catalogue reads correctly the moment this column
    exists, and the admin changes it per tile.
  */
  brand: text('brand').notNull().default('Varmora'),
  /*
    WHERE IT MAY BE LAID — floor, wall, or both. The admin's own
    classification, not a derived one: whether a 9mm tile is fit for a floor is
    a decision about the product, and only the people selling it can make it.
    Empty until they do, and every screen says "—" rather than guessing.
  */
  category: text('category').notNull().default(''),
  /*
    ENDLESS or RANDOM: whether the face repeats continuously across tiles or
    varies tile to tile. It changes how a floor is laid and what a client
    should expect to see, so it is a tag the admin sets, not a guess.
  */
  pattern: text('pattern').notNull().default(''),

  type: text('type').notNull(),
  /*
    FINISH IS THE ONLY WORD FOR THE FACE — glossy, matt, rough, and whatever
    else this showroom says. There used to be a `surface` column beside it
    holding Matt / Polished / Structured while `finish` held Natural / Honed /
    Lappato: two fields, one meaning, and nobody could say which to fill in.
  */
  finish: text('finish').notNull(),
  colour: text('colour').notNull(),
  /*
    `size` is the format this row IS — the one iMockup lays and the laying
    planner measures. `sizes` is every format the tile is MADE in, because a
    tile is rarely sold in one: the portfolio lists them all, and a showroom
    should not have to invent a separate product per format to say so.
  */
  size: text('size').notNull(),
  sizes: text('sizes', { mode: 'json' }).$type<string[]>().notNull().default([]),
  /*
    And the same for the FACE. `finish` is the one this row is; `finishes` is
    every face the tile is made in, because the same body comes matt, glossy
    and carved, and a showroom should no more invent a product per finish
    than it does per format.
  */
  finishes: text('finishes', { mode: 'json' }).$type<string[]>().notNull().default([]),
  thickness: text('thickness').notNull(),
  description: text('description').notNull().default(''),

  /** Products sharing a variantGroup are each other's "other variants". */
  variantGroup: text('variant_group'),

  /*
    Draft products are invisible to the client-facing counts and to every
    module; only the admin area sees them (spec §13a rule 4).
  */
  status: text('status', { enum: ['published', 'draft'] }).notNull().default('published'),

  /*
    Object-storage keys for real photography. Null means "not supplied yet",
    which is what drives the procedural fallback and the admin's
    "6 missing textures" count.
  */
  imageKey: text('image_key'),
  textureKey: text('texture_key'),
  /*
    The material INSTALLED — a slab on a reception wall rather than the slab
    itself. The portfolio panel shows it under "In a room", because a
    customer looking at 1.6 × 3.2 metres of marble is really asking where it
    goes. Falls back to the collection's own shot when a panel has none.
  */
  applicationKey: text('application_key'),

  /*
    Price, in whole rupees, and what it buys.

    Stored as an INTEGER rather than a formatted string: the moment it is text,
    it cannot be sorted, filtered by range, or totalled into a quotation, and
    somebody ends up parsing "Rs. 3,499" back into a number. Formatting is a
    display decision and belongs at the edge.

    Null means genuinely unpriced — a sample, or a range the showroom quotes on
    request — and the UI says so rather than printing a confident zero.
  */
  price: integer('price'),
  priceUnit: text('price_unit', { enum: ['panel', 'sqft', 'sqm'] }).notNull().default('panel'),
  /*
    Whether the showroom can supply it, as the admin last said. Empty until an
    admin sets it: a tile nobody has checked is not shown as "In stock", which
    a client would take as a promise.
  */
  availability: text('availability', { enum: ['', 'in-stock', 'low-stock', 'out-of-stock', 'made-to-order'] })
    .notNull().default(''),
  /** A few words beside it — "next batch 10 Oct", "only 40 boxes left". */
  availabilityNote: text('availability_note').notNull().default(''),
  /*
    WHAT THE PHOTOGRAPH SHOWS. 'single' — the picture is ONE tile at its stated
    size, whatever is printed on it (a 300 mm tile whose face carries a lattice
    of diamonds is still one 300 mm tile). 'laid' — the picture is several
    tiles already laid (a sheet of hexagons, a mosaic), and each repeat in it
    is one tile. Pixels cannot tell a printed lattice from laid tiles, so the
    admin says which; the AI lays the tile accordingly (ai/mockups.ts).
  */
  faceShows: text('face_shows', { enum: ['single', 'laid'] }).notNull().default('single'),

  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => ({
  byCollection: index('products_collection_idx').on(t.collectionId),
  byStatus: index('products_status_idx').on(t.status),
  /*
    UNIQUE, not a plain index. The product code is what a client reads back to
    a supplier when they order, so two rows sharing one code is a commercial
    error, not merely untidy data.

    createProduct() checks the code is free before inserting, but a check
    followed by an insert is not atomic: two admins saving at once, or a bulk
    import run twice, both pass the check and both write. Only the database can
    settle that, so it does.
  */
  byCode: uniqueIndex('products_code_idx').on(t.code),
  /* The portfolio's filter rail hits these constantly. */
  byFacets: index('products_facets_idx').on(t.colour, t.finish, t.size),
}))

/*
  A TILE'S OTHER PHOTOGRAPHS, in order.

  One photograph cannot show a patterned tile: whether the face runs on across
  tiles (endless) or changes from tile to tile (random) is only visible in
  several of them together, which is exactly how the portfolio stacks these.
  Any number, admin-ordered, and they go when the product goes.
*/
export const productImages = sqliteTable('product_images', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  storageKey: text('storage_key').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
}, (t) => ({
  byProduct: index('product_images_product_idx').on(t.productId, t.sortOrder),
}))

/* ------------------------------------------------------------------ iShelf */

export const catalogues = sqliteTable('catalogues', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  kind: text('kind', { enum: ['collection', 'full'] }).notNull(),
  collectionId: text('collection_id').references(() => collections.id, { onDelete: 'set null' }),
  /** Set when a real PDF is uploaded; null means generate it from catalogue data. */
  fileKey: text('file_key'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const catalogueProducts = sqliteTable('catalogue_products', {
  catalogueId: text('catalogue_id').notNull().references(() => catalogues.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.catalogueId, t.productId] }),
  byProduct: index('catalogue_products_product_idx').on(t.productId),
}))

export const videos = sqliteTable('videos', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  durationLabel: text('duration_label').notNull().default(''),
  /** Filename under assets/videos, or an object-storage key once uploaded. */
  fileKey: text('file_key').notNull(),
  collectionId: text('collection_id').references(() => collections.id, { onDelete: 'set null' }),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const videoProducts = sqliteTable('video_products', {
  videoId: text('video_id').notNull().references(() => videos.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.videoId, t.productId] }),
  byProduct: index('video_products_product_idx').on(t.productId),
}))

/* ------------------------------------------------------------------ TTMockup */

/*
  A MOCKUP — one picture of a finished room, and what to say about it.

  The table is still called `rooms` (and the API still says rooms) so share
  links and asset keys minted before the rename keep working; everywhere a
  person reads it, it is a mockup.

  It used to be a room a tile could be LAID into: a set of surfaces, a mask per
  surface painted over the photograph, the tile each surface opened with, and a
  horizon for the floor's perspective. The owner asked for all of that to go —
  a mockup is now the picture itself, a name, a category and a description.
  The surfaces, masks and saved arrangements were backed up to .data/ before
  their tables were dropped (scripts/migrate-ttmockup.ts).
*/
export const rooms = sqliteTable('rooms', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Living room, Bathroom, Kitchen… — whatever the admin files it under. */
  category: text('category').notNull(),
  /** What the Details button in TTMockup shows. Was `story`. */
  description: text('description').notNull().default(''),
  /*
    TWO DIFFERENT PICTURES, because they are shown two different ways.

    renderKey is THE MOCKUP — an ordinary flat picture of the room, framed like
    a photograph. It is what TTMockup shows, and a mockup without one has
    nothing to show.

    panoKey is an optional 360° EQUIRECTANGULAR at 2:1, which the panorama
    viewer maps onto the inside of a sphere. An equirectangular shown flat is
    stretched everywhere except the horizon, and a flat picture wrapped on a
    sphere bends the room, so one column cannot serve both.
  */
  renderKey: text('render_key'),
  panoKey: text('pano_key'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/*
  The tiles a mockup shows, in the order the admin listed them. TTMockup's
  Details lists them, and "More details" opens the Product Portfolio on exactly
  these. Deleting a tile or a mockup takes its rows with it.
*/
export const roomProducts = sqliteTable('room_products', {
  roomId: text('room_id').notNull().references(() => rooms.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.roomId, t.productId] }),
  byProduct: index('room_products_product_idx').on(t.productId),
}))

/* ------------------------------------------------------- TT Moodboards renders */

/*
  A MOCKUP MADE FROM A BOARD — by the AI, in TT Moodboards.

  Every generation lands here as a DRAFT, so the preview has an id to approve,
  regenerate or throw away. Approving one from Free Style or Try IVA Custom
  makes it 'saved': it then appears in Rendered Mockups and can be shared.
  Approving one from an admin's Moodboard turns it into a TTMockup mockup
  instead and this row goes. Drafts nobody approved are cleared after a day.

  The tiles are a JSON list rather than a join: a render is a record of what
  was asked for at the time, and a tile deleted since simply no longer
  resolves — the picture still shows it.
*/
export const renders = sqliteTable('renders', {
  id: text('id').primaryKey(),
  source: text('source', { enum: ['moodboard', 'freestyle', 'iva'] }).notNull(),
  status: text('status', { enum: ['draft', 'saved'] }).notNull().default('draft'),
  /** The generated picture (an asset of kind 'room'). */
  imageKey: text('image_key').notNull(),
  /** Try IVA Custom: the client's own room photograph it was made from. */
  roomImageKey: text('room_image_key'),
  name: text('name').notNull().default(''),
  description: text('description').notNull().default(''),
  /** The board's tiles, in board order. */
  productIds: text('product_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
  /** Which tile the AI was asked to put where — floor, walls, feature wall… */
  placements: text('placements', { mode: 'json' }).$type<{ surface: string; productId: string; size?: string }[]>().notNull().default([]),
  /** The saved moodboard it came from, if any. */
  boardId: text('board_id'),
  /*
    Where else this picture was sent, once: the TTMockup mockup and the TT
    Virtual Showroom room made from it. Kept so a second tap (or a retried
    request) cannot make a second copy, and so the app can say "already there".
  */
  mockupId: text('mockup_id'),
  showroomRoomId: text('showroom_room_id'),
  provider: text('provider').notNull().default(''),
  createdBy: text('created_by'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => ({
  byStatus: index('renders_status_idx').on(t.status, t.createdAt),
}))

/* --------------------------------------------------------------- counters */

/*
  Numbers that must never be handed out twice — today, the moodboard number:
  deleting MB-012 must not let the next board become MB-012 again. The highest
  ever given lives here, not in the boards that are left.
*/
export const counters = sqliteTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull().default(0),
})

/* ------------------------------------------------- TT Virtual Showroom rooms */

/*
  A ROOM MADE FROM A BOARD, standing in TT Virtual Showroom.

  When someone approves a mockup made from a Moodboard or Free Style, they are
  asked whether it should join the showroom and under which category. Saying
  yes makes this row: the approved picture (its own copy, so deleting the
  mockup never blanks the room), and a 360° panorama of THE SAME ROOM drawn
  with that picture as its first reference and the same tiles after it. Both
  are enhanced with Real-ESRGAN.

  The panorama takes a minute or two, so the row is created at once as
  'generating' and finished in the background; 'failed' keeps the reason and
  can be tried again.
*/
export const showroomRooms = sqliteTable('showroom_rooms', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Living room, Bathroom, Bedroom, Kitchen… — chosen when it was added. */
  category: text('category').notNull(),
  description: text('description').notNull().default(''),
  /** The flat picture (an asset of kind 'room'). */
  imageKey: text('image_key').notNull(),
  /** The 360° panorama (an asset of kind 'pano'), once it is made. */
  panoKey: text('pano_key'),
  status: text('status', { enum: ['generating', 'ready', 'failed'] }).notNull().default('generating'),
  error: text('error'),
  /** The tiles in it, in board order — what it shows and what deletes it. */
  productIds: text('product_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
  placements: text('placements', { mode: 'json' }).$type<{ surface: string; productId: string; size?: string }[]>().notNull().default([]),
  /** Whether each picture went through Real-ESRGAN. */
  enhanced: integer('enhanced', { mode: 'boolean' }).notNull().default(false),
  /*
    Where the 360° job is while status is 'generating': pending → analysing →
    reconstructing → validating, or retrying after a rejected attempt. Null
    once it has finished (status says how).
  */
  stage: text('stage', { enum: ['pending', 'analysing', 'reconstructing', 'validating', 'retrying'] }),
  /*
    The room the mockup's tile layout was drawn in, in metres — read from the
    brief ("10 x 10 ft") or the usual size of such a room. The 360° is drawn in
    exactly this room, so it holds the same tiles as the flat picture. Null for
    rooms made before this was kept, or from a client's own photograph: their
    size is then estimated from the picture.
  */
  layoutRoom: text('layout_room', { mode: 'json' }).$type<{ widthM: number; depthM: number; heightM: number } | null>(),
  /** Where it came from: 'moodboard' or 'freestyle', and the board if saved. */
  source: text('source').notNull().default('freestyle'),
  boardId: text('board_id'),
  createdBy: text('created_by'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => ({
  byCategory: index('showroom_rooms_category_idx').on(t.category, t.createdAt),
}))

/*
  EVERY IMAGE THE MODEL RETURNED — one row per generation, mockup or 360°
  alike, counted where the request is made (ai/imageGen.ts). Append-only:
  nothing in the app deletes from it — not deleting a tile, a mockup or a
  room — because it is the record of what was generated, read by the
  separate usage dashboard (GET /api/public/generations). The mock provider
  is never counted.
*/
export const generationLog = sqliteTable('generation_log', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
}, (t) => ({
  byTime: index('generation_log_time_idx').on(t.createdAt),
}))

/*
  EVERY 360° ATTEMPT, KEPT — so the pipeline can be judged and improved.

  One row per attempt at a room's panorama: what it was made from (model,
  prompt version, parameters), what the room analysis said, how long each
  stage took, what it cost by the provider's own token count, how validation
  scored it and why it failed if it did — and what a person thought of it.
  This is evaluation data, not training data: nothing here is ever sent to a
  model to train on.
*/
export const panoramaRuns = sqliteTable('panorama_runs', {
  id: text('id').primaryKey(),
  /** The room; no foreign key, so a removed room's history is still there to learn from. */
  roomId: text('room_id').notNull(),
  attempt: integer('attempt').notNull().default(1),
  status: text('status', { enum: ['running', 'completed', 'rejected', 'failed'] }).notNull().default('running'),
  /** For a rejected or failed attempt: 'projection', 'seam', 'duplicate', 'blank', 'consistency', 'provider', … */
  failureCategory: text('failure_category'),
  error: text('error'),
  provider: text('provider'),
  model: text('model'),
  promptVersion: text('prompt_version').notNull(),
  prompt: text('prompt'),
  params: text('params', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
  analysis: text('analysis', { mode: 'json' }).$type<Record<string, unknown> | null>(),
  validation: text('validation', { mode: 'json' }).$type<Record<string, unknown> | null>(),
  /** Milliseconds per stage: analysing, reconstructing, finishing, validating, total. */
  timings: text('timings', { mode: 'json' }).$type<Record<string, number>>().notNull().default({}),
  /** Tokens as the provider reported them, and the estimate in USD from them. */
  usage: text('usage', { mode: 'json' }).$type<Record<string, number> | null>(),
  costUsd: real('cost_usd'),
  /** The picture this attempt made, if it made one (kept only when accepted). */
  panoKey: text('pano_key'),
  /** A person's verdict: 1 good, -1 bad, with what was wrong. */
  rating: integer('rating'),
  feedback: text('feedback'),
  ratedBy: text('rated_by'),
  createdAt: text('created_at').notNull(),
  finishedAt: text('finished_at'),
}, (t) => ({
  byRoom: index('panorama_runs_room_idx').on(t.roomId, t.createdAt),
}))

/* ------------------------------------------------------------------ owner's work */

/*
  Moodboards and Free Style designs. Until now these lived only in the iPad's
  localStorage, which meant clearing browser data destroyed every board the
  owner had made. They belong on the server.
*/
export const designs = sqliteTable('designs', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['moodboard', 'freestyle'] }).notNull(),
  name: text('name').notNull().default('Untitled'),
  /*
    MB-001, MB-002… — a moodboard's number, so a salesperson and a client can
    name one board out of many. Given once, on creation, the next after the
    highest so far, and never reused: a deleted MB-007 leaves a gap rather than
    handing its number to a different board. Free Style designs have none.
  */
  number: integer('number'),
  items: text('items', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
  /** Seeded boards ship with the app; owner boards are created in the showroom. */
  origin: text('origin', { enum: ['seed', 'owner'] }).notNull().default('owner'),
  clientName: text('client_name'),
  projectName: text('project_name'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => ({
  byKind: index('designs_kind_idx').on(t.kind),
}))

/*
  Favourites are per-device rather than per-user: there are no client logins
  (spec §23), and two iPads on a showroom floor keep separate shortlists.
*/
export const favourites = sqliteTable('favourites', {
  deviceId: text('device_id').notNull(),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.deviceId, t.productId] }),
}))

/* ------------------------------------------------------------------ share */

export const shares = sqliteTable('shares', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  subtitle: text('subtitle').notNull().default(''),
  /*
    References only — {kind:'product', productId:'p-1'} — never copies of product
    data, so a PDF rendered months later still carries current specifications.
    Designs are the exception and travel inline, because a design is the owner's
    own composition rather than a catalogue entity.
  */
  sections: text('sections', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
  clientName: text('client_name').notNull().default(''),
  projectName: text('project_name').notNull().default(''),
  /* The customer's contact details, typed by the salesperson before the PDF is made. */
  clientPhone: text('client_phone').notNull().default(''),
  clientAddress: text('client_address').notNull().default(''),
  /*
    A selection of tiles shared from the Product Portfolio is one of two
    documents: 'details' — each tile with its specifications and rate — or
    'estimate' — the amount for each tile over an area in square feet. Empty
    for every other share (boards, mockups, catalogues), which keep their own
    layouts.
  */
  format: text('format', { enum: ['', 'details', 'estimate'] }).notNull().default(''),
  /* Who shared it, as they were then: printed on the PDF so the client knows whom to call. */
  salesName: text('sales_name').notNull().default(''),
  salesPhone: text('sales_phone').notNull().default(''),

  /** Null means it never expires. Set to retire old links. */
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),

  /** Did the client actually open it? Useful follow-up signal for the owner. */
  openCount: integer('open_count').notNull().default(0),
  lastOpenedAt: text('last_opened_at'),

  createdAt: text('created_at').notNull(),
}, (t) => ({
  byCreated: index('shares_created_idx').on(t.createdAt),
}))

/* ------------------------------------------------------------------ assets */

/*
  Every uploaded file. The bytes live on disk today and in object storage later;
  this table is the index either way, so swapping the backing store is a change
  of one module rather than a migration.
*/
export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['product', 'texture', 'pano', 'application', 'room', 'video', 'catalogue'] }).notNull(),
  storageKey: text('storage_key').notNull(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull().default(0),
  width: integer('width'),
  height: integer('height'),
  originalName: text('original_name'),
  createdAt: text('created_at').notNull(),
}, (t) => ({
  byKind: index('assets_kind_idx').on(t.kind),
}))

/* ------------------------------------------------------------------ accounts */

/*
  Staff accounts. There are no client logins anywhere in Tile Theory (spec §23) —
  these are the people who operate the iPad and maintain the catalogue.

    owner — runs a showroom session: designs, saved rooms, shares
    admin — everything an owner can do, plus editing the catalogue

  Passwords are stored as scrypt hashes (see auth/passwords.ts), never in the
  clear and never reversible.
*/
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull().default(''),
  /* Printed on every PDF this person shares, beside their name. */
  phone: text('phone').notNull().default(''),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['owner', 'admin'] }).notNull().default('owner'),
  /*
    'pending' is a request to join: the person chose a username and password,
    and an admin has not approved them yet. They cannot sign in until one does.
  */
  status: text('status', { enum: ['active', 'pending'] }).notNull().default('active'),
  /* Disabled accounts keep their history but cannot sign in. */
  disabledAt: text('disabled_at'),
  lastLoginAt: text('last_login_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => ({
  byEmail: index('users_email_idx').on(t.email),
}))

/*
  Sessions are server-side and revocable rather than self-contained tokens: a
  lost iPad has to be cuttable off immediately, which a stateless JWT cannot do.

  Only the HASH of the token is stored. A stolen database therefore yields no
  usable sessions.
*/
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  /* Helps the owner recognise their own devices when revoking one. */
  deviceLabel: text('device_label').notNull().default(''),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  lastSeenAt: text('last_seen_at'),
  createdAt: text('created_at').notNull(),
}, (t) => ({
  byToken: index('sessions_token_idx').on(t.tokenHash),
  byUser: index('sessions_user_idx').on(t.userId),
}))

/* ------------------------------------------------------------ activity */

/*
  WHO DID WHAT, AND WHY — the history every admin can read.

  One row per change to showroom content or to accounts: adding, editing,
  hiding, deleting, approving. Edits and removals carry the reason the admin
  gave, which the server insists on, so the next admin sees not only that a
  tile's price changed but why.

  The actor's name is copied onto the row rather than joined: an admin who
  later leaves still has their name on what they did. `changes` holds the
  fields an edit touched, before and after.
*/
export const activity = sqliteTable('activity', {
  id: text('id').primaryKey(),
  at: text('at').notNull(),
  actorId: text('actor_id'),
  actorName: text('actor_name').notNull().default(''),
  actorRole: text('actor_role').notNull().default(''),
  /** created · edited · deleted · hidden · shown · photo-added · photo-removed … */
  action: text('action').notNull(),
  /** tile · collection · brochure · video · mockup · moodboard · render · account … */
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull().default(''),
  entityName: text('entity_name').notNull().default(''),
  reason: text('reason').notNull().default(''),
  changes: text('changes', { mode: 'json' }).$type<Record<string, [unknown, unknown]>>().notNull().default({}),
}, (t) => ({
  byAt: index('activity_at_idx').on(t.at),
  byActor: index('activity_actor_idx').on(t.actorId, t.at),
  byEntity: index('activity_entity_idx').on(t.entityType, t.entityId),
}))

/* ------------------------------------------------------------------ types */

export type ProductRow = typeof products.$inferSelect
export type CollectionRow = typeof collections.$inferSelect
export type CatalogueRow = typeof catalogues.$inferSelect
export type VideoRow = typeof videos.$inferSelect
export type RoomRow = typeof rooms.$inferSelect
export type DesignRow = typeof designs.$inferSelect
export type ShareRow = typeof shares.$inferSelect
export type AssetRow = typeof assets.$inferSelect
export type RenderRow = typeof renders.$inferSelect
export type ActivityRow = typeof activity.$inferSelect
export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type Role = UserRow['role']

/*
  One-time tokens for password reset and first-time account setup.

  A separate table rather than columns on `users`, for three reasons: a user may
  legitimately have several outstanding tokens over time and the history is
  worth keeping until cleanup; the token has its own lifecycle (issued, used,
  expired) that has nothing to do with the account's; and it keeps every
  security-sensitive value out of the row that ordinary reads touch.

  ONLY A HASH IS STORED. The raw token exists exactly once, in the response that
  creates it. A database copy would be a password-equivalent secret sitting in
  plain text — which is the thing this whole mechanism exists to avoid.
*/
export const passwordResetTokens = sqliteTable('password_reset_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  /*
    'reset'  — an existing account recovering a forgotten password.
    'setup'  — a newly invited account choosing its first password.
    They differ only in wording and expiry; the mechanism is identical.
  */
  kind: text('kind', { enum: ['reset', 'setup'] }).notNull().default('reset'),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdAt: text('created_at').notNull(),
}, (t) => ({
  byToken: index('prt_token_idx').on(t.tokenHash),
  byUser: index('prt_user_idx').on(t.userId),
}))

export type PasswordResetTokenRow = typeof passwordResetTokens.$inferSelect
