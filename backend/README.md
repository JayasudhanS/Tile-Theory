# Tile Theory — Backend

Catalogue API, the owner's saved work, and the share → QR → page → PDF delivery
chain. Node + Express + TypeScript, SQLite via Drizzle.

```bash
npm install
npm run db:push     # create tables from the schema
npm run db:seed     # load the sample catalogue (first run only)
npm run dev         # http://<lan-ip>:4000
```

`npm run db:seed` **refuses to run** if the database already holds owner-created
designs. Pass `--force` only if you genuinely mean to destroy them.

## Why these choices

The workload is unusual and the stack is sized for it rather than for habit: a
few iPads, one operator, reads dominating overwhelmingly, writes a handful of
times a day, and a hard requirement that a showroom conversation never stalls on
a network hiccup.

| Choice | Reason |
|---|---|
| **SQLite** (libsql) | Hundreds of products and one writer. Postgres would cost RAM and operational overhead for concurrency that will never arrive. `DATABASE_URL` alone switches to hosted Turso; Drizzle's Postgres dialect is a schema-file change, not a rewrite. |
| **Drizzle** over Prisma | No 50MB query-engine binary, lower memory on a small VPS, plain SQL semantics. |
| **libsql** over better-sqlite3 | Prebuilt binaries. `better-sqlite3` needs node-gyp, which fails on Node 24 here and would fail again on deploy. |
| **In-memory catalogue cache** | Every PDF page and every card on the client's phone reads the catalogue. Caching turns thousands of lookups per document into map hits, and lets the synchronous renderers stay simple. |
| **PDFKit** over headless Chrome | No browser to install, deterministic output, fast enough to render on request. |

## Data model

Two shapes of data, treated differently on purpose:

- **Relational** — products, collections, rooms, surfaces. Queried, filtered and
  counted from several directions, so they get real columns, foreign keys and
  indexes (including a composite index on colour/surface/size, which the iPanel
  filter rail hits constantly).
- **Documents** — the items on a moodboard, a room's props, a saved room's
  surface assignments. Read and written whole, never queried by inner field, so
  they are JSON columns. Modelling every canvas item as a row would buy nothing
  and cost joins on every render.

Join tables exist only where the relationship is genuinely traversed both ways —
which catalogues feature this product, and which products are in this catalogue.

## The rule that makes PDFs trustworthy

A share bundle stores **references** — `{kind:'product', productId:'p-1'}` —
never copies of product data. The client's page and PDF resolve those ids
against the live catalogue at request time, so a link issued months ago still
prints current specifications. Rename a tile and every previously issued link
reflects it.

Designs are the one deliberate exception: a moodboard is the owner's own
composition rather than a catalogue entity, so it travels inline with the bundle.

## Authentication

Named accounts, two roles. No client logins exist anywhere (spec §23).

```bash
npm run auth:create-admin -- you@example.com
# prints a generated password once; pass one as a second argument to choose it
```

Sign in with `POST /api/auth/login`, then send `Authorization: Bearer <token>`.

| | |
|---|---|
| **owner** | Runs a showroom session: designs, saved rooms, favourites, shares |
| **admin** | Everything an owner can do, plus editing the catalogue |

Sessions are **server-side and revocable** — a stateless JWT cannot be withdrawn
before it expires, and "an iPad went missing" has to be answerable in seconds.
Only a SHA-256 of each token is stored, so a leaked database yields no usable
sessions. Passwords use scrypt from `node:crypto` (deliberately not bcrypt or
argon2: both need native compilation, which already cost us once when
better-sqlite3 failed to build on Node 24).

**What stays public, on purpose:** `GET /s/:id` and `GET /s/:id/pdf`. The client
scans a QR with their own phone and must never meet a login screen — that is the
closing ritual the whole app builds toward (spec §11). A link's protection is its
random id, plus expiry and revocation.

**Everything else needs a login**, catalogue reads included. Logins are made by
an Admin only (`POST /api/auth/users`: name, username, password, role
`admin` | `owner` — shown as Admin | Sales person); there is no public sign-up,
invitation or email recovery, and an Admin sets a forgotten password with
`PATCH /api/auth/users/:id`. Files loaded by plain URL — pictures under
`/assets`, brochure PDFs and videos — stay public, as the share page needs them.

Login is rate-limited per email (8 / 15 min) and per IP (30 / 15 min), and share
creation to 120/hour per account. Failed logins return one identical message
whether or not the account exists, and verify a dummy hash when it does not, so
neither wording nor timing reveals which emails are real.

### Auth endpoints
| | |
|---|---|
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | session |
| `POST /api/auth/change-password` | signs out all other devices |
| `GET/DELETE /api/auth/sessions[/:id]` | the owner's own devices |
| `GET/POST /api/auth/users`, `PATCH/DELETE /api/auth/users/:id` | admin only |

The last enabled admin cannot be demoted, disabled or deleted — the catalogue
must never be locked out of its own admin area.

## API

### Catalogue
| | |
|---|---|
| `GET /api/catalogue` | Everything the iPad needs to run offline, in one payload |
| `GET /api/products/:id` | Product with its collection, catalogues and videos |
| `GET /api/rooms/:roomId/surfaces/:surfaceId/materials` | Materials allowed on a surface, and the count |

### iShelf
| | |
|---|---|
| `GET /api/catalogues/:id/file` | Brochure PDF, generated from catalogue data |
| `GET /api/videos/:id/file` | Video stream, HTTP range supported; 404 = asset pending |

### TT Virtual Showroom — rooms from the studio (signed in)
| | |
|---|---|
| `POST /api/renders/:id/approve` with `showroom: { category, name? }` | Adds the approved Moodboard or Free Style mockup to the showroom; its 360° is made in the background |
| `GET /api/showroom/rooms` | Every room and its state: `generating` · `ready` · `failed` |
| `POST /api/showroom/rooms/:id/retry` | Make a failed 360° again (its maker or an Admin) |
| `DELETE /api/showroom/rooms/:id` | Remove it (its maker or an Admin; needs a reason) |

### Admin — maintaining the catalogue (admin role only)
| | |
|---|---|
| `GET /api/admin/stats` | `published · drafts · missingTextures` (spec §13a) |
| `GET /api/admin/facets` | Facet values already in use, for the New Tile form |
| `GET /api/admin/products` | **Includes drafts** — the only place they are visible |
| `POST /api/admin/products` | New Tile (spec §4) |
| `PATCH /api/admin/products/:id` | Edit |
| `POST /api/admin/products/:id/publish` · `/unpublish` | Retire a tile without deleting it |
| `GET /api/admin/products/:id/references` | Everything that goes with it if deleted |
| `DELETE /api/admin/products/:id` | Deletes the tile **and everything built on it** — TTMockup mockups, showroom rooms, rendered mockups and whole boards (`src/repo/productCascade.ts`) |
| `POST/PATCH/DELETE /api/admin/collections[/:id]` | |
| `POST/PATCH/DELETE /api/admin/catalogues[/:id]` · `/videos[/:id]` | membership included |
| `PATCH /api/admin/rooms/:id` · `PUT /api/admin/rooms/:id/surfaces/:sid/default` | |
| `PATCH /api/admin/panels/:id` | |

Three rules hold across all of it:

**Facet values are normalised on write.** The iPanel filter rail builds itself
from whatever values exist, so `"Matt"`, `"matt"` and `" Matt "` would silently
become three separate chips and split the range in front of a client. Input is
trimmed, whitespace-collapsed and capitalised; sizes become `600x1200` however
they were typed; codes uppercase. `GET /api/admin/facets` exists so the form can
suggest existing values rather than invite a fourth spelling.

**New products default to draft.** A tile typed in mid-conversation is
half-entered by definition, and must not reach the client-facing wall until
someone says it is ready. Drafts are excluded from every client-facing count and
view.

**Unpublishing is how a tile is retired gently.** It disappears from the app
while every PDF already handed to a client still resolves its specifications.
**Deleting is total:** every mockup, TT Virtual Showroom room, rendered mockup,
moodboard and Free Style board built on the tile goes with it, and an iPad that
later tries to save such a board is told `410 Gone` and drops its copy. Shares
already sent are left as they are; their pages skip the missing tile.

**Every write refreshes the catalogue cache** — otherwise the showroom serves
yesterday's catalogue until the process restarts.

### Assets — real photography
| | |
|---|---|
| `POST /api/assets/:kind` | Upload (admin). Kinds: `product` `texture` `pano` `mask` `panel` |
| `GET /api/assets[?kind=]` · `DELETE /api/assets/:id` | Manage (admin) |
| `GET /api/assets/coverage` | How much photography is still missing (spec §29) |
| `PUT /api/assets/attach/products/:id/image` · `/texture` | Attach, or `null` to detach |
| `PUT /api/assets/attach/rooms/:id/render` | A mockup's picture (360° panoramas are no longer uploaded) |
| `PUT /api/assets/attach/panels/:id/image` | |
| `GET /assets/:kind/:year/:id/:variant` | **Public** — serves the bytes |

Serving is public on purpose: product photography reaches the client's own phone
through a share page, so a session requirement here would break the closing
ritual exactly as it would on the share page itself.

Three things happen on upload that are not optional:

**Files are identified by content, not by name or Content-Type** — both are
supplied by the uploader. sharp reads the actual header, so a `.jpg` that is
really a text file is rejected rather than stored.

**Metadata is stripped.** A photograph of a client's own room can carry GPS
coordinates in EXIF, and those would otherwise travel into a PDF the client
shares onward. Camera rotation is baked into the pixels first, then everything
else is dropped.

**Derivatives are generated per kind.** Products get 1600/640/220px WebP;
panoramas keep 4096px because they are looked around inside and zoomed. **Masks
are the exception** — they define which pixels of a room photograph are
paintable, so they are stored once, losslessly, unresized. Blurring a mask blurs
the boundary between a wall and the ceiling.

Attaching is reversible (`storageKey: null` detaches), and deleting an asset is
refused while anything still points at it. Until a key is attached, the app falls
back to the procedural face — so real photography arrives product by product
with nothing else changing.

**Storage is behind an adapter** (`src/storage/`). Local disk is implemented and
tested; an R2 adapter slots in by implementing five methods and setting
`STORAGE_DRIVER`. R2 specifically, because it charges no egress — client phones
streaming video is pure egress, the one cost that grows with use. The adapter is
not written yet: an untested S3 client and a 10MB SDK, for a bucket that does not
exist, is weight without benefit. The interface is the part that had to be right.

### Cached PDF renders

The full product range is ~930KB and was redrawn from scratch on every tap, and
again for every client opening a share link. Cached: **0.70s to 0.21s**, bytes
identical.

The guarantee this could easily have broken is the one the whole document story
rests on — a PDF always carries current specifications (spec §19). So the cache
key includes a **fingerprint of the catalogue**, and any write changes that
fingerprint and therefore every key derived from it. Correctness is a property of
the key, not of remembering to clear anything. Verified: warm the cache, rename a
product, request the same brochure — `X-Cache: miss`, and the bytes change.

The fingerprint is content-derived (max `updated_at` across the catalogue
tables) rather than a counter, deliberately: a counter resets when the process
restarts and could then collide with keys minted before the restart, which is
exactly how a client ends up holding a PDF of a tile that no longer exists.

Two details that matter:

- **Brochure covers are dated to the day, not the instant.** A timestamp would
  differ on every request, no two renders would share a key, and the cache would
  never hit.
- **Share PDFs carry an ETag** derived from the same key, so a client re-opening
  their link on a phone gets a 304 and re-downloads only when the document has
  genuinely changed.

Renders are namespaced by fingerprint, so entries from older catalogue versions
are unreachable by construction. They are pruned at boot — purely to reclaim
disk, never for correctness.

### The owner's work
| | |
|---|---|
| `GET/POST /api/designs`, `GET/PUT/DELETE /api/designs/:id` | Moodboards and Free Style |
| `GET/POST /api/saved-rooms`, `PUT/DELETE /api/saved-rooms/:id` | iMockup schemes |
| `GET/PUT /api/favourites/:deviceId` | Visit shortlist, per device |
| `POST/DELETE /api/favourites/:deviceId/:productId` | Single toggle |

Writes are **upserts on a client-supplied id**, which is what makes offline work
safe: the iPad saves locally, keeps going, and pushes the same design later
without creating duplicates. Boards that ship with Tile Theory (`origin: 'seed'`) are
copied on edit and refuse deletion, so a showroom cannot destroy the samples.

### Share
| | |
|---|---|
| `POST /api/share` | Freeze the selection, mint the QR |
| `GET /s/:id` | The page the client's phone opens (counts opens) |
| `GET /s/:id/pdf` | The download |
| `GET /api/shares`, `POST /api/shares/:id/revoke` | What went out, and did they open it |

## Environment

Everything is an environment variable (or a line in the gitignored `backend/.env`;
a real variable wins over the file). The commented, complete list is
[`.env.example`](.env.example). The essentials:

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | — | `production` for a deployment (`npm run start:prod` sets it). A production server refuses to start on an unsafe `PUBLIC_URL`. |
| `PORT` | `4000` | |
| `PUBLIC_URL` | detected LAN address (development only) | **Must** be the public `https://` origin in production — the QR points here |
| `TRUST_PROXY` | none | Reverse proxies in front (`1`). Needed for correct per-visitor rate limits. |
| `CORS_ORIGINS` | production: `APP_URL` + `PUBLIC_URL`; development: any | Only for an app on a different origin |
| `DATABASE_URL` | `file:.data/hybrid.db` | `libsql://…` for Turso |
| `DATABASE_AUTH_TOKEN` | — | Turso only |
| `STORAGE_DRIVER` | `local` | `local` (`ASSETS_DIR`) or `r2` (Cloudflare R2, `R2_*`) |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | — | Image generation; server-side only |
| `REALESRGAN_BIN` | `.data/tools/realesrgan/realesrgan-ncnn-vulkan[.exe]` | Real-ESRGAN, which enhances every AI picture when present (needs a Vulkan GPU) |
| `IMAGE_AI_TIMEOUT_MS_SHOWROOM` | `300000` | Budget for one 360° showroom room |

## Scripts

| Command | |
|---|---|
| `npm run dev` | Development server with reload |
| `npm run build` · `npm run start:prod` | Compile to `dist/` · run it as production |
| `npm run typecheck` · `npm test` | |
| `npm run db:migrate` | Create / update a **new** database from `drizzle/*.sql` |
| `npm run db:generate` | After editing `src/db/schema.ts`: write the next migration |
| `npm run db:push` | Development databases: sync the schema directly |
| `npm run db:backup` | Consistent, verified copy of the database file |
| `npm run db:seed` | Load the **sample** catalogue |
| `npm run auth:create-admin -- <name>` | The first Admin |
| `npm run sync:catalogue` | Regenerate the frontend's offline snapshot |

## Deployment

See [`../DEPLOYMENT.md`](../DEPLOYMENT.md): what runs where, configuration,
database setup, backups and restore, the reverse-proxy routing (`/api`,
`/assets`, `/s` to this server), fonts, and what can only be tested after a real
deployment. No hosting platform is assumed.

## Roadmap

Done: TypeScript foundations · database + schema · catalogue migrated off
hardcoded generators · server-side designs, saved rooms and favourites · share
expiry, revocation and open-tracking · **accounts, sessions and endpoint
protection**.

…and **admin catalogue CRUD**: the New Tile form, draft/publish, facet
normalisation, and editing collections, catalogues, videos, rooms and panels.

Next, in order:

1. **R2 storage adapter** — the interface, uploads and image pipeline are done;
   this is the one remaining driver, plus a CDN in front.
2. **AI** — AI Search returning *filters* the server applies (so fabricated
   products are structurally impossible, spec §8), and IVA image generation.
3. **Ops** — backups of the SQLite file to R2, monitoring, restore drill.
4. **Frontend wiring** — the persistence API has **zero call sites** today; the
   iPad still writes designs and favourites to localStorage only. Until this is
   done the data-loss risk is only half addressed.

## Invariants worth not breaking

These were each a real bug, found and fixed. They are easy to reintroduce.

1. **Share sections are validated per-kind at creation**
   (`src/share/sections.ts`). A malformed section used to be accepted and only
   fail when the PDF rendered — which is exactly when the client is watching the
   QR go up. Validate at the boundary, not at render time.
2. **Seeding counts everything a cascade would destroy.** Deleting products and
   rooms cascades into favourites and saved rooms, so a guard that only checked
   designs was silently wiping the owner's shortlist and room schemes.
3. **The materials-per-surface rule lives in exactly one function.** It briefly
   existed in three places, which is precisely how a catalogue rule drifts out of
   agreement with itself.
4. **The frontend snapshot carries seed boards only.** Owner boards are made in a
   showroom, may carry a client's project, and must not be baked into the
   frontend bundle and shipped to every other device.
5. **The cache is swapped, never emptied.** There is no `invalidate()` — clearing
   the snapshot would leave in-flight requests throwing until the reload
   finished. `refresh()` builds first and swaps in when ready, and keeps the old
   catalogue if a rebuild fails.
6. **Byte ranges honour the suffix form.** `bytes=-500` means the *last* 500
   bytes; iOS media players use it to fetch the moov atom at the end of an MP4,
   and getting it wrong means video never starts.
7. **Renderers degrade rather than throw.** Bundles stored before validation
   existed may hold incomplete items; an empty board in a PDF is a poor document,
   a 500 is a failure in front of a client.
8. **No placeholder assets.** A dummy video file plays as a corrupt video, which
   looks worse than the honest "asset pending" state. See `assets/videos/README.md`.
9. **Auth is applied per route, never at a shared mount point.** On a router
   mounted at `/api`, both `app.use('/api', requireAuth, router)` and
   `router.use(requireAuth)` gate far more than their own routes — the first
   catches every `/api` route registered afterwards, the second every request
   the router receives whether it matches or not. Both silently put the public
   health check and the client's catalogue PDFs behind a login. The verbosity in
   `routes/studio.ts` is the point.
10. **Cached PDFs key off a catalogue fingerprint.** Caching a document that
    must always carry current specifications is only safe because the key
    changes whenever the catalogue does. Never cache a render under a key that
    ignores the data it was drawn from, and never let that fingerprint be a
    counter — a counter resets on restart and collides with older keys.

## Known gaps

- **The frontend does not use the persistence or auth APIs yet** — no login
  screen, and designs/favourites still save only to localStorage.
- `src/data/*.js` are now **seed data only**, not the source of truth. They stay
  because reseeding a fresh environment needs them.
- The PDF and landing-page renderers are still JavaScript (`allowJs`). They work
  and are pure output code; converting them buys little today.
- Favourites are per device with no cleanup — a device id that stops being used
  keeps its shortlist forever.
- `openCount` also counts the owner previewing a link from the Share screen, so
  it slightly overstates client opens.
