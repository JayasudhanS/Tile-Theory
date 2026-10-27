# Tile Theory — Architecture

Companion to `Tile Theory-app-flow.md` (the functional source of truth) and the
app-flow diagram. This file records *how* the spec is implemented; the spec and
diagram stay authoritative on *what*. Where the two sources differ in detail, the
**diagram wins on flow** (it is the newer, more specific artifact) — see
"Following the diagram" below.

Platform: **React 18 + TypeScript + Vite** (frontend) and **Node + Express**
(backend). iPad-first, landscape, installable as a PWA.

---

## The four load-bearing rules, and where they live in code

| Spec rule | Enforced by |
|---|---|
| **One catalogue** (§14.1) | `backend/src/data/catalogue.js` is authoritative. The frontend reads a *generated* snapshot; share bundles store ids, never copies. |
| **Nothing dead-ends** (§14.2) | `ProductInfoPanel`'s eight-door action bar. |
| **Nothing leaves the app** (§14.3) | `PdfViewer` (pdf.js) and `VideoPlayer` render in-app; no external tabs. |
| **Big and quiet** (§14.4) | Controls in edge rails/headers; Present Mode strips chrome entirely. |
| **Every session ends in a PDF** (§14.5) | Share + Favourites live in `ModuleHeader`, so they are one tap from every module. |
| **Owner drives** (§14.6) | Single-operator layout, ≥60px targets. The only client-facing surface is the phone landing page. |

## Repository layout

```
frontend/src/
  data/
    types.ts                  Product · Collection · Catalogue · Video · Share types
    catalogue.snapshot.json   GENERATED — do not edit (npm run sync:catalogue)
    repository.ts             THE read path; snapshot-first, API refresh
  store/
    useUiStore                presentMode + which product the drawer shows
    useFilterStore            iPanel filters/search, persists across module hops
    useShareStore             the share tray and the 4-step wizard
    useFavouritesStore        visit shortlist, persisted to localStorage
    useToastStore             brief confirmations
  components/
    ModuleHeader              Home · live count · Favourites · Share · Present
    ProductInfoPanel          THE drawer — mounted once at root
    ShareFlow                 diagram §12 steps 2–4
    PdfViewer                 in-app pdf.js viewer (lazy-loaded)
    VideoPlayer               in-app video with asset-pending state
    ProductCard · FilterRail · CountBadge · TileImage · Toasts
  screens/
    Home · IPanel · ICollections · CollectionDetail · IShelf · Favourites

backend/src/
  data/catalogue.js           THE catalogue (authoritative)
  render/tileFace.js          tile imagery for PDF (PDFKit) and phone page (SVG)
  pdf/generate.js             all PDF kinds, rendered from live catalogue
  pages/landing.js            the page the client's phone opens
  share/store.js              share bundles (references only), JSON-persisted
  server.js                   API, share, QR, video streaming
scripts/sync-catalogue.js     writes the frontend snapshot
```

## Following the diagram

Two places where the flow diagram is more specific than the MD, and the diagram
was implemented:

1. **The action bar has eight doors in two rows**, not five: iMockup · Moodboard ·
   Free Style · Favourites — Collection · PDF · Video · Share/QR. Favourites, PDF
   and Video appear only in the diagram.
2. **Share is a numbered sequence**, not a single screen: Share → What to
   Include → Preview → Generate QR → (client scans) → page → PDF. `ShareFlow`
   implements steps 2–4 as one component so the ritual is identical everywhere.

## The Product Information Panel is mounted once

`App.tsx` renders `<ProductInfoPanel />`, `<ShareFlow />` and `<Toasts />` at
root, **outside `<Routes>`**. Modules open the panel by calling
`openProduct(id, origin)` — no navigation occurs. This makes §5's promise
literal: opening preserves scroll, filters and module state, and closing returns
the owner exactly where they were. Verified: opening from `#/panel` leaves the
hash unchanged and restores scroll position and active chips on close.

There is exactly one product-detail implementation. Adding a module means calling
the existing panel, never building a second one (§32).

## Why PDFs can never carry stale specs

A share bundle stores **references** (`{kind:'product', productId:'p-1'}`), never
copies of product data. The client's page and the PDF resolve those ids against
the live catalogue at request time. Rename a tile and every previously issued
link reflects it — which is what §19's "the client walks away with an accurate
document" actually requires.

Catalogue brochures in iShelf are generated from the same data, so a brochure
cannot drift from the product record either.

## Offline-first, deliberately

Showroom Wi-Fi is unreliable (§16 stage 5). The frontend boots from the bundled
snapshot immediately and calls `refreshCatalogue()` in the background; a failed
refresh is a non-event. The owner never faces a spinner while a client waits.
Only three things genuinely need the backend: catalogue PDFs, video playback,
and generating a QR.

## Counts (§21, §13a)

`CountBadge` implements all four rules: both numbers when filtered
(`48 of 312`), live animated updates, a designed zero state
(`0 of 312 — no matches` + one-tap clear-last), published-only counts. The
animation degrades safely — if frames aren't compositing or reduced-motion is
set, the number lands on the truth immediately rather than showing a stale count
in front of a client. iShelf carries its counts on the tabs themselves.

## The visual system

The look is a printed catalogue rendered in software. Tokens live in
`styles/tokens.css`: an ivory ground, near-black ink, one burnt-clay accent used
only for selected states, soft low elevation and generous radii. Colour comes
from the products, never from chrome.

Four pieces make six modules look like one product:

- **`AppSidebar`** — the module rail. Home plus all six modules, always on
  screen. The spec only requires a Home button (§4), but the owner jumps modules
  mid-sentence; one tap beats two.
- **`ModuleHeader`** — title block, optional centred search, standing actions.
  Favourites and Share live here, which is what makes §14.5 literal.
- **`ui.tsx`** — the repeating furniture: search field, favourite heart, badges,
  overflow menus, sort control, grid/list toggle, bottom stat strip, panel
  sections.
- **`SceneArt`** — the photographic layer (below).

Cards carry the button *role* rather than being `<button>` elements: they
contain their own controls (heart, overflow), and nesting buttons is invalid
HTML that swallows taps on iPad. They stay keyboard-operable.

## Assets: the deliberate seam

`TileImage` (frontend) and `tileFace.js` (backend) generate matching tile faces
from fractal-noise lighting, so a product looks like itself on screen, in the PDF
and on the client's phone. This is scaffolding against the §29 risk of a finished
UI that looks empty, isolated behind one component per side.

`SceneArt` does the same job one level up. The design calls for interior and
product photography on every card; until that photography exists it composes the
same shots — slabs standing on a plinth against a lit wall, a vessel with
branches, a slatted timber panel, an interior with a sofa and a window — using
**real catalogue faces** for the slabs, so a card shows actual materials rather
than decoration. Every scene accepts a `photo` prop: supply a URL and the
composition steps aside with the same crop and overlay treatment. Nothing else
changes when real photography lands.

## Build stages — all five complete

- **Stage 1.** Home · iPanel · Product Information Panel · iCollection ·
  catalogue repository · counts · Present Mode.
- **Stage 2.** iShelf (in-app PDF + video) · Favourites · Share wizard · QR ·
  client landing page · product/collection/catalogue PDFs.
- **Stage 3.** DECO COVER Moodboard + Free Style · Material Library · iMerchandise
  with Open in Free Style.
- **Stage 4.** iMockup rooms · fixed-point 360 viewer · live surface swapping.
- **Stage 5.** AI Search · IVA · offline-tolerant catalogue refresh.

Every door on the Product Information Panel now leads somewhere. A door is only
inert when the *data* is absent — a product with no video greys out Video — which
is a fact about the catalogue, not an unbuilt screen.

## One engine behind three editors

Moodboard, Free Style and iMerchandise panels are not three implementations. They
share `useDesignStore` (items, history, persistence) and `DesignCanvas` (move,
resize, rotate, layer, snap). A panel is stored as design geometry from the
start, which is what makes "Open in Free Style" a load rather than a conversion —
the client says "I like it but not the dark one" and the owner changes that one
piece live (spec §13).

`TileSurface` is the single renderer for a material laid as a surface, with
pattern and grout. It draws Free Style pieces, moodboard fields, panel
compositions and iMockup room surfaces, so a herringbone with a 2mm joint looks
the same in all four and in the PDF.

## iMockup is a cylinder, not a space

`RoomPanorama` renders four wall segments across 360° with a floor of depth rows.
There is no camera position in the component and no way to add one: the owner
changes which way they face, never where they stand (spec §23, §32). Floor
perspective is done as constant-distance strips, which stays light enough to
repaint instantly when a material is swapped in front of a client.

## IVA is honest about what it is

No image-generation provider is connected to this build. `data/iva.ts` interprets
the description and composes the room locally; the caption under every result
says so, and says the picture is an impression rather than a render (spec §18).
`generateScene()` is the single seam — swap its body for a provider call and the
description box, speech input, chips, regenerate loop and save paths are
unchanged.

## AI Search cannot invent a product

`data/aiSearch.ts` turns a sentence into FILTERS, never into results. The
vocabulary is read from the live catalogue, so a sentence describing something
Tile Theory does not stock resolves to a designed zero state with the interpretation
visible — the honest answer, and it shows the owner which chip to relax
(spec §8, §32).

## Assumptions made (spec §2 requires these be documented)

1. **Catalogue content is invented** (111 products, 6 collections). Real data will
   differ; nothing depends on the numbers.
2. **Variants** are modelled as a `variantGroup` string — the spec lists "other
   available variants" without defining the relationship.
3. **Hash routing**, so the PWA works from a static host and the iPad home screen
   without server-side rewrites.
4. **Present Mode drops to a dark stage ground** — a design decision for cast
   displays; the spec only says hide controls and maximise content.
5. **AI Search interprets locally** against catalogue vocabulary rather than
   calling a language model. It cannot fabricate a product, and it works with no
   connection — both properties matter more here than handling unusual phrasing.
   Words it cannot map are reported as ignored rather than silently dropped.
6. **Sharing a video shares its collection** — a video is not a PDF section, and
   the collection is what the client can actually take away.
7. **Share links do not expire.** No retention policy was specified; the landing
   page has an expiry state ready for when one is.
8. **No authentication anywhere**, per §23 (no client logins). Anyone with a share
   link can view it — acceptable for product brochures, worth revisiting if
   client/project names are considered sensitive.
9. **Rooms, panels and seeded moodboards are invented** (5 rooms, 26 panels, 6
   boards) and drawn procedurally. Real 360° photography replaces the panorama
   backdrop without touching surfaces, swapping, saving, sharing or the PDF.
10. **Owner-made designs are saved on the device** (`localStorage`), not on the
    server. Nothing in the spec asks for cross-device design sync; share bundles
    already carry a design's geometry, so a shared design survives independently.
11. **Counters exclude structured faces** in the iMockup material pool — a
    worktop rule invented to demonstrate per-surface pools. Real rules belong in
    `materialsForSurface`, which is the only place that decision lives.
12. **A design shared from IVA shares the product, not the impression.** The
    generated picture is a conversation aid; putting it in a document the client
    keeps would invite exactly the misreading §18 warns about.
13. **Two things in the supplied design comps were deliberately not built.** An
    "Unlock Pro / Upgrade Now" card, because §23 rules out prices and checkout
    and a paywall inside a showroom tool contradicts it. And a "Bathroom" room in
    iMockup, because §15 excludes bathware — a bathroom *room* showing floor and
    wall tile may well be legitimate, but that is a scope call for the client to
    make rather than one to slip in silently.
14. **Card art is composed, not photographed.** See the seam above. The comps use
    real interior photography; matching that fully needs the actual asset shoot,
    which §29 flags as the schedule risk to start on day one.

## Open dependencies

- **Real database** behind `backend/src/data/catalogue.js` (API shape is the contract).
- **Public hosting + domain** for share links; set `PUBLIC_URL`.
- **AI provider** for AI Search (catalogue-only results) and IVA image generation.
- **Assets**: product photography, videos, 360° rooms, panel images.
- **The reference video** has not been incorporated — it could not be decoded in
  this environment, so the visual language is derived from the MD and diagram.

## UI rendering fixes (from reference-screenshot review)

Diagnosed by measuring the live DOM rather than reading CSS — in three of four
the CSS looked correct and the fault was upstream.

- **iMockup room squashed flat.** The 7200×1200 panorama sized `height` and
  `width` as percentages of *different* bases (container height vs width), so it
  scaled unevenly and read as abstract lines. Width now derives from height via
  `aspect-ratio`; measured 5.99 against a 6.00 source.
- **Material library collapsed to bars** (Free Style + IVA). A grid handed every
  row an equal slice of the container height, forcing cards to ~9px and clipping
  the swatch. Fixed with `grid-auto-rows: max-content` + `align-items: start`.
- **Moodboard labels clipped** (KITCHE…). Text sized in `cqw` with no ancestor
  `container-type`, so units fell back far too large. Added the container context.
- **iMerchandise panel tiles laid at the wrong scale.** `tilesAcross` was
  `item.w * 10` — arbitrary, ignoring real dimensions. `DesignCanvas` now takes an
  optional `surfaceWidthMm`; panels pass their real width so a 600 mm tile across
  a 1200 mm field reads as two tiles. Free Style omits it and keeps the heuristic.

Remaining reference-alignment work is largely asset-dependent: procedural card
art on Home/iCollection approximates photography that does not exist yet.

## Frontend ↔ backend integration (the sync layer)

The frontend is **local-first with background sync**, not a thin client. This is
deliberate: showroom Wi-Fi is unreliable and the owner must never be blocked
mid-conversation.

- **`data/apiClient.ts`** — token-aware `fetch`. Every call returns a result
  rather than throwing; a network failure is "not synced yet", never an error
  shown to a client. A 401 clears the token and drops to guest mode.
- **`store/useAuthStore.ts`** — optional sign-in. Signed out, the app is fully
  usable (catalogue from snapshot, favourites/designs in localStorage). Signing
  in backs work up and unlocks admin. Not a gate.
- **`AccountSheet`** — sign-in UI, opened from the Home account chip.
- **Favourites & designs** stay in localStorage as the working store; on sign-in
  they reconcile with the server (union — nothing dropped) and push local-only
  items up; local changes push debounced. A per-iPad `deviceId` scopes
  favourites without a login (spec §23).

Verified end to end in the browser: seed data on the server, wipe localStorage,
reload — favourites and designs both recover on boot. This closes the data-loss
risk (moodboards/Free Style previously lived only in one iPad's browser).

Note when testing: hash-only navigation does **not** reboot the app, so the boot
sync never runs — use a true reload to exercise `restore()`.

## The admin area (spec §4)

`screens/Admin.tsx`, routed at `#/admin`, reachable from an ADMIN rail button
that only exists for admin accounts.

Two things make it unlike every other screen:

- **It is the only place drafts are visible.** Everywhere else shows the
  published catalogue, because a half-entered tile must never reach a wall a
  client is looking at.
- **Its counts are a to-do list, not a range** (spec §13a rule 4):
  `published · drafts · missing textures`, with outstanding work tinted as a
  task. Each count doubles as a filter.

**New Tile** offers existing facet values via `datalist` rather than free text.
That is not convenience: the iPanel filter rail builds itself from whatever
values exist, so "Matt" typed as "matte" silently splits the range into two chips
in front of a client. The backend normalises as well — this stops it earlier.

New products are created as **drafts**; publishing is a separate, deliberate act.

Verified end to end through the real UI: signed out shows a locked state; signing
in reveals `111 published · 0 drafts`; New Tile submitted with deliberately messy
input (`"  Verify Sand  "`, `ui-901`, `"600 X 1200"`, `" 12MM "`) stored as
`"Verify Sand"`, `UI-901`, `600x1200`, `12mm`; the draft stayed invisible to
`/api/catalogue` (111) and appeared only after Publish (112). Test tile removed.

The guard is a courtesy, not the security — the backend rejects these calls
without an admin token regardless of what the UI shows.

## The visual identity — deep green, gold, ivory

Driven entirely by the supplied palette sheet. Every value in
`styles/tokens.css` comes from it; where a screen needs a tone not on the sheet
it is derived by opacity from one that is, never by picking a new hue.

Three rules hold the scheme together:

- **The ground is near-black with a green cast**, not neutral black, so it
  recedes under photography and a tile reads as lit rather than pasted on.
  Two very wide, low-opacity green pools sit fixed behind everything
  (`body::before`) to give the dark depth.
- **Gold is the only accent.** It marks what is live, selected or actionable and
  nothing else. Used sparingly it reads as brass on dark timber; used liberally
  it reads as a casino. Every gold surface is a hairline, a small fill, or a
  single primary button — and always carries dark text (`--accent-ink`), because
  white on `#D4AF37` fails contrast and washes out on a cast screen.
- **Ivory carries the text.** Pure white on near-black vibrates at distance;
  `#F3EFE6` sits calm across a room.

Type: **Cormorant Garamond** for the wordmark and display headings only — it is
what makes the app read as a catalogue rather than a dashboard — with **Inter**
for everything functional.

### Re-theming trap worth remembering

The light theme used `--ink` (near-black) as the primary-button fill. Inverting
the palette turned every primary button ivory. Fixing it was a sweep of 36
declarations, but the sweep is over-eager by nature: some `--ink` fills were dark
*surfaces* (the tip bar, toasts), not buttons, and briefly became gold slabs.
Both classes had to be separated by hand. If the palette is ever inverted again,
audit `background: var(--ink)` case by case rather than globally.

## Motion (`styles/motion.css`)

Motion explains, it does not decorate. The owner is mid-sentence with a client
watching a cast screen, so every movement either says where something came from
or confirms a tap landed. Nothing loops for its own sake and nothing lasts long
enough to be waited on.

- Cards enter **staggered** (45ms apart, capped at twelve) — a sequenced row
  reads as a shelf being laid out; a simultaneous fade reads as a page loading.
- Hero photography drifts on a 22s `kenBurns`, so a still card is never quite
  dead — disabled under reduced motion.
- Press feedback settles rather than bounces; the finger covers the control, so
  the response shows around it.
- `prefers-reduced-motion` is honoured globally: everything still appears, it
  simply stops moving. A showroom may run this on a wall all day.

## iPanel — reference layout

Matched to the mockup sheet, screen 2:

- **`42 OF 111 PRODUCTS FOUND`** — the number carried large and light, the label
  a quiet gold-tracked caption beside it, so range depth reads across a room.
- **Floating ACTIVE FILTERS bar**, pinned to the foot of the wall rather than
  sitting in the flow: the owner sees what is narrowing the range and can clear
  it without scrolling back, while the client watches the count change (§13a).
- **RESET FILTERS** at the foot of the rail, disabled when nothing is filtered —
  a live-looking control that does nothing is worse than no control.
- **Colour as three-across swatches with names beneath.** A bare dot is guesswork
  on a cast screen; the name is what makes it pointable from a metre away.
- **Surface as pills, not underlined words** — far larger finger targets, and
  what the reference uses.

### Verifying visual work in this environment

Screenshots of the Browser pane are reliable for **appearance** (colour, weight,
spacing) but **not for geometry** — the pane clips and rescales, which twice led
to a wrong "the layout is broken" conclusion that DOM measurement disproved.
Judge look from the screenshot and size/position from `getBoundingClientRect`.

## Product Information Panel — reference layout

Rebuilt to the mockup sheet, screen 3:

- **Hero shot with a vertical thumbnail strip.** A strip rather than dots,
  because the owner needs to reach a specific view directly while talking, not
  cycle through them.
- **Two columns of icon spec rows.** Every value is a real catalogue field —
  Type, Size, Surface, Thickness, Finish, Collection, Colour, Code. The
  reference also shows "Random" and "Origin"; those are **not in the catalogue**,
  so they are omitted rather than invented to fill the grid.
- **AVAILABLE SIZES pills**, taken from the collection. The size on screen is
  gold-outlined; a size the range is not made in stays visible but disabled, so
  the owner can answer "is it made in 1200?" without leaving the panel.
- **Eight action cards with sub-labels**, then the full-width gold Share / QR.

Sizes are clickable where a real variant exists in that size, so the pills
navigate rather than merely inform.

## Remaining screens — reference pass

- **iShelf** — covers stand 2:3 like books on a shelf, the count reads large with
  a quiet caption, and a closing "VIEW ALL …" action sits under the row.
- **iCollection** — four compact texture cards per row carrying name, the word
  Collection and the count. The collection story moved off the browsing card and
  onto the collection page, where it is actually read.
- **Deco Cover** — MOODBOARDS | FREE STYLE tabs replace the stacked sections, so
  a full row of one kind is visible at a glance. The active tab is marked with a
  sliding gold underline rather than a filled pill: quieter on a cast screen.
- **Share Flow** — the stepper is numbered 1–4 with connected circles, matching
  diagram §12. "Done" is a state the owner arrives at, never one they click.

### Bug caught by looking rather than measuring

`stepIndex` omitted `'done'`, so `indexOf` returned −1 and every other step
counted as being past it — the final circle rendered as already completed before
the owner had done anything. Invisible to a DOM check that only asserts the
steps exist; obvious the moment the stepper was on screen.

## iMockup — before / after comparison

The owner swaps a material while the client watches; this shows the room as it
was against the room as it now is, in one frame. Spec §7 calls that live swap
"the single most persuasive thing this app does", and a comparison is what makes
the change legible rather than merely present.

- The original dressing renders **underneath** the live room and is revealed by
  clipping to the divider. Both layers carry **identical pan and zoom**, so the
  two halves are the same room from the same point — otherwise the comparison
  would be meaningless.
- The toggle appears **only once the room actually differs** from how it was
  found. Comparing a room with itself is a control that does nothing.
- Drag listeners are attached to `window` on pointer-down and removed on
  pointer-up, so the divider never keeps tracking after release.

Verified end to end: hidden at default → appears after a material change →
before layer, divider and Before/After tags render → dragging maps accurately
(70% target lands at 70%) → no drift after release.

## iPad breakpoints — the gap that broke real devices

The labelled rail collapsed to icons only below 1040px, which left **iPad Air
(1180×820) and iPad Pro 11" (1194×834) — two of the most common devices — sitting
in a gap** where a 200px labelled rail ate width the content needed. On iShelf
that cut the catalogue row down to one visible cover and clipped the "Videos"
tab; on iMockup it pushed the MATERIALS panel off the right edge.

Collapse now happens at **1280px**, so every iPad landscape size except the 12.9"
gets the icon rail. On iPad Air the content area went from 710px to 836px, and
iMockup's three columns (rooms · stage · materials) fit inside 1180 with room to
spare.

Two related fixes:

- `.shelf__rail` used a hardcoded 244px instead of `var(--panel)`, so it ignored
  the responsive step entirely.
- The rail's tabs inherited `padding: 0 28px` from the wide pill treatment
  earlier in the file, overflowing a 214px rail and clipping "Videos".

Verified: no horizontal overflow on any of the eight routes at 1180×820, and the
labelled rail returns at 1366.

## A class-name collision worth remembering

Three different components claimed `.rail`: the sidebar, the horizontal content
rail, and a `FilterRail` that turned out to be dead code. The sidebar's
`flex: 0 0 var(--rail)` and green gradient were therefore applied to every
content rail on the page, crushing iShelf's catalogue row to **74px** and giving
it the sidebar's background. Because the crushed rail could not contain its own
track, the track escaped the column and cards slid underneath the categories
panel.

Fixes:

- The horizontal content rail is now **`.hrail`**. The sidebar keeps `.rail`.
- `.shelf__main` is `overflow-x: hidden`. With `auto` on both axes it became a
  second horizontal scroller wrapping the rail's own, which is what let the
  track leave its column in the first place.
- `FilterRail` deleted — unused, and its class names were a trap for the next
  person to touch this.

The lesson: a generic block name like `.rail` in a codebase without CSS modules
is a collision waiting to happen. New shared components get a distinct prefix.

## Theme-inversion leftovers

`.deco__ivabtn` kept `background: #fff; color: var(--ink)` from the light theme.
Once ink became ivory it rendered ivory-on-white and the label disappeared. It is
the panel's primary action, so it now takes the same gold treatment as every
other primary action.

Two white fills remain and are **correct**: the QR panel (a phone camera needs
white quiet-zone to read the code) and the PDF canvas (a page is white paper).

## Frontend ↔ backend: verified working

Confirmed live through the running app rather than by inspection:

- Catalogue API serves the frontend — 111 products.
- Sign-in through the account sheet stores a token and mints a device id.
- **Favouriting a product in the UI writes through to the database** —
  `p-1` appeared in `/api/favourites/:deviceId` within the debounce window.
- **"Add to Moodboard" then Save persists server-side** — designs went 8 → 9
  with `origin: 'owner'`. Test row removed afterwards.
