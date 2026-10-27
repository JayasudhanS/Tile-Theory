# Tile Theory — Project Handoff & Status

**Purpose of this file.** This is a complete, self-contained briefing. Paste it
into a new chat (or hand it to a new developer) and they will have everything
needed to continue without re-reading the build history.

**Read alongside:**
- `Tile Theory-app-flow.md` — the functional source of truth (34 sections). Written by the client.
- `ARCHITECTURE.md` — 528 lines on *how* the spec is implemented.
- `README.md` — how to run it.

Where this file and the spec disagree, **the spec wins**. Where the spec and the
app-flow diagram disagree on flow, **the diagram wins** (it is the newer artifact).

Status date: **21 August 2026**.

---

## 1. What Tile Theory is

A premium **iPad showroom presentation app** for a tile / surface company.

A salesperson ("the owner") holds an iPad in landscape while standing beside a
client. The iPad is optionally cast to a large display. The owner drives; **the
client never touches the iPad.** Every conversation ends with the client
receiving a PDF on their phone via a QR code.

### The six load-bearing rules

These are not preferences. Breaking one is a bug, no matter how good the code looks.

| # | Rule | Why it exists |
|---|---|---|
| 1 | **One catalogue** | A product's specs must be identical in every module and in every PDF ever generated. No module keeps its own copy of product data. |
| 2 | **Nothing dead-ends** | From any product, the owner can reach any other module. The conversation never hits a wall. |
| 3 | **Nothing leaves the app** | PDFs and videos render *inside* Tile Theory. Bouncing to Safari in front of a client breaks the spell. |
| 4 | **Big and quiet** | Controls live in edge rails. Touch targets ≥60px. Present Mode strips all chrome. |
| 5 | **Every session ends in a PDF** | Share and Favourites are one tap from every module. |
| 6 | **Owner drives** | Single-operator layout. The only client-facing surface is the phone landing page. |

### The seven modules

| Module | What it does |
|---|---|
| **iCollections** | Browse collections → collection detail → products |
| **iShelf** | Catalogues (PDF) and videos, opened in-app |
| **iPanel** | The full product wall with faceted filtering |
| **iMerchandise** | Physical display panels; which products sit on which panel |
| **iMockup** | 360° room panoramas; swap materials onto surfaces |
| **Deco Cover** | Moodboards, Free Style canvas, and IVA (imagined rooms) |
| **Favourites / Share** | The shortlist, and the 4-step PDF wizard |

Plus **Admin** (catalogue CRUD, draft/publish, users) — owner-only, hidden otherwise.

---

## 2. Completion scorecard — the honest numbers

I am giving two figures because one number alone would mislead.

### Overall: **~65% of a shippable product**
### Application code alone: **~85% built**

The gap between those two numbers is almost entirely **content, AI, and
deployment** — none of which are code problems I can solve alone.

| Area | Weight | Done | Contribution | Notes |
|---|---:|---:|---:|---|
| Frontend UI / screens | 25% | 88% | 22.0 | 13 screens, 20 components, all 7 modules live |
| Backend API & logic | 20% | 90% | 18.0 | 59 endpoints across 4 routers |
| Database & data model | 8% | 95% | 7.6 | 17 tables, seeded, 111 products |
| Auth & security | 7% | 85% | 6.0 | Sessions, scrypt, per-route guards |
| PDF & share pipeline | 10% | 90% | 9.0 | PDFKit, QR, content-hash cache |
| Image storage infra | 5% | 40% | 2.0 | Interface + local driver; **no R2 adapter** |
| **AI services** | 10% | **5%** | 0.5 | **Nothing connected. UI shells only.** |
| **Real content / assets** | 10% | **0%** | 0.0 | **Every image is procedurally drawn** |
| Deployment / ops | 5% | 0% | 0.0 | Nothing deployed anywhere |
| **Total** | 100% | | **~65%** | |

### Also at zero, and worth stating plainly

- **Automated tests: 0.** There is no test runner installed in either package.
  Everything has been verified by hand or by driving the running app in a
  browser. For a system whose whole job is producing correct PDFs from a
  catalogue, this is the largest quality risk carried today.

---

## 3. The stack — everything used, and why

### Frontend

| Thing | Version / choice | Why this one |
|---|---|---|
| **React 18 + TypeScript** | — | Chosen by you from a 3-option decision. Widest hiring pool, best iPad Safari story. |
| **Vite** | build tool | Fast HMR; the dev loop matters when tuning a visual app. |
| **PWA** | installable | The iPad gets a home-screen icon and full-screen chrome-less launch. No App Store review, no Apple developer account, no native build. |
| **HashRouter** | react-router-dom | Survives being served from any static path without server rewrite rules. |
| **Zustand** | state | 6 small stores. Chosen over Redux because there is no async orchestration to speak of, and over Context because of re-render cost on a tile wall. |
| **pdfjs-dist** | PDF viewing | Renders catalogues **in-app** — rule 3. This is the single dependency that makes rule 3 possible. |

**Dependencies, complete:** `react`, `react-dom`, `react-router-dom`, `zustand`, `pdfjs-dist`. That is all five. Deliberately no UI kit, no CSS framework, no animation library — the visual language is bespoke and a framework would have fought it.

### Backend

| Thing | Choice | Why this one |
|---|---|---|
| **Node + Express + TypeScript** | — | Same language as the frontend; one mental model. |
| **SQLite via Drizzle ORM + `@libsql/client`** | database | See the note below — this choice was forced. |
| **PDFKit** | PDF generation | Draws PDFs from primitives. **No headless Chrome**, which would have meant a 400MB image, ~1GB RAM per render, and a much bigger VPS. |
| **`qrcode`** | QR codes | Pure JS, no native deps. |
| **`sharp`** | image processing | Ships prebuilt binaries. Strips EXIF, generates derivatives. |
| **`multer`** | uploads | Memory storage — bytes go straight to the storage adapter, never to a temp file. |
| **`zod`** | validation | Every request body is parsed before it reaches logic. |
| **`cors`** | — | The iPad and the API are different origins in dev. |
| **`scrypt`** (node:crypto) | passwords | See note below. |

**Why `@libsql/client` and not `better-sqlite3`:** `better-sqlite3` requires
node-gyp compilation and has **no prebuilt binary for Node 24 on Windows**.
Your machine is Windows 11 on Node 24. The build failed. `@libsql/client` is
prebuilt, speaks the same SQL, and gives a free upgrade path to hosted **Turso**
by changing two environment variables and nothing else.

**Why `scrypt` and not bcrypt/argon2:** identical reason — both need native
compilation. `scrypt` is in Node's standard library, is memory-hard, and is an
accepted password hash. Zero install risk.

**Why server-side bearer tokens and not JWT:** a JWT cannot be revoked before it
expires. If an iPad is lost in a showroom, you need the session dead *now*. The
`sessions` table makes that a single DELETE. Tokens are sent in the
`Authorization` header, not cookies, which sidesteps CSRF entirely.

---

## 4. Backend architecture — full breakdown

### Shape

```
backend/src/
  server.ts          Express app, router mounting, startup
  http.ts            Shared response helpers
  config.ts          Env parsing with defaults (runs with NO .env file)

  db/
    schema.ts        17 tables, Drizzle
    client.ts        libsql connection
    seed.ts          Deterministic demo catalogue (111 products)

  repo/              THE ONLY PLACE THAT TOUCHES THE DATABASE
    catalogue.ts     Reads + catalogueVersion() fingerprint
    cache.ts         In-memory snapshot, synchronous lookups
    designs.ts       Moodboards / free-style / IVA saves
    shares.ts        Share bundles
    assets.ts        Asset rows
    admin.ts         CRUD + draft/publish

  routes/
    auth.ts          login / logout / me / change-password
    studio.ts        13 routes, the app's write surface
    admin.ts         Catalogue CRUD, users, stats
    assets.ts        Upload + variant serving

  auth/
    passwords.ts     scrypt hash + timing-safe verify
    sessions.ts      Create / validate / revoke
    users.ts         User records
    middleware.ts    requireAuth, requireAdmin
    rateLimit.ts     Login throttling

  storage/
    adapter.ts       The 5-method interface
    local.ts         Disk driver (only one implemented)
    index.ts         Driver selection

  pdf/
    generate.js      PDFKit document builder
    cache.ts         Content-hash keyed cache

  share/sections.ts  Zod discriminated union for share bundles
  assets/images.ts   sharp pipeline: identify → strip → derive
  render/tileFace.js Procedural tile artwork (placeholder imagery)
  pages/landing.js   The client's phone page (server-rendered HTML)
```

### The 17 tables

`products`, `collections`, `catalogues`, `catalogue_products`, `videos`,
`video_products`, `panels`, `panel_products`, `rooms`, `room_surfaces`,
`saved_rooms`, `designs`, `favourites`, `shares`, `assets`, `users`, `sessions`.

Currently seeded with **111 products, 8 designs, 2 users**.

### The 59 endpoints, grouped

**Public / read (no auth):**
`GET /api/health` · `GET /api/catalogue` · `GET /api/products/:id` ·
`GET /api/catalogues/:id/file` · `GET /api/videos/:id/file` ·
`GET /api/rooms/:roomId/surfaces/:surfaceId/materials` ·
`GET /s/:id` (client phone page) · `GET /s/:id/pdf` · `GET /:kind/:year/:id/:variant` (asset variants)

**Studio — 13 routes, each individually `requireAuth`:**
designs (GET/POST/PUT/DELETE), favourites (GET/PUT/POST/DELETE),
saved-rooms (GET/POST/PUT/DELETE), surface defaults (PUT)

**Auth:** `POST /login` · `POST /logout` · `GET /me` · `POST /change-password`

**Admin (`requireAdmin`):** products, collections, catalogues, videos, panels,
rooms CRUD; publish/unpublish; users; sessions; `/stats`; `/coverage`; `/facets`

**Share:** `POST /api/share` · `GET /api/shares` · `POST /api/shares/:id/revoke`

### Six design decisions worth knowing

**1. The repo layer is the only database caller.**
No route file imports Drizzle. This is what makes the one-catalogue rule
enforceable rather than aspirational.

**2. An in-memory catalogue cache with synchronous lookups.**
`repo/cache.ts` holds the published catalogue in memory. `refresh()` builds the
new snapshot and *then* swaps the reference — it never empties the cache first,
so a request landing mid-refresh sees the old data rather than nothing.

**3. PDFs store references, never copies.**
A share bundle stores product *ids*. When the client opens the link, specs are
read live. Correct a typo in a product's finish and every previously-shared PDF
shows the corrected value. This is rule 1 extended through time.

**4. PDF caching is keyed on a content fingerprint.**
`catalogueVersion()` hashes the `updated_at` of products, collections,
catalogues, videos, rooms, panels **and room_surfaces**. Change anything the PDF
could show and every cached PDF is invalidated automatically.
*Known gap:* `setSurfaceDefault` does not bump `rooms.updated_at` — see §9.

**5. Auth is applied per-route, not per-router.**
`app.use('/api', requireAuth, studioRouter)` would gate `/api/health`.
`studioRouter.use(requireAuth)` has the same flaw. Both were written and both
were wrong. There is a long comment in `routes/studio.ts` explaining this —
**do not "simplify" it.**

**6. Local-first with background sync.**
The frontend writes to localStorage immediately and pushes to the server on a
debounce (900ms for favourites). A dead network never loses a client's
shortlist. On sign-in, local and server sets are **union-merged**, not
overwritten.

---

## 5. Image storage — the complete answer

### What is implemented

A **5-method storage interface** (`storage/adapter.ts`): `put`, `get`, `head`,
`delete`, `publicUrl`. Nothing above this interface knows which driver is in
use.

**One driver exists: `local`.** Files go to `backend/assets/uploads`. Its
`publicUrl()` returns `null`, so the API streams the bytes itself.

### The upload pipeline (`assets/images.ts`)

Three things happen, none optional:

1. **Identified by content, not filename.** `sharp` reads the actual header. A
   `.jpg` that is really something else is rejected rather than stored.
2. **Metadata stripped.** A client's phone photo of their own kitchen can carry
   **GPS coordinates in EXIF**. Those would otherwise travel into a PDF the
   client forwards to someone else. `sharp` drops all metadata.
3. **Derivatives generated** per asset kind:

| Kind | Variants generated |
|---|---|
| `product` | full 1600px q82 · card 640px q78 · thumb 220px q70 |
| `texture` | full 1200px q85 · card 480px q78 |
| `pano` | full 4096px q80 · preview 1024px q70 |
| `panel` | full + card |
| `mask` | **stored once, losslessly, untouched** |

Masks are the exception because they define which pixels of a room photo are
paintable. Resizing or lossy-compressing one blurs the boundary between a wall
and a ceiling, and the material bleeds.

### What is NOT implemented

**The R2 adapter.** Deliberately. An untested S3 client and a ~10MB SDK sitting
in the tree for a bucket that does not exist is weight without benefit. Getting
the *interface* right was the part that had to happen now. Building the driver
is roughly a day once credentials exist.

### Why Cloudflare R2 is the recommendation

**R2 charges no egress fees.** Client phones streaming video and downloading
PDFs is pure egress — it is the one cost in this system that grows with actual
use. On S3, a successful showroom becomes an expensive one. On R2 it does not.
R2 is S3-API-compatible, so the adapter is standard code.

### The state of images today — read this carefully

**There are zero real images in the system.** The `assets` table has **0 rows**
and `backend/.data/` contains only the database file.

Every tile you see is **drawn procedurally** by `render/tileFace.js` (server, for
PDFs and the phone page) and `TileImage.tsx` (browser) from a colour palette and
a seeded random function. They are placeholders, marked as such.

This is the single largest gap between the current build and something you could
put in front of a customer, and it is **content, not code**.

---

## 6. AI services — the complete answer

### Short version: **no AI provider is connected. None. Zero API calls.**

There is exactly one AI-related line in the entire codebase, and it is a
commented-out placeholder in `backend/.env.example`:

```
# ANTHROPIC_API_KEY=
```

There is no `backend/src/ai/` directory. Nothing calls Anthropic, OpenAI,
Replicate, Stability, or anything else. I want that unambiguous, because both
features *look* like they work.

### What the two "AI" features actually do today

**AI Search (`components/AiSearch.tsx`)** — you type or speak a sentence, and it
turns into catalogue filters, showing a live count of matches. It works. It is
**rule-based keyword matching against known facets**, running entirely in the
browser. No model involved.

**IVA (`screens/Iva.tsx`, 299 lines)** — you pick a material, describe a room,
and it composes a picture. It works. It is a **procedural scene composer**
running on the iPad (`data/iva.ts`): it draws a room from primitives and applies
the chosen material. No model involved.

The IVA screen has a status line that says the picture is composed on the iPad,
and a disclaimer under every result that it is not an accurate render. That
wording follows into the PDF. **Do not remove it** — presenting an imagined room
as a real render is a commercial misrepresentation risk (spec §18, §32).

### The plan when you want real AI

**AI Search → Claude (Anthropic API), ~$3–8/month**

The critical design point: **the model never returns products.** It returns
*filters*, which the server then applies to the real catalogue.

```
"something dark and matte for a bathroom floor, big format"
        ↓  Claude, structured tool-use output
{ colour: "Black", finish: "Matte", application: "Floor",
  space: "Bathroom", minSize: 800 }
        ↓  server applies to catalogue
        real products, or an honest "nothing matches"
```

This makes an invented product **structurally impossible**, which is the whole
reason for the design. A model that returned product names could hallucinate a
tile that does not exist, and the owner would say it out loud to a customer.

- Model: `claude-sonnet-5` (fast and cheap enough for interactive use)
- Cost: a few hundred tokens per search; realistically single-digit dollars/month
- Fallback: **keep the current rule-based path** and use it whenever the API is
  slow, errored, or offline. A showroom with bad Wi-Fi must still filter.

**IVA → an image generation provider, provider not yet chosen**

This is the one genuinely per-use cost, roughly **$0.04 per image**. Options are
Google Imagen, OpenAI gpt-image, Replicate-hosted models, or Stability. **This
is a decision I need from you** (see §8), because it is a cost and vendor
commitment, not a technical toss-up.

Required regardless of provider:
- Server-side rate limiting (a bored owner can spend real money in a minute)
- Aggressive caching on (material + prompt) — the same demo gets shown repeatedly
- The disclaimer stays, in the app and in the PDF
- The generated image saves as an asset so a share link keeps working later

---

## 7. Module-by-module status

| Module | State | What is missing |
|---|---|---|
| **Home** | Done | Real hero imagery |
| **iCollections** | Done | Real photography |
| **Collection detail** | Done | Real photography |
| **iShelf** | Done | **Real catalogue PDFs and real videos** |
| **iPanel** | Done | Real photography |
| **iMerchandise** | Done | **Real panel photographs**; physical panel data |
| **iMockup** | ~80% | **Real 360° panoramas + surface masks.** Label clipping bug (§9) |
| **Deco Cover** | Done | — |
| **Moodboard** | Done | — |
| **Free Style** | Done | — |
| **IVA** | UI done | Real image generation (§6) |
| **Favourites** | Done | — |
| **Share / PDF** | Done | Real imagery flows through automatically |
| **Client phone page** | Done (backend-rendered) | The in-app *preview* of it (reference screen 9) is unstyled |
| **Admin** | Done | Bulk import for real catalogue data |

---

## 8. What I need FROM YOU — the complete requirement list

Ordered by how long each takes to obtain. **A is the critical path** — it has the
longest lead time and everything visual depends on it.

### A. Content and assets — the biggest blocker, start now

| # | What | Format | Notes |
|---|---|---|---|
| A1 | **Product photography** | JPG/PNG, ≥1600px longest edge, square | The most important item on this list. Flat tile faces, consistent lighting, on-white or neutral. One per product. |
| A2 | **The real product list** | CSV or Excel | Name, code, collection, colour, finish, material, sizes, thickness, application (floor/wall), space (bath/kitchen/…), description. I will write the importer. |
| A3 | **Collection names + descriptions** | Text | Plus one hero image each. |
| A4 | **Catalogue PDFs** | PDF | The actual brochures for iShelf. |
| A5 | **Product videos** | MP4 (H.264) | Plus which products appear in each. |
| A6 | **360° room panoramas** | Equirectangular JPG, ideally 4096px wide | For iMockup. |
| A7 | **Surface masks for each panorama** | **PNG, lossless, one per surface** | White = paintable, black = not. One mask per surface (floor, left wall, back wall…). **This is the fiddly one** — without masks, iMockup cannot swap materials on real rooms. |
| A8 | **Display panel photographs + layouts** | JPG + a list | Which products sit on which physical panel, and where. |
| A9 | **Brand assets** | SVG logo, exact hex codes, licensed font files | I am using Cormorant Garamond + Inter as stand-ins. |

### B. Accounts and credentials — you create, I never see the values

**Never paste a secret into a chat.** Put them in `backend/.env`, which is gitignored.

| # | What | For | Approx cost |
|---|---|---|---|
| B1 | **Cloudflare account + R2 bucket** | Asset storage | ~$0.015/GB/month, **no egress fees** |
| B2 | **A domain** | QR links must be short and trustworthy | ~$10–15/year |
| B3 | **A VPS** (Hetzner/DigitalOcean, 2GB) | Hosting | ~$6–12/month |
| B4 | **Anthropic API key** | AI Search | ~$3–8/month |
| B5 | **Image-gen provider account** | IVA | ~$0.04/image |
| B6 | *(Optional)* **Turso** | Hosted SQLite instead of a file | Free tier is plenty |

Estimated running cost once live: **roughly $20–35/month** plus IVA usage.

### C. Decisions only you can make

| # | Question | Why it matters |
|---|---|---|
| C1 | **Which image-gen provider for IVA?** | Cost and vendor commitment. I will recommend one if you would rather I chose. |
| C2 | **How many named accounts, and who?** | You chose named email+password accounts. I need the list. |
| C3 | **How long do share links live?** | 30 days? Forever? Affects storage and client expectations. |
| C4 | **Should clients be able to re-download later?** | Changes whether links stay live indefinitely. |
| C5 | **Multi-showroom?** | If yes, the data model needs a tenant concept — **much cheaper to decide now than later.** |
| C6 | **Pricing in PDFs?** | Currently absent entirely. If prices belong there, I need the data and the rules. |
| C7 | **Languages?** | English only today. Retrofitting i18n is expensive. |

### D. Access I would need for deployment

- SSH access to the VPS, or permission to set it up
- DNS control for the domain
- A decision on backup destination and retention

---

## 9. Pending work — the complete list, prioritised

### P1 — Blocks a real demo

| # | Task | Effort | Blocked by |
|---|---|---|---|
| 1 | **Bulk import pipeline** for real products + images | 2–3 days | A1, A2 |
| 2 | **R2 storage adapter** (implement the 5 methods, flip `STORAGE_DRIVER`) | 1 day | B1 |
| 3 | **Deployment**: Docker, Caddy (TLS), automated DB backups | 2–3 days | B2, B3 |
| 4 | **Test suite** — Vitest, starting with the PDF pipeline and share bundles | 3–4 days | nothing |

### P2 — Completes the product

| # | Task | Effort | Blocked by |
|---|---|---|---|
| 5 | **AI Search via Claude**, with the rule-based path kept as fallback | 2 days | B4 |
| 6 | **IVA real generation** + rate limiting + caching | 3 days | B5, C1 |
| 7 | **iMockup label clipping** — labels live inside the pannable SVG and clip at viewport edges. Correct fix: HTML overlays positioned against the viewport, not SVG children. | 1 day | nothing |
| 8 | **Client phone preview** styled to reference screen 9 (QR + phone mockup). The underlying share flow and phone page already work. | 1 day | nothing |
| 9 | **Real panorama + mask handling** in iMockup | 2 days | A6, A7 |

### P3 — Hardening

| # | Task | Effort |
|---|---|---|
| 10 | Fix: `setSurfaceDefault` does not bump `rooms.updated_at`, so a surface-default change may serve a stale cached PDF | 2 hours |
| 11 | Accessibility pass — focus order, screen-reader labels on icon-only buttons | 2 days |
| 12 | Error boundaries + an offline indicator | 1 day |
| 13 | Real iPad hardware testing (Safari, not a desktop emulation) | 1 day |
| 14 | Analytics — which products get shown and shared | 2 days |

---

## 10. The plan — four phases

**Phase 1 — Real content (2 weeks, gated on you)**
You supply A1–A4. I build the bulk importer, the R2 adapter, and swap procedural
art for real photography everywhere. **Outcome: Tile Theory stops looking like a
prototype.**

**Phase 2 — Deploy (1 week)**
Docker + Caddy + backups on a VPS, real domain, QR codes that work on cellular
rather than only on showroom Wi-Fi. **Outcome: usable in an actual showroom.**

**Phase 3 — Intelligence (1 week)**
Claude-backed AI Search with fallback; IVA on a real provider with rate limits
and caching. **Outcome: the two features that currently only look smart become smart.**

**Phase 4 — Hardening (2 weeks)**
Test suite, accessibility, iPad hardware testing, analytics.
**Outcome: something you can hand to staff without supervising it.**

**Critical path is Phase 1, and it is gated on your photography.** Everything
technical in Phases 2–4 can proceed in parallel; the content cannot be hurried
by me. **If you do one thing after reading this, commission the product
photography.**

---

## 11. Invariants — do not break these

For whoever picks this up next:

1. **Never let a module keep its own copy of product data.** Read through
   `repository` (frontend) or `repo/` (backend). Always.
2. **Never bounce to an external tab.** PDFs use `pdfjs-dist`; video uses the
   in-app player.
3. **Never remove the IVA disclaimer**, in the app or in the PDF.
4. **Never collapse per-route auth in `routes/studio.ts` into router-level
   middleware.** It has been wrong twice. Read the comment there.
5. **Share bundles store ids, never copies** of product data.
6. **Masks are never resized or lossy-compressed.**
7. **Anything prefixed `VITE_` is compiled into JavaScript the browser
   downloads.** Never put a secret there.
8. **`catalogue.snapshot.json` is generated.** Edit the database and run
   `npm run sync:catalogue`. Never hand-edit it.

---

## 12. Gotchas learned the hard way

**Screenshots in an automated browser are reliable for *appearance*, not
*geometry*.** Device pixel ratio and viewport clipping produced three separate
false bug reports during this build (a grid that "stopped at 60% width" was
actually 34px from the edge). **For anything about size or position, use
`getBoundingClientRect`, not your eyes on a screenshot.**

**CSS class collisions are silent and expensive.** A `.rail` class was used by
both the sidebar and the horizontal content rails. The sidebar's
`flex: 0 0 var(--rail)` crushed content rails to 74px and sent a scroll track to
`left: -403px`. Content rails are now `.hrail*`. **Prefix component classes.**

**`cqw` units silently do nothing without an ancestor `container-type`.** This
clipped moodboard labels to `KITCHE`.

**Percentage width and percentage height resolve against different bases.** This
squashed the iMockup room. Use `aspect-ratio`.

**Navigating to the same origin in a HashRouter app only changes the hash — it
does not reboot the app.** I reported sync as "failing" because of this. To
genuinely reload, force it.

**`.ptile__heart` is a `<span>` wrapper; the real control is
`.ptile__heart button`.** Cost me a false failure report on favourites sync.

**A theme inversion is not a find-and-replace.** Flipping to the dark palette
left 36 buttons with `background: var(--ink)` that became ivory-on-ivory. Two
`background:#fff` remain and are **correct** — the QR panel (a camera needs the
white quiet zone) and the PDF canvas (paper is white). Do not "fix" those.

---

## 13. How to run it

```bash
cd backend && npm install && npm run db:push && npm run db:seed && npm run dev
```

```bash
cd frontend && npm install && npm run dev
```

Backend on `:4000`, frontend on `:5173`. **No `.env` file is required** — the
backend detects sensible defaults at startup, including your LAN address so QR
codes work from a phone on the same Wi-Fi.

To open it on a real iPad, set `VITE_API_BASE` in `frontend/.env.local` to the
LAN address the backend prints at startup. The iPad cannot reach `localhost` —
that would be the iPad itself.

**Useful scripts:**

| Command | Does |
|---|---|
| `npm run auth:create-admin` | Creates an owner account (backend) |
| `npm run sync:catalogue` | Regenerates the frontend snapshot from the database |
| `npm run db:studio` | Opens a database browser |
| `npm run typecheck` | Type-checks the backend |

---

## 14. If you are an AI assistant reading this

You have the full picture above. Before writing code:

1. Read `Tile Theory-app-flow.md` for *what*, `ARCHITECTURE.md` for *how*.
2. Respect §11 (invariants) absolutely.
3. Check §9 for what is actually pending — do not re-solve solved problems.
4. **Do not connect an AI provider without asking.** §6 explains why the
   filters-not-products design matters, and IVA costs real money per image.
5. The procedural imagery is intentional placeholder, not a bug. Replacing it
   requires real photography (§8 A1), not better code.

---

## 15. AI provider decision + cost model (21 Aug 2026)

### The tiering insight

~80% of IVA generations are throwaway drafts (owner rewording mid-conversation);
~20% are keepers that reach a moodboard or PDF. **Tier the quality accordingly** —
this halves the bill before caching is even considered.

### Verified pricing

| Model | Per image |
|---|---:|
| GPT Image 2 — low / med / high | $0.005 / $0.041 / $0.165 |
| Nano Banana Pro (Gemini 3 Pro Image) 2K / 4K | $0.134 / $0.24 |
| Nano Banana Pro batch 2K | $0.067 — **unusable, not real-time** |

Text/vision: **Gemini 3.6 Flash** $0.50 / $3.00 per M tokens (NOT Pro at $2/$12 —
sentence-to-filters does not need Pro).

### Cost for 3,000 images (2,400 drafts + 600 keepers)

| Config | Drafts | Keepers | Raw | 50% cache |
|---|---|---|---:|---:|
| A Budget | GPT-I2 low | GPT-I2 high | $111 | ~$56 |
| **B Balanced (recommended)** | GPT-I2 med | Nano Banana Pro 2K | **$179** | **~$89** |
| C Quality | NBP 2K | NBP 2K | $402 | ~$201 |

Naive worst case (all NBP 4K, no cache): $720.

### Total monthly at 3,000 images, Config B

Images $89 · AI text/vision $5 · VPS $10 · R2 ~$1 · domain ~$1 = **~$106/month**
(worst case ~$196). At 500–1,000 images/month this drops to **$15–30**.

### Why Nano Banana Pro for keepers

The generated tile must be **the real catalogue tile**, or the owner is showing a
customer a product that is not for sale. That makes this text+reference→image,
not text→image. Reported strengths: up to 14 reference images, ~5 consistent
subjects, stronger on product surface gloss and photorealistic material. GPT
Image 2's strength is different — reasoning-driven targeted edits.

### DECIDE WITH A BAKE-OFF FIRST (~$3, 2 days)

10 real tiles × 5 room prompts × both providers. **No published benchmark tested
tile surfaces.** Polished porcelain and matte stone will not behave the same.
This decides Config A vs B — do not commit before running it.

### Revised: use Gemini for AI Search too

Earlier in this document I recommended Claude for AI Search. **Superseded.** If a
Google key is already bought for images, consolidating on Gemini 3.6 Flash gives
one vendor, one key, one bill, one failure mode. All three model families handle
sentence-to-filters equally well and it costs single digits either way.

### Planned structure

```
backend/src/ai/
  adapter.ts   generate(prompt, refs, tier)
  gemini.ts    Nano Banana Pro + Flash
  openai.ts    GPT Image 2
  index.ts     driver + tier routing (AI_IMAGE_PROVIDER)
  cache.ts     keyed on (tileId + normalised prompt + tier)
```

### Guardrails — non-negotiable

- **Hard monthly spend cap in code**, not just a dashboard alert. On breach, fall
  back to the existing procedural composer rather than failing.
- Per-session rate limit.
- Cache before spend, always.
- Disclaimer stays, in app and in PDF.

Sources: pricepertoken.com · aifreeapi.com · openrouter.ai · costgoat.com ·
intuitionlabs.ai · help.apiyi.com · benchlm.ai

---

## 16. DECISION (21 Aug 2026) — supersedes §15 provider choice

**Owner's decision: GPT Image 2 only. Low and Medium tiers only.**
Nano Banana Pro dropped (too expensive). High tier dropped.

This supersedes the Config B recommendation in §15. §15 is kept for the
reasoning and the verified pricing; the numbers below are the ones to build to.

### Chosen: Config A2 — Low for drafts, Medium for keepers

| Config | Drafts (2,400) | Keepers (600) | Raw | 50% cache | 65% cache |
|---|---|---|---:|---:|---:|
| A1 All Low | $0.005 | $0.005 | $15.00 | $7.50 | $5.25 |
| **A2 Low+Mid — CHOSEN** | $0.005 | $0.041 | **$36.60** | **$18.30** | **$12.81** |
| A3 All Mid | $0.041 | $0.041 | $123.00 | $61.50 | $43.05 |

### Sensitivity to the draft/keeper split (A2)

| Split | Raw | 50% cache |
|---|---:|---:|
| 90/10 | $25.80 | $12.90 |
| 80/20 | $36.60 | $18.30 |
| 70/30 | $47.40 | $23.70 |
| 60/40 | $58.20 | $29.10 |

The 80/20 assumption barely affects the outcome — **do not spend effort tuning
it.** Even 60/40 stays under $30/month.

### Total all-in

Images $18 · Flash text/vision $5 · VPS $10 · R2 ~$1 · domain ~$1
= **~$35/month, ~$420/year.** Worst case ~$54/month.

**Infrastructure now costs more than the AI.** The hard spend cap is therefore a
safety rail, not a budget control — still build it, but it is no longer load-bearing.

### Consequences for the build

- **One vendor, one key: OpenAI.** `openai.ts` driver is the only one needed at
  launch. Keep `adapter.ts` anyway — reversibility is nearly free and the tier
  routing needs it regardless.
- **Expose the tier as config**, not a constant:
  `AI_IMAGE_TIER_DRAFT=low`, `AI_IMAGE_TIER_KEEPER=medium`. Re-tuning must not
  require a deploy.
- **Phase 0 shrinks** from a two-day two-vendor bake-off to a ~20-minute check
  that Low is acceptable for drafts.
- Gemini 3.6 Flash remains the pick for AI Search + vision (§15). This means two
  vendors overall (OpenAI images, Google text) — revisit only if that friction
  proves annoying; the cost difference is negligible either way.

### OPEN ISSUE — medium tier in full-page PDFs

Medium is ~1024px ≈ 7in at 150dpi. A **full-page** IVA render in an A4 PDF will
look soft.

Chosen mitigation: **place IVA images at half-page in the PDF**, where 1024px is
sharp — and it reads better anyway, with the imagined room beside the real specs.
Do NOT solve this by raising the keeper tier to high ($99/mo at 600 keepers,
which defeats the whole decision).

Only IVA output is affected. Product photography, moodboards and Free Style
compositions use real assets and are unaffected.

---

## 17. Backend hardening pass (21 Aug 2026)

Audit → fix → test → verify. Three real defects found, all fixed, all covered by
regression tests that were confirmed to FAIL against the old code.

### DEFECT 1 — membership replacement destroyed data (severity: high)

`replaceMembership()` in `repo/admin.ts` deleted a catalogue's whole product set
and then inserted the new one, **as two separate awaits**. A rejected insert left
the delete already committed.

**Proven, not theorised:** a catalogue holding 21 products was reduced to 0 by a
single failed write, and the caller saw only a 500.

The trigger is completely ordinary — one unrecognised product id fails the
foreign key, which is exactly what **a bulk import with a typo** produces. That
is the next thing this codebase is scheduled to do.

The comment above the function already claimed atomicity: *"a single write avoids
a half-applied membership if something fails midway."* The intent was right; the
code never delivered it.

**Fix:** both statements now run in one `db.batch([...])` transaction.
**Also:** unknown ids are now named before writing, so the caller gets
`409 Unknown product ids: p-typo-one, p-typo-two. Nothing was changed.` instead
of an opaque 500. Five admin routes gained `.catch(conflict)` to carry it through.

### DEFECT 2 — product codes had no uniqueness guarantee (severity: medium)

`products.code` carried a plain index, not a unique one. `createProduct()`
checked the code was free and then inserted — a TOCTOU gap. Two concurrent
saves, or a bulk import run twice, both pass the check and both write.

The product code is what a client reads back to a supplier when ordering, so
duplicates are a commercial error rather than untidy data.

**Fix:** `uniqueIndex('products_code_idx')`. `asCodeConflict()` translates the
database rejection into the same 409 the courtesy check gives, so callers see
one consistent answer however the clash is detected.

### DEFECT 3 — PDF fingerprint could go stale (severity: medium)

`pdf/cache.ts` memoised the catalogue fingerprint for 5 seconds, cleared by
`invalidateVersion()` — called **only from the HTTP admin routes**. Any write
arriving another way (bulk importer, seed, maintenance script) left the
fingerprint stale, and a client opening their link inside that window was served
a PDF built from the OLD catalogue. Wrong specifications on a document the client
keeps is the one failure this system must not have.

The file's own comment disclaimed exactly this: *"correctness is a property of
the key, not of remembering to clear anything."* The memo reintroduced the
remembering.

**Measured before deciding:** `catalogueVersion()` costs **0.386 ms**, so at 200
PDF requests/day the memo saved **77 ms per day in total**.

**Fix:** memo removed; the fingerprint is read fresh per request. Correctness no
longer depends on the entry point. `invalidateVersion()` deleted.

### Also fixed

- **Expired sessions** were purged only at boot. A showroom server runs for
  months, so dead rows accumulated the whole time. Now swept daily on an
  `unref()`ed interval.
- **`server.ts` now exports `app`** and suppresses the listener under
  `NODE_ENV=test`, so tests drive the real routing table rather than a stand-in.

### CORRECTION to §9 item 10

The earlier finding *"`setSurfaceDefault` does not bump `rooms.updated_at`, so a
surface-default change may serve a stale cached PDF"* was **wrong**.
`catalogueVersion()` already hashes surface defaults directly via a
`group_concat` over `room_surfaces` (`repo/catalogue.ts:285`), so the value is
covered without needing the timestamp. No action required.

### Test suite — was 0, now 61

`npm test` (Vitest). Runs against a **throwaway database** built from the real
schema and the real seed; `DATABASE_URL` is set in `vitest.config.ts` so a run
cannot be pointed at the development database by forgetting a flag.

| File | Tests | Covers |
|---|---:|---|
| `membership.test.ts` | 6 | The data-loss regression, atomicity, ordering, de-duplication |
| `auth.test.ts` | 11 | scrypt hash/verify, salting, malformed hashes, session revocation, disabled users |
| `share.test.ts` | 12 | All six section kinds, malformed bundles rejected at CREATE not render |
| `api.test.ts` | 16 | Public vs guarded routes, draft leakage, share round trip, error shapes |
| `catalogue.test.ts` | 8 | Code uniqueness, facet normalisation, draft default, fingerprint |
| `pdf.test.ts` | 8 | Every section kind renders, dangling refs degrade, cache keys |

**One test was caught passing vacuously and rewritten.** "The catalogue never
leaks drafts" asserted against seed data in which all 111 products are published
— it would have passed whether or not the filter worked. It now creates a draft,
proves it is hidden, publishes it, and proves it appears.

### Wiring verified live, not by inspection

Against the running pair (backend :4000, frontend :5173):

| Check | Result |
|---|---|
| `/api/health`, `/api/catalogue` anonymous | 200 · 111 products |
| `/api/designs`, `/api/admin/stats` anonymous | **401** |
| Login → bearer token → same routes | **200** |
| Duplicate product code via admin API | **409**, readable message |
| Catalogue PATCH with two bad ids | **409**, both ids named, **21 products preserved** |
| Valid catalogue PATCH | 200 |
| Frontend fresh load | **zero console errors**, `/api/catalogue` 200 |
| Layout at 1180×820 | no horizontal overflow; grid 30px from edge |

Frontend `tsc -b` and `vite build` both clean.

### Revised scorecard

| Area | Was | Now |
|---|---:|---:|
| Backend API & logic | 90% | 95% |
| **Automated tests** | **0%** | **~55%** |
| Overall shippable product | ~65% | **~70%** |

Still zero: real content, AI providers, deployment, R2 driver.

---

## 18. Full wiring audit — every endpoint vs the frontend (21 Aug 2026)

Method: enumerated all 60 backend endpoints, scanned the frontend for every
`/api/...` reference however the string is built, then exercised each path live
against the running pair.

### DEFECT 4 — the surface-material rule existed twice and the copies disagreed (severity: high)

`filterMaterialsForSurface()` (backend) and `repository.materialsForSurface()`
(frontend) implemented **different rules**, while a comment in each claimed they
matched.

| Surface | Backend allowed | iPad offered | |
|---|---:|---:|---|
| **floor** | 95 | **111** | iPad offered 16 materials the server excludes |
| **counter** | 95 | **81** | a different set entirely |
| wall / feature | 111 | 111 | agreed by accident |

Both `floor` and `counter` are in live use. The consequence: **a client was shown
materials the server considers unsuitable**, and a PDF rendered server-side would
have listed a different set than the screen showed — a direct breach of the
one-catalogue rule (§14.1).

Each copy also held a *real* constraint the other lacked:
- backend: floors and counters take wear → no 9mm marble
- frontend: a counter is a worktop → no structured faces

Neither was wrong; both were incomplete.

**Fix, in two parts.**

1. **The rule now carries both constraints.** A counter excludes thin marble
   *and* structured faces. New figures: `floor 95 · counter 65 · wall 111 ·
   feature 111`.

2. **The frontend no longer has a rule at all.** The backend applies it once and
   ships the ANSWER in the catalogue payload as `surfaceMaterials`
   (`Record<surfaceKind, productId[]>`); `materialsForSurface()` is now a lookup.
   Shipping the result instead of the rule removes the whole class of bug — two
   copies drift, one copy cannot. iMockup still works offline (§16), which
   calling the per-surface endpoint would not have.

Note this file's own comment had already recorded a previous 3-way drift of this
same rule being consolidated onto the backend. **The frontend copy was missed
that time.** It is now structurally impossible.

**Also caught while fixing:** `refreshCatalogue()` adopts a key only if it
arrives as a non-empty *array*. `surfaceMaterials` is an object, so it would have
been silently ignored on every refresh, pinning iMockup to whatever shipped in
the snapshot. Merge extended to handle it.

### Coverage matrix

**Wired and verified live (18 paths):**

| Endpoint | Verified |
|---|---|
| `GET /api/health` | 200 |
| `GET /api/catalogue` | 111 products |
| `GET /api/products/:id` | 200 |
| `GET /api/catalogues/:id/file` | 200 |
| `GET /api/videos/:id/file` | 404 *"asset pending"* — **handled gracefully**, see below |
| `GET /api/rooms/:roomId/surfaces/:surfaceId/materials` | agrees with payload on all 4 kinds |
| `POST/GET /api/auth/login`, `/logout`, `/me` | 200 |
| `GET/POST/PUT/DELETE /api/designs`, `/api/designs/:id` | 201 / 200 / 200 / 200 |
| `GET/PUT /api/favourites/:deviceId` | round trip, 2 saved |
| `POST /api/share` | 200 |
| `GET /s/:id`, `GET /s/:id/pdf` | 200 anonymous; 404 after revoke |
| `GET/POST/PATCH/DELETE /api/admin/products*` | incl. 409 on duplicate code |
| `GET /api/admin/stats`, `/facets` | 200 |

**Live but never called by the app (dead endpoints):**

| Endpoint | Status | Assessment |
|---|---|---|
| `GET/POST/PUT/DELETE /api/saved-rooms` (4) | Works (201/200) | **No frontend reference at all.** iMockup's "Save & Share" goes straight to the share tray — which matches the spec §7 arrow `[Save this room] → Share screen`, and the dressing does survive inside the share bundle. Dead backend code, not broken UX. **Decide: wire it or delete it.** |
| `GET /api/shares`, `POST /api/shares/:id/revoke` | Works | No share-history UI. Revocation is only reachable by API. Worth a small admin screen. |
| `POST/PATCH/DELETE /api/admin/collections\|catalogues\|videos` (9) | Works | Admin.tsx covers **products only**. Everything else is API-only. |
| `PATCH /api/admin/panels/:id`, `/rooms/:id`, `PUT .../surfaces/:surfaceId/default` | Works | Same. |
| `GET /api/admin/products/:id/references` | Works | Backend uses it to guard deletes; no UI surface. |
| `GET/POST/PATCH/DELETE /api/auth/users` (4), `/sessions` (2), `/change-password` | Works | **No account-management UI.** Adding staff needs the CLI today. |
| `POST/GET/DELETE /api/assets/*` (6) | Works | **No upload UI** — this is what real photography will need. |
| `POST/DELETE /api/favourites/:deviceId/:productId` | Works | Superseded by the bulk `PUT`; fine to leave. |

**Totals: 18 wired · ~28 live-but-unused · rest internal.**

None of the unused endpoints is *broken* — they all respond correctly. The gap
is missing UI, not missing logic.

### Video assets — a good failure

`GET /api/videos/:id/file` returns 404 `'asset pending'` because no footage
exists yet. The frontend handles it properly: an "ASSET PENDING" panel naming the
exact file to drop in (`terra.mp4` → `backend/assets/videos/`), **and it still
lists "Products in this video · 6"**, so the conversation does not dead-end
(rule 2). No change needed.

### Priority for the missing UI

1. **Asset upload** — blocks real photography, which blocks everything visual
2. **Admin CRUD beyond products** — collections/catalogues/videos are API-only
3. **User management** — adding staff currently needs shell access
4. **Share history + revoke** — small screen, real value
5. **Saved rooms** — decide first whether the feature is wanted at all

### State after this pass

- Tests: **71** across 7 files (`surfaces.test.ts` added, 10 tests)
- Backend + frontend typecheck clean
- Four defects found and fixed across §17 and §18, all with regression cover

---

## 19. Dead controls (21 Aug 2026) — reported by the owner

The owner reported that the category buttons in iShelf could not be clicked.
They were right, and the cause generalised.

### DEFECT 5 — iShelf category filter was decorative (severity: medium)

All five category buttons — *All videos · Terra · Lumen · Basalt · Mica*, and
*All catalogues · Collection catalogue · Full range* — had **no `onClick`
handler at all**. `is-on` was hardcoded onto "All". They rendered correct counts
and did nothing.

Two things made it read as broken rather than merely inert: no handler, and
**no `:hover` or `:active` state in the CSS** — only an `.is-on` rule. On a
touch device that means tapping produced zero feedback of any kind.

**Fixed:**
- A single `category` state drives both tabs, **reset on tab change** — the two
  tabs use different category vocabularies, so carrying a collection id into the
  Catalogues tab would have filtered everything away and left the owner facing
  an empty shelf mid-sentence.
- Section header, module count badge and the card grid all follow the filter.
- Rail counts deliberately keep showing the WHOLE shelf, not the filtered subset.
- Hover, press and a gold selection spine matching the module sidebar.

Verified live: catalogues 7 → 6 → 1 → 7; videos 4 → 1 per collection; exactly one
selection marked at a time; tab switch resets to All.

**Also fixed while there:** filtering made counts of 1 reachable for the first
time, which exposed *"1 VIDEOS"* and *"1 CATALOGUES"*. Now agrees.

### DEFECT 6 — the product zoom control did nothing (severity: medium)

Found by scanning all 213 `<button>` elements in the frontend for missing
handlers. One real hit: `.pip__expand` on the Product Information Panel hero
image had an expand icon and `aria-label="Expand"` and **no handler**.

"Can I see that closer?" is among the most common things a client says, so the
control now does what it advertises: a full-bleed view of the surface with the
name, code, size and finish beneath it.

It layers ABOVE the panel rather than replacing it, and **Escape steps back one
level at a time** — out of the zoom first, then out of the panel — so the owner
never loses the row they were reading. Verified.

### The scan

`213 buttons scanned · 2 genuinely dead · both fixed.` The other three flagged
were false positives (the scanner matched `<button>` inside code comments, and
mis-parsed one multi-line opening tag in `ShareFlow.tsx` that does have a
handler).

Worth re-running that scan after any large UI addition — a control that looks
pressable and is not is a specific embarrassment in front of a client.

---

## 20. Asset upload UI (21 Aug 2026)

The seam where generated artwork is replaced by real photography. Built, and
tested end to end with sample images.

### DEFECT 7 — uploads could never have appeared (severity: high)

Found before writing any UI: **`TileImage` ignored `imageKey` and `textureKey`
entirely** and always rendered the procedural SVG. The component's own comment
described the intended seam — *"swap this component's output for real `<img>`
assets when photography lands"* — but the swap was never made.

So the whole upload chain would have worked, written the file, recorded the row,
set the key… and changed nothing on screen. Also `Product` in `types.ts` had no
`imageKey`/`textureKey` fields at all.

**Fixed:** `TileImage` renders an `<img>` when a photograph exists and the
generated face when it does not, with an `onError` fallback so a missing file
degrades to the generated face rather than an empty box. `tileFaceUri()` (used by
iMockup surfaces, the design canvas and IVA) returns the uploaded texture when
there is one. Exported `productImageUrl`, `productTextureUrl`, `assetUrl`.

### DEFECT 8 — asset URLs pointed at the wrong mount (severity: high)

My first implementation built `/api/assets/<key>/<variant>`. Serving is mounted
at **`/assets`**, deliberately outside the API prefix, because a client's phone
loads these from a share page with no session. Every photograph rendered as a
broken image. Caught by looking at the screen rather than at the code — the
network call 200s for the *page*, so only the visual check exposed it.

### The screen

`/assets`, admin-only, in the sidebar foot group.

Opens on **coverage**, not on an upload button, because the spec names this as
the schedule risk: *"the most common way a project like this stalls is a
finished app with only a handful of usable materials in it."* Five bars —
product photos, surface textures, panel photos, room panoramas, surface masks —
over a running total (`0 of 267` for the demo catalogue).

Per product, two slots side by side, each a click target and a drag-and-drop
target: **Photo** (the beauty shot) and **Texture** (the seamlessly tileable
surface). Filter defaults to **Still needed**, so the list burns down as work
lands. Nothing is destructive — Remove detaches and restores the generated face.

`apiUpload()` added to the api client: `api()` JSON-stringifies every body, which
a `File` cannot survive. It also sets **no Content-Type** (the browser must write
its own multipart boundary) and uses a 180s timeout rather than 8s, because a
4096px panorama on showroom Wi-Fi is not an 8-second call.

### Verified end to end with real files

Uploaded through the actual UI, not by API:

| Step | Result |
|---|---|
| PNG 1916×1077, 110KB → upload | 201 |
| Derivatives generated | `full` + `card` + `thumb`, WebP |
| Compression | 110KB PNG → **58KB WebP** |
| Coverage | `0 of 267` → `1` → `2` |
| Row leaves "Still needed" once complete | yes |
| Previews load | 640×360 and 480×352 — the exact recipe widths |
| **iPanel renders the photograph** | `<img>` for Salina White, generated face for the other 110 |
| Remove → detach | coverage back to 0, generated face restored |
| DELETE asset | 200, files and empty directories cleared from disk |

### Known gaps in this screen

1. **Panels, panoramas and masks are counted but not uploadable here.** Coverage
   reports all five; only the two product slots have upload controls. The
   backend endpoints exist (`/attach/panels/:id/image`,
   `/attach/rooms/:id/pano`, `/attach/rooms/:roomId/surfaces/:surfaceId/mask`).
2. **No orphan management.** Detaching leaves the bytes; only a direct API call
   deletes them. Upload the wrong photo, replace it, and the old file stays
   forever with no UI to find it. Matters once storage is metered per GB.
3. **Removing one of two attachments makes the row leave the "Complete" filter
   mid-task**, so the second Remove disappears. Minor, but it interrupts.
4. **One file at a time.** 400 tiles means 800 individual picks. A bulk import
   matching files to product codes by filename is the obvious follow-up.

### What the owner supplies

Per tile, **two different photographs**:
- **Photo** — square, ≥1600px, whole tile, flat-on, neutral background
- **Texture** — **seamlessly tileable**, ≥1200px, flat-lit, no shadows, no grout

Plus panels (landscape ≥2000px), panoramas (2:1 equirectangular ≥4096px), and
one lossless PNG mask per surface. JPEG/PNG/WebP/TIFF, up to 60MB. No resizing,
renaming or EXIF-stripping needed — the server handles all three.

---

## 21. Assets screen — rebuilt for a first-time user (21 Aug 2026)

Owner feedback: *"if user is new to the app then he is more confused regarding
the assets upload… avoid unnecessary fields and use only the mandatory fields."*

### What was confusing

1. **A wall of 111 rows with no starting point.** No answer to "what do I do
   first?"
2. **Photo vs texture explained in a dense paragraph.** These sound identical.
   Sending a beauty shot where a texture belongs produces a floor covered in
   visible seams, and no amount of prose makes that obvious.
3. **Five progress bars, only two of them actionable.** Coverage listed panel
   photos, room panoramas and surface masks — none of which have upload controls
   on this screen — sending a newcomer hunting for buttons that do not exist.
4. **Three filters** where two cover every case.

### What replaced it

**One clear next action at the top.** On a first visit: *"Start here — add the
first tile's two images"*, gold-edged. Afterwards it settles into
*"N of 111 tiles finished"*. A single progress ring instead of five bars, plus
the only two counts that can be acted on here.

**The difference is SHOWN, not described.** Two cards side by side: Photo is one
tile floating with space around it; Texture is nine tiles edge to edge with
hairline joins. The repeat is the whole point, and seeing it lands in a way the
sentence never did. The guide retires once one tile is complete.

**The whole panel is the drop target**, with a `+`, the label, and one plain
sentence — *"Shown on the card"* / *"Covers floors and walls"*. A small button
inside a large empty box is the fiddliest thing to hit on an iPad.

**Once filled**, the preview carries a corner badge and the actions become quiet
underlined links — Replace and Remove are corrections, not the main event, and
should not compete with the next empty slot.

**Fields reduced to the mandatory:** three filters → two (`Still needed` / `Done`,
each carrying its count). Search appears **only when the list exceeds 12 items**,
so it is absent when it would be noise.

### Two bugs found while testing the rebuild

- **The 1280px breakpoint fired on the primary device.** The iPad is 1180px
  wide, so the explanation cards stacked vertically there — turning a
  side-by-side comparison into two paragraphs and defeating the point. Cards now
  stay paired down to 700px.
- **The guide vanished after the first PHOTO**, which is exactly when the user
  still had not met the texture half — the part that actually goes wrong. It now
  stays until one tile is genuinely complete.

### Verified

Uploaded through the rebuilt UI: photo → `Photos 1/111`, guide still present;
texture → `1 of 111 tiles finished`, guide retires, row moves to Done with both
previews and badges. Detached and deleted; back to `0 assets`, no files left on
disk. 71 tests pass, both sides typecheck, frontend builds.

### Still not on this screen

Panels, room panoramas and surface masks. The backend endpoints exist; the
counts are deliberately no longer shown here, because reporting progress for
work with no control on the page is worse than omitting it. They need their own
section, or their own screen.

---

## 22. Admin portal, accounts, invitation & password reset (21 Aug 2026)

### 1. What was already present

The backend was further along than expected. Already working: login (rate
limited per email AND per IP, one generic failure message, a dummy hash
verified even when no account exists so timing does not leak, disabled-account
check), logout, `/me`, change-password (revokes every session, issues the
caller a fresh token), own-session list and revoke, users list/create/update/
delete, last-admin protection on both demote and delete, self-delete
protection, scrypt hashing.

Frontend already had `useAuthStore`, a sign-in modal, and an Admin screen
covering products only.

### 2. Gaps found

- **No unauthenticated recovery at all.** No forgot-password, no reset tokens.
- **`createUser` REQUIRED a password**, so an admin had to invent one and pass
  it along by hand — conflicting with the invitation model.
- **`updateUserSchema` accepted only `role`, `disabled`, `password`.** Name and
  email could not be edited *at all*; an admin could change someone's role but
  not correct a typo in the address they sign in with.
- No admin view of other people's sessions, no admin-initiated reset.
- No admin portal, user management, or account/security screen.

### 3. Backend changes

**New table** `password_reset_tokens` — `id, user_id, token_hash, kind
('reset'|'setup'), expires_at, used_at, created_at`, indexed on token and user.
Separate from `users` deliberately: the token has its own lifecycle, and it
keeps security-sensitive values out of the row ordinary reads touch.

**New files**
- `src/auth/resetTokens.ts` — issue, inspect, consume, purge.
- `src/auth/mailer.ts` — the `Mailer` interface plus a `console` driver.

**New endpoints**

| Method | Path | Auth |
|---|---|---|
| POST | `/api/auth/forgot-password` | public |
| GET | `/api/auth/reset/:token` | public |
| POST | `/api/auth/reset-password` | public |
| POST | `/api/auth/users/invite` | admin |
| POST | `/api/auth/users/:id/reset-password` | admin |
| POST | `/api/auth/users/:id/revoke-sessions` | admin |
| GET | `/api/auth/all-sessions` | admin |
| DELETE | `/api/auth/all-sessions/:id` | admin |
| POST | `/api/auth/sessions/revoke-others` | any signed-in |
| GET | `/api/auth/stats` | admin |

**Repo additions** — `createInvitedUser`, `setName`, `setEmail`, `userStats`,
`listAllSessions`, `adminRevokeSession`, `revokeOtherSessions`, `sessionStats`.

### 4. Security decisions

- **Only a hash of each token is stored.** SHA-256, not scrypt — this is a
  256-bit random value with a one-hour life, so there is no dictionary to
  attack and a slow hash would only add a denial-of-service surface.
- **Tokens are `randomBytes(32)`** — never a uuid, never a user id.
- **Issuing retires every unused token** the user held. Three live keys to one
  account is two too many.
- **Consumption is an atomic conditional UPDATE**, so two requests racing the
  same link cannot both win.
- **The password is validated BEFORE the token is consumed**, so a user who
  mistypes is not left holding a spent link and locked out.
- **`/forgot-password` answers identically** for real and unknown addresses,
  and **never returns the link** — it is unauthenticated, so returning it would
  let anyone reset any account by asking. A disabled account is treated exactly
  like a missing one.
- **An invited account gets an unusable placeholder hash** (random, hashed,
  discarded) — not an empty string or a known default, either of which would be
  a real credential.
- **Every reset revokes every session**, admin-initiated or self-service.

### 5. Frontend changes

- **`/admin/*` — the admin portal**: its own rail (Overview · Products ·
  Photography · Users · Sessions), gold spine, footer with "Back to showroom"
  and the signed-in identity. The existing product and photography screens are
  **reused as-is**, not rebuilt.
- **Overview** — every figure read from the server or derived from the
  catalogue. A missing figure renders as an em dash, never as `0`, because a
  zero would be read as a fact.
- **Users** — table, search, four filters, invitation drawer, detail drawer
  with edit/reset/revoke/disable/enable/delete, typed confirmations, and the
  last-admin guard mirrored in the UI.
- **Sessions** — every live device across all accounts, with revoke.
- **`/account`** — available to BOTH roles: profile, change password, own
  devices, "sign out other devices", sign out.
- **`/reset` and `/setup`** — one component, rendered **outside the showroom
  shell** because someone on a token link has no session and no place to return
  to. Validates the token before showing a form, so nobody types into a dead
  link.
- **Sign-in modal** — kept its visual identity; gained *Forgot password?*,
  show/hide, a recovery pane, the deliberately vague confirmation, and
  *"Need an account? Contact your administrator."*
- The showroom rail now has **one** admin door instead of three.

### 6. Two bugs found by testing

**Invitation links pointed at the wrong server.** They were built from
`PUBLIC_URL`, which is correct for QR codes (`/s/:id` really is a backend
route) but wrong for `/#/setup` and `/#/reset`, which are FRONTEND routes. In
development that sent every recipient to a 404 on port 4000 — a link that looks
issued, arrives correctly and cannot possibly work. Added `APP_URL`, defaulting
to `PUBLIC_URL` in production (same origin) and to port 5173 in development.

**Two tests were vacuous and were rewritten.** One filtered with an `async`
predicate — always truthy, so it would have passed had revoke done nothing. The
other compared two forgot-password responses without ever proving a token was
issued for the real account.

### 7. Verified

96 backend tests (25 new), both typechecks clean, frontend builds.

Live at 1180×820: overview with real figures · users table, no horizontal
overflow · drawer exposing no secret · reset flow producing an honest
"no email provider configured" message · reset page validating the token,
strength meter gating submission, mismatch blocking.

Full invitation round trip: invite → 201 → cannot sign in → setup → sign in →
name corrected → **owner refused the admin API (403)** → link replay rejected.

Regression: catalogue, health, share page and PDF all still anonymous; studio
still 401 for guests; guest showroom untouched.

### 8. Remaining limitations

1. **No email provider.** `console` driver returns the link to the admin and
   reports `delivered: false` rather than claiming a send. A real driver is one
   file plus `MAIL_DRIVER`.
2. **Catalogue admin beyond products** (collections, catalogues, videos,
   panels, rooms) is still API-only — unchanged by this task.
3. **Session rows carry no IP or user agent** beyond the device label the
   client sends; the schema stores no more than that.
4. **The showroom rail is still visible beside the admin rail.** Harmless and
   useful for jumping to a module, but it is two navigations on one screen.

---

## 23. Documents, remaining assets, and public sign-up (21 Aug 2026)

### The gap the owner found

*"Where is the field to add the PDF (panels) and videos to iShelf, and the
panoramic image?"* — a fair question, because the answer was **nowhere**:

| Asset | Backend upload | Attach | UI (before) |
|---|---|---|---|
| Panoramas · masks · panel photos | ✅ | ✅ | ❌ endpoints with no screen |
| **Catalogue PDFs** | ❌ | ❌ | ❌ **neither existed** |
| **Videos** | ❌ | ❌ | ❌ **neither existed** |

`catalogues.file_key` and `videos.file_key` had been in the schema all along
with nothing able to set them.

### Backend

**New** `src/assets/documents.ts` — separate from `images.ts` because nothing
sharp does applies: no derivatives, no resizing, no orientation. Files are
identified by **magic bytes** (`%PDF-`, ISO-BMFF `ftyp` at offset 4, EBML) and
never by filename or Content-Type, both of which the uploader controls.

**New endpoints** — `POST /api/assets/doc/:kind` (500MB limit, vs 60MB for
images), `PUT /api/assets/attach/catalogues/:id/file`,
`PUT /api/assets/attach/videos/:id/file`, `GET /api/assets/targets`.

**Two serving bugs fixed, both of which would have made uploads invisible:**

- `/api/catalogues/:id/file` **always generated** a brochure and never looked at
  `fileKey`. An uploaded PDF would be stored, recorded, attached — and never
  once served. A real brochure now wins; if its bytes are missing it falls
  through to the generated one rather than 404ing in front of a client.
- `/api/videos/:id/file` read `assets/videos/<fileKey>` from disk. An uploaded
  key is `video/2026-08/<hex>`, which resolves to a path that cannot exist, so
  every upload would have read as "asset pending" forever. Uploaded keys are
  now served through the storage adapter; seeded files keep the range-request
  path they need.

`ApiCatalogue` gained `fileKey`, which it had never carried.

### Frontend

`AssetTargets` — four tabs (Brochures · Videos · Panels · Rooms), each carrying
a count of what is still missing. **Masks nest under their room**, because a
mask is not "a mask", it is "the mask for THIS floor in THIS room" — detached
from that context there is no way to tell which is which.

### Public sign-up — a reversed decision, recorded

The earlier spec said **no public signup** (§4, §12). The owner asked for one,
was shown the trade-off (anyone reaching the app gets an account and sees the
full catalogue), and confirmed. Built as asked.

**Three things are enforced regardless, because they are not preferences:**

1. **The role is FORCED to `owner`.** The request body is never consulted.
   Verified: a signup sending `role: 'admin'` comes back `owner` and is refused
   403 by the admin API.
2. **Rate limited** to 5 accounts per hour per IP.
3. **Password strength** enforced by the same check every other path uses.

One deliberate asymmetry with `/login`: signup DOES report a duplicate email —
it has to, or the person cannot tell a typo from an existing account. That
reveals which addresses have accounts, which is a cost of open registration and
part of what was chosen.

The sign-in modal's *"Contact your administrator"* is replaced with
*"New here? Sign up"*.

### Verified live

Brochure: fake PDF rejected by content (400, readable message) · real PDF
uploaded → attached → **served back byte-identical** (216,376 bytes) with an
immutable cache header · detach restores the generated brochure.

Video: PDF-as-video rejected · MP4 uploaded → attached → **plays back from
storage** with the right content type.

Targets: 7 brochures, 4 videos, 26 panels, 5 rooms, 14 masks. No horizontal
overflow at 1180×820.

### State

**107 tests** (11 new), both typechecks clean, build clean, **267 buttons
scanned — no new dead controls**.

### Known wrinkle

Detaching a video stores `''` because `videos.file_key` is NOT NULL, so a
seeded placeholder name like `terra.mp4` is lost on detach. Harmless in
production (a detached video correctly shows "asset pending"), but it means a
seeded demo row cannot be restored by detaching alone.

---

## 24. DEFECT 9 — Present Mode was a trap (21 Aug 2026, owner-reported)

### What happened

The owner clicked a button in the bottom-left of the admin screen and the app
"became borderless" with no way back. Two faults compounded.

**Fault 1 — the exit was invisible.** `.present-exit` was a 44px circle at
`rgba(243,240,234,.18)` with **no icon, no label and no text**. A barely-visible
translucent blob in a corner. It was on screen; it was not recognisable as a way
out. *(I first reported it as absent from Home — that was wrong. Home renders
one at `Home.tsx:66`. It was unrecognisable, not missing.)*

**Fault 2 — the showroom rail sat inside the admin portal**, which I had noted
as "harmless" in §22. It was not. Its foot group put a **PRESENT MODE button in
the bottom-left corner** — exactly where someone in the admin area reaches for
"back". One tap stripped every control on the screen.

Together: a control nobody meant to press, doing something drastic, with an
escape nobody could see. The only real recovery was reloading the page.

### Fixed

**New `PresentExit`, mounted at SHELL level** — not inside `ModuleHeader`, which
Home does not render. Present Mode is app-level state, so its exit belongs at
app level. Three ways out, because this is the one control that must never be
missed:

1. A labelled pill — icon plus the words **"Exit present mode"**, top right.
2. **Escape.**
3. A 132×96px invisible corner target behind the pill, because a tap slightly
   wide of a small control is the commonest way a touch gesture fails.

It fades in after 600ms so it does not catch the eye at the moment the room
turns to look at the cast screen.

**The showroom rail no longer renders under `/admin/*`.** The portal has its own
navigation and its own way back; a second rail was redundant and was the direct
cause of this defect. Verified: **zero** Present Mode buttons anywhere in admin.

**A second way back from admin** — a sticky "‹ Showroom" button at the top of
the content, where the eye lands first. The footer button alone was missable,
which is what prompted the owner's question. Sticky so it survives scrolling a
long user list.

The old `.present-exit` markup and CSS are deleted.

### Verified

Entering Present Mode from Home via the rail: rail disappears, the labelled pill
appears at 185×40, 18px from the top and right. **All three exits return to
normal** — Escape, the pill, and the corner target. Admin shows the top
"Showroom" button, the footer "BACK TO SHOWROOM", and no Present Mode control.

268 buttons scanned, no new dead controls · 107 tests · both typechecks · build.

### Lesson worth keeping

An affordance that exists in the DOM is not an affordance the user can find.
This one passed every automated check — the button was there, it had an
`aria-label`, it had a handler, and the dead-control scan was happy. What it did
not have was any way for a human to recognise it.

---

## 25. Header duplication + a test-store leak (21 Aug 2026, owner-reported)

### DEFECT 10 — three back buttons and a Present control inside admin

Products and Photography are reused by the portal, and they arrived carrying the
full showroom `ModuleHeader`: a second **Home** button stacked under the
portal's **Showroom** button, plus Favourites, Share and **Present**.

**This is a correction to §24.** I reported "zero Present Mode buttons anywhere
in admin" — that check ran on `/admin` only, which does not use `ModuleHeader`.
Products and Photography each still had one. The claim was true of the page I
measured and false of the area I described.

**Fixed:** `ModuleHeader` detects `/admin` and renders the title alone. The
portal supplies the navigation, so nothing else belongs there. Verified across
**all five** admin routes this time: every one shows exactly two ways back
(`Showroom`, `BACK TO SHOWROOM`) and **zero** Present or Favourites controls.

### DEFECT 11 — the test suite wrote into the development asset store

`DATABASE_URL` was isolated for tests; `ASSETS_DIR` was not. So every run that
uploaded a PDF or a video wrote **real files into `backend/assets/uploads`** —
the development store — and left them there. The rows vanished with `test.db`;
the bytes did not.

Found by answering the owner's question about where uploads land: the directory
held five orphaned PDFs and five orphaned videos that nothing referenced and
nothing would ever clean up.

**Fixed:** `ASSETS_DIR` now points at `.data/test-assets`, cleared before and
after every run. Orphans deleted. Verified: 107 tests ran and the development
store contains nothing but the PDF cache.

### Where uploads actually go

```
backend/assets/uploads/<kind>/<YYYY-MM>/<16-hex>/…
```

| Kind | Path | Files written |
|---|---|---|
| Product photo | `product/2026-08/<hex>/` | `full.webp` · `card.webp` · `thumb.webp` |
| Texture | `texture/2026-08/<hex>/` | `full.webp` · `card.webp` |
| Panorama | `pano/2026-08/<hex>/` | `full.webp` (4096px) · `preview.webp` |
| Surface mask | `mask/2026-08/<hex>/` | `mask.png` — lossless, unresized |
| Panel photo | `panel/2026-08/<hex>/` | `full.webp` · `card.webp` |
| **Brochure** | `catalogue/2026-08/<hex>/` | `file.pdf` — stored whole |
| **Video** | `video/2026-08/<hex>/` | `file.mp4` / `file.webm` — stored whole |

The `<hex>` is 8 random bytes, never derived from the uploaded filename — a key
built from attacker-supplied text is a path-traversal question waiting to be
asked. The original name is kept in the `assets` table as metadata only.

`assets/uploads/pdf/` is unrelated: it is the generated-PDF cache, keyed by
catalogue fingerprint.

**This is the local driver.** `STORAGE_DRIVER=local` today; the same keys become
object keys unchanged when the R2 driver lands, which is the point of the
adapter.

### State

268 buttons scanned, no new dead controls · 107 tests · both typechecks · build.

---

## 26. Catalogue authoring in the admin portal (21 Aug 2026)

Owner's goal: *"full customization throughout iPanel, iCollection and other
menus."* Until now the portal could edit **products only** — collections,
brochures and videos were reachable by API alone, so extending the catalogue
needed someone comfortable with curl.

### New sections

`Admin → Catalogue` now reads **Products · Collections · Brochures · Videos ·
Photography**. One component (`AdminCatalogue`) serves the three new ones,
because the shape is identical — list, drawer, product assignment, and for
brochures and videos a file. Three near-identical screens would have drifted
apart within a month.

| Section | Create | Edit | Delete | File | Products |
|---|---|---|---|---|---|
| Collections | ✅ | name · story · sizes | ✅ | — | (implicit) |
| Brochures | ✅ | title · kind · collection | ✅ | **PDF** | ✅ picker |
| Videos | ✅ | title · duration · collection | ✅ | **MP4/WebM** | ✅ picker |

**`ProductPicker`** — shared, search-first. The catalogue runs to hundreds of
tiles, so scrolling a wall of near-identical cards is hunting, not selecting.
Chosen items pin to the top as removable chips: a count alone does not tell an
admin *which* twelve they have picked.

**The file comes after creation, not with it.** A new brochure has no id to
attach an upload to until it exists, and folding the two into one step would
mean a failed upload discarding the whole form. The drawer says so plainly
while creating.

### Backend

`videoSchema.fileKey` was **required** on create, which forced an admin to
invent a filename before they had anything to name. Now optional — an entry can
exist with no footage, which the player already handles as "asset pending".

### DEFECT 12 — deleting an asset leaked its file (severity: medium)

`deleteAsset` removed only image derivatives: `full.webp`, `card.webp`,
`thumb.webp`, `preview.webp`, `mask.png`. A brochure's `file.pdf` and a video's
`file.mp4` were **never deleted**. The row vanished, the bytes stayed on disk
permanently — invisible, because nothing referenced them and nothing listed
them. Found by checking the store after a clean-up that reported success.

### DEFECT 13 — an in-use asset could be deleted (severity: medium)

The same function checked products, rooms, surfaces and panels for references —
but **not catalogues or videos**. An asset a LIVE brochure was serving could be
deleted out from under it; the catalogue then silently fell back to the
generated PDF and the video to "asset pending". A degradation nobody asked for
and nothing reported. Both now counted; the endpoint returns 409.

### Verified end to end

Create collection → create brochure with 3 products → upload PDF → create video
**with no file** → upload MP4. All three appear in the showroom immediately:
iShelf went 7 → 8 catalogues and 4 → 5 videos, the brochure served its uploaded
PDF, the video played, and **the iShelf category rail gained "Probe Collection"
by itself**. Deleted cleanly afterwards; counts back to 6/7/4/111.

### State

**109 tests** (2 new) · 281 buttons scanned, no new dead controls · both
typechecks · build · development asset store clean after a full suite run.

### Still API-only

Panels and rooms have `PATCH` but no create or delete, so they can be edited by
API but not authored. Their photography is uploadable through
Assets → Everything else.

---

## 27. Cloudflare R2 storage driver (21 Aug 2026)

Owner's decision: move all media off local disk onto cheap cloud storage.
Credentials to follow, so the driver is built and tested without them.

### Why R2 rather than S3

**Egress is the only cost here that grows with success.** Every client who scans
a QR code downloads a PDF; every video played is pure egress. On S3 at ~$0.09/GB
a busy showroom becomes an expensive one. R2 charges **nothing** for egress and
$0.015/GB/month to store.

The second reason matters as much: on the local driver every uploaded file lives
on ONE machine, so a dead box takes the photography with it.

### What was built

`src/storage/r2.ts` — the `StorageAdapter` implemented against R2 through
`@aws-sdk/client-s3` + `@aws-sdk/lib-storage`. The SDK rather than hand-rolled
SigV4: signing is exactly the kind of thing that works in testing and fails on
an edge case in production, and it brings retries, multipart and checksums with it.

The interface gained four things R2 needs and disk does not:

| Addition | Why |
|---|---|
| `PutOptions.cacheControl` | A CDN replays the headers an object CARRIES. Caching has to be decided at write time — by the time a request arrives the API is not in the path. |
| `putStream` / `getStream` | So a 300MB video is never held whole in memory. |
| `deleteMany` | Eight variants = eight round trips to a bucket, or one batched call. |
| `healthCheck` | Report a broken bucket at boot, not on the first upload. |

### Tuning decisions, and the reason for each

- **Multipart above 8MB**, 8MB parts, 4 in flight. Below the threshold a single
  PUT is one round trip and finishes sooner. Above it, a 500MB single request
  must succeed *entirely* or repeat *entirely* — and showroom Wi-Fi will drop
  it. As parts, only the failed part repeats. Peak memory stays ~32MB/upload.
- **`leavePartsOnError: false`.** An abandoned multipart upload keeps billing
  for stored parts until something cleans it up.
- **4 retry attempts, 10-minute request timeout.** A large video on a slow
  connection is not an 8-second call.
- **`region: 'auto'`.** R2 has no regions; anything else is accepted and then
  fails signature verification in a way that reads like bad credentials.
- **No ACL is ever sent.** R2 rejects requests carrying one; public access is a
  bucket setting, not an upload parameter.
- **Cache-Control stored on every object** — one immutable year, safe because
  keys contain random bytes, so a changed file is always a new key.
- **Metadata stripped to ASCII.** `Salina Blanco – 600×600.jpg` in an S3
  metadata header fails the whole upload rather than losing its accents.
- **404 recognised under every name** it arrives as (`NotFound`, `NoSuchKey`,
  status 404), or "this file is not here" becomes a 500.

### The change that matters most at serve time

`/api/videos/:id/file` and `/api/catalogues/:id/file` now **redirect to the CDN**
when `R2_PUBLIC_URL` is set. That is where R2's free egress is actually
collected — and it hands video its range requests and seeking for free.

Without a CDN origin the video route now **streams** instead of buffering.
`storage.get()` pulled an entire film into memory for every concurrent viewer,
which is how one showroom video becomes an out-of-memory crash.

### Configuration

Four variables, all documented in `.env.example` with where each comes from in
the Cloudflare dashboard. Missing ones are reported **all at once, by name** —
discovering them one per restart is a miserable way to deploy:

```
STORAGE_DRIVER=r2 but 2 setting(s) are missing: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
```

`verifyStorage()` runs at boot and prints `storage : r2 (public CDN)` when
healthy. A failure is **loud but not fatal** — the showroom serves its
catalogue, PDFs and share pages perfectly well while uploads are broken, and
taking the app down over a storage misconfiguration turns a degraded feature
into an outage.

### Tested without a bucket

26 tests intercept the S3 client and assert on the COMMANDS the driver builds —
right operation, right key, right content type, right cache header, multipart
above the threshold and not below. That is where the mistakes live: a driver
that signs correctly but stores a video as `application/octet-stream` is broken
in a way only a real download reveals.

Also asserted: the two drivers are **interchangeable** — same round trip, same
null-for-missing, same `deleteMany`. A behavioural difference between them is a
bug that would only appear after deployment.

### State

**135 tests** (26 new) · backend typechecks · local driver unchanged and still
the default · dev asset store clean.

### What you supply

`R2_ACCOUNT_ID` · `R2_ACCESS_KEY_ID` · `R2_SECRET_ACCESS_KEY` · `R2_BUCKET`,
plus `R2_PUBLIC_URL` (strongly recommended — without it the API proxies every
byte instead of letting the CDN do it). Token permission: **Object Read &
Write**, scoped to the one bucket.

---

## 28. R2 live (21 Aug 2026)

Credentials supplied; `backend/.env` written and gitignored. Boot now reports
`storage : r2 (public CDN)`.

### DEFECT 14 — nothing loaded `.env` (severity: high)

`.env.example` had been saying *"copy this to `.env`"* since the beginning and
**no code ever read the file.** No dotenv dependency, no `--env-file` flag. The
R2 credentials would have been set, the server restarted, and the app would
have stayed silently on local disk with nothing to explain why.

Fixed with `process.loadEnvFile()` — built into Node 20.6+, so no dependency.
A real environment variable **wins over the file**: a value exported by a shell,
a container or the test runner is deliberate and specific; `.env` is a
convenience for one machine.

### DEFECT 15 — tests would have written to the production bucket (severity: high)

`vitest.config.ts` pinned `DATABASE_URL` and `ASSETS_DIR` but **not**
`STORAGE_DRIVER`. The moment `.env` carried `STORAGE_DRIVER=r2`, every test run
would have uploaded its fixtures into the live bucket — where nothing cleans
them up, and where a cleanup step going wrong could delete real assets.

Caught before running the suite with credentials present. `STORAGE_DRIVER` is
now pinned to `local` in both the config and globalSetup. **Tests touch disk,
never a bucket.**

### Verified against the live bucket

Real round trip for every media type Tile Theory stores:

| Asset | Stored | Public fetch |
|---|---|---|
| Product photo → `full` / `card` / `thumb` | 4634 / 802 / 160 bytes, `image/webp` | 200, immutable |
| Panorama → `full` + `preview` | 14,980 bytes, `image/webp` | 200, immutable |
| **Mask** | 2334 bytes, **`image/png`** — lossless, not converted | 200, immutable |
| Brochure | 50,009 bytes, `application/pdf` | 200, immutable |
| **Video, 12MB → multipart** | 12,582,924 bytes, `video/mp4` | 200, immutable |

Every object came back with the right content type and
`cache-control: public, max-age=31536000, immutable`.

Then through the **running app's own HTTP routes**:

| Route | Result |
|---|---|
| `POST /api/assets/product` | 201 |
| `GET /assets/:key/card` | **302 → pub-4d36…r2.dev** |
| `GET /api/catalogues/:id/file` | **302 → CDN** |
| `GET /api/videos/:id/file` | **302 → CDN** |

The redirects are the point: the CDN serves the bytes, video gets range
requests and seeking for free, and egress costs nothing.

### Cleaned up

Bucket listed and emptied — **0 objects**. Local store clean. 135 tests, both
typechecks, build.

### ⚠ ROTATE THESE CREDENTIALS

The access key and secret were pasted into a chat window, so they exist in that
transcript. Before this goes anywhere real: Cloudflare → R2 → Manage R2 API
Tokens → revoke that token, create a new one, update `backend/.env`. Nothing
else changes.

### Observed upload speed

12MB took **33 seconds** — roughly 0.36 MB/s, which is this connection's upload
bandwidth rather than anything in the code. Worth knowing: at that rate a 500MB
film is about 23 minutes. The 500MB ceiling is supported but slow from here;
compress showroom video before uploading, or upload from a faster connection.

---

## 29. DEFECT 16 — catalogue refreshes never reached the screen (21 Aug 2026)

Found while proving R2 end to end: an uploaded photo was stored, attached and
returned correctly by the API, and iPanel still drew the procedural tile.

**The API was right the whole way.** `/api/catalogue` returned the `imageKey`,
the merge in `refreshCatalogue()` adopted it, and `data.products` held it.

The break was in the screen:

```js
const results = useMemo(() => repository.filter(filters, query), [filters, query, sort])
```

`useMemo` is **invisible to a module-level data swap**. When the background
refresh replaced the catalogue, App re-rendered — but the memo saw identical
deps and returned the list it had built from the boot-time snapshot. Same bug
in `Moodboard.tsx`, memoised on `[savedBoards]` alone.

**This is not an R2 bug and predates it.** Its real cost is much wider than
photography: **any** admin edit — a renamed product, a new tile, a corrected
finish — never appeared in iPanel until the owner happened to change a filter.
The background refresh has been silently doing nothing for the main product
wall since it was written.

**Fixed** with `getCatalogueVersion()` — an integer bumped on every successful
refresh, included in both dependency arrays. The memo now sees the one thing it
was blind to.

### Verified

Uploaded a 400×400 JPEG through the app: stored as three WebP derivatives,
`/assets/…/card` **302s to R2**, and iPanel renders `<img>` at `400x400` while
the other 110 tiles stay procedural. Visibly different on screen.

### Left in the bucket deliberately

Five objects, 228.3 KB, so the owner can see them in the Cloudflare dashboard:

```
catalogue/2026-08/58fabe26a1584631/file.pdf     29.3 KB
product/2026-08/f7ca26ed2e47d294/card.webp       1.4 KB
product/2026-08/f7ca26ed2e47d294/full.webp       1.6 KB
product/2026-08/f7ca26ed2e47d294/thumb.webp      0.6 KB
video/2026-08/83fcb8022b78af9e/file.mp4        195.3 KB
```

Removable from Admin → Photography (Remove on the tile) and
Admin → Brochures / Videos, or straight from the Cloudflare dashboard.

135 tests · both typechecks · build.

---

## 30. DECISION — every account is an administrator (21 Aug 2026)

Owner's request: *"add the admin page to all the users who have logged in."*

### The trade-off, put to them and confirmed

Public signup is open, so "every signed-in user is an admin" means **anyone who
can reach this app can create an account and then delete products, brochures,
videos and other accounts.** Four options were offered — promote just their own
account, open admin to everyone, admins-on-signup only, or close signup and
promote. They chose **open admin to everyone**, knowing the consequence.

This reverses §3 of their own earlier spec (OWNER vs ADMIN, *"the Admin Portal
must only be available to an authenticated admin"*). Recorded so the next
person reads it as a decision rather than a mistake.

### How it was done

The role is genuinely set to `admin` rather than the guard being bypassed. That
matters: `requireAdmin`, the frontend role checks and the last-admin protection
all keep working unchanged, so demoting someone from Admin → Users still
removes their access. Bypassing the guard would have made the whole permission
system dead code that looked alive.

- `SIGNUP_GRANTS_ADMIN` (config, default **true**) decides the role at signup.
- Existing `owner` accounts promoted to `admin`.
- **The role is still never read from the request body.** That invariant is
  independent of the policy: a client-supplied role on a public endpoint would
  be a hole whichever way the flag is set.

### Made impossible to miss

Every boot prints:

```
  OPEN ADMIN: anyone who signs up becomes an ADMINISTRATOR.
  They can delete products, brochures, videos and accounts.
  Set SIGNUP_GRANTS_ADMIN=false to make new accounts owners instead.
```

Also documented in `.env.example`. Reversing is one variable — existing admins
keep their rights, new accounts become owners again.

### A test rewritten rather than deleted

`'ALWAYS creates an owner'` asserted the old POLICY. It now asserts the
INVARIANT that survives the change: whatever role the caller asks for, the
server decides. Both a request carrying `role: 'admin'` and a silent one get
the configured value.

### Verified

New signup → `role: admin` (201), and that account reaches `/api/auth/users`,
`/api/admin/stats` and `/api/assets/targets` — all 200. All existing accounts
now admin. The account sheet shows **Administrator** and an **Admin portal**
link. 135 tests, backend typechecks.

### Standing risk

While `SIGNUP_GRANTS_ADMIN=true` and signup is public, the catalogue has no
protection against a stranger who finds the URL. Before this is reachable from
the internet, either set the flag false or close public signup.

---

## 31. Admin portal reorganised by destination (21 Aug 2026)

Owner: *"add the indicators like where to upload photos to the iShelf… now it is
more random or unorganised, make it organized."*

### What was wrong

The sidebar was a flat list of **data types** — Products, Collections,
Brochures, Videos, Photography. That says what a thing IS and nothing about
where it ENDS UP. Someone uploading a brochure had no way to know it appears in
iShelf.

Worse, panoramas, masks and panel photographs had no home of their own. They
lived in a tab literally called **"Everything else"** inside Photography — the
random, unorganised part the owner was pointing at.

### Grouped by what it feeds

```
CATALOGUE   Products        → iPanel
            Collections     → iCollection
            Photography     → Everywhere

LIBRARY     Brochures       → iShelf
            Videos          → iShelf

SHOWROOM    Rooms           → iMockup
            Display panels  → iMerchandise

ACCOUNTS    Users
            Sessions
```

Every nav item now carries the module it lands in, as a second line.

### Every screen states its destination

A `ModuleTag` under each title: an arrow, *"Appears in **iShelf**"* as a **link
that opens the module**, and one line on what the owner does with it there.
Seeing the change where a client will is one tap from the screen that made it.

| Screen | Tag |
|---|---|
| Products | iPanel, and every other module |
| Collections | iCollection |
| Photography | iPanel, iMockup and Deco Cover |
| Brochures | iShelf |
| Videos | iShelf |
| Rooms | iMockup |
| Display panels | iMerchandise |

### "Everything else" is gone

Split into two real screens:

- **Rooms** (`AdminRooms`) — panorama per room with its masks nested beneath,
  plus a `Panoramas 0/5 · Masks 0/14` tally. Nested because a mask is never "a
  mask": it is the mask for THIS floor in THIS room.
- **Display panels** (`AdminPanels`) — one photograph each, with search.

The shared upload row was extracted to `AssetRow` so the two screens cannot
drift apart. `AssetTargets.tsx/.css` deleted.

**Photography** now holds only what its name says: product photos and textures.

### DEFECT 17 — the longer nav painted over the way out

Four groups made the nav 645px tall inside a 534px rail, and `overflow: visible`
rendered **Users and Sessions straight through "Back to showroom"** and the
signed-in identity. Two controls in the same pixels, one of them the exit.

Introduced by this change and caught by measuring rather than looking — the
screenshot alone read as merely cramped.

Fixed: the nav scrolls, the footer is pinned. Verified the containers no longer
overlap (`navBottom 581 < footTop 603`) and that Sessions scrolls into view
inside the nav rather than painting over anything.

**A note on the measurement:** my first check reported `overlap: true` even
after the fix. That was the test being wrong, not the code — with a scroll
container, an off-screen item still reports a rect beyond its parent but is
clipped, not painted. The meaningful comparison is container-to-container.

### State

135 tests · 281 buttons scanned, no new dead controls · both typechecks · build.

---

## 32. DEFECT 18 — uploaded panoramas never reached iMockup (21 Aug 2026, owner-reported)

The owner uploaded a panorama, the admin screen showed **SUPPLIED** with a
thumbnail and `Panoramas 1/5`, and iMockup went on drawing its generated room.

### Broken in three places at once

1. **`ApiRoom` had no `panoKey` field**, and surfaces had no `maskKey`. The
   upload set the database column and the catalogue payload never mentioned it
   — the same shape of gap as `ApiCatalogue.fileKey` in §23.
2. **The frontend `Room`/`RoomSurface` types** had neither field, so nothing
   downstream could have used them anyway.
3. **`RoomPanorama` had no concept of a real photograph.** Its own header
   comment promised the seam — *"when a room gains a real photo, this renderer
   swaps its backdrop and nothing else changes"* — and the swap was never built.

**This one is mine.** I built the Rooms upload screen in §31 and verified the
upload, the attach and the coverage tally without once checking what iMockup
did with the result. The same mistake as `TileImage` in §20: wiring the input
and never following it to the output.

### Fixed

`panoKey` and `maskKey` now travel with the catalogue, in both the full payload
and the single-room read, and both frontend types carry them.

**`PhotoRoom`** renders a room that is a real photograph: the panorama as the
scene, and a material painted through that surface's **mask** — an SVG `<mask>`
built from the black-and-white PNG, so the tile pattern lands only on the pixels
that surface owns.

It **replaces** the generated room rather than layering over it. Flat SVG walls
on top of a real room is not a mockup, it is a mess.

A dressed surface with no mask is **skipped, never approximated**. Guessing
where a floor is in someone else's photograph puts a tile through a sofa.

### And the app now says so

With a real photograph and no mask, choosing a material would change nothing on
screen. iMockup now states it on the surface panel:

> **This surface has no mask yet.** Garden Living Room is a real photograph, so
> a material can only be applied where a mask says this floor is.
> Add one in Admin → Rooms.

The alternative is an owner tapping a tile in front of a client and watching
nothing happen.

### Verified

`/api/catalogue` now returns `panoKey: "pano/2026-08/b60a067214f5acbb"` for
Garden Living Room. iMockup renders **2 panorama images** (the pair that makes
the 360° wrap seamless), the generated scene is gone
(`hasProceduralScene: false`), and the room thumbnail in the rail shows the
photograph. Screenshot confirms a real living room in place of the drawn one.

135 tests · both typechecks · build.

### Still needed for a working mockup

**Masks.** The panorama displays, but until each surface has one, materials
cannot be applied to this room — which is now stated on the screen rather than
left to be discovered.

---

## §33 — The 360° viewer, and why the room went black

**What changed.** iMockup no longer pans a flat photograph sideways. When a room
has a `panoKey` it now mounts `PanoSphere`, which maps the equirectangular image
onto the inside of a three.js sphere with a perspective camera at the centre —
the same projection Street View uses. Drag turns the head, pinch/wheel changes
field of view (32°–100°), pitch stops just short of vertical. The camera never
leaves the origin: a client looks around from where they stand, they do not walk.

Materials are applied **in the fragment shader**, through each surface's mask,
multiplied by the luminance of the photograph underneath. A tile pasted at flat
brightness reads as a sticker; taking the room's own shadow and window light with
it is the difference between a mockup a client believes and one they do not. The
tile keeps 45% of its own colour so a dark corner cannot crush it to black.

three.js is loaded with `lazy()`/`Suspense`, so it code-splits into its own
chunk (~130K gzipped) and the main bundle is unchanged for every screen that
never opens a real room.

**DEFECT 19 — a photographed room rendered black (user-reported symptom).**
WebGL may only sample a cross-origin image if the server sent
`Access-Control-Allow-Origin`. The R2 public bucket sends none, so the texture
load failed outright — and three reports that as an ordinary load failure, which
in iMockup is a *black room* with the real cause visible only in the console. A
plain `<img>` has no such rule, which is exactly why product photography had
worked all along and only this one viewer broke.

Two fixes, and both belong:

1. **`?proxy=1` on the asset route** (`backend/src/routes/assets.ts`). Skips the
   CDN redirect, streams the bytes from our own origin with `ACAO: *`.
   `PanoSphere` tries the CDN first and falls back to this on error, so the app
   works with a bucket that has no CORS policy — and with a *private* bucket at
   all. Verified: 302 → r2.dev without the header; `?proxy=1` → 200, 508,720
   bytes, `image/webp`, immutable cache, `ACAO: *`.
2. **A CORS policy on the bucket** — `backend/r2-cors.json`, pasted into
   Cloudflare → R2 → hybrid-assets → Settings → CORS Policy. This is the one
   that should be in force in production: it keeps R2 egress free and takes this
   process out of the byte path entirely. The fallback then stops firing on its
   own; no code changes when it lands.

**Still open.** Every texture load currently costs one failed round-trip and a
console error until that policy is set. `AllowedOrigins` must list the real
production origin — a bucket policy naming only `localhost` fails in the field.

**What the photograph has to be.** Documented where it is needed rather than
here: the Rooms admin screen carries the shooting brief next to the upload
button (`ascr__brief`). Equirectangular 2:1, ≥4096×2048, full 360°×180° sphere,
tripod level at eye height, nothing moving between frames — plus one lossless
PNG mask per surface at matching dimensions, white where that surface is. A
panorama with no mask can be *shown* but cannot take a material.

**Shape is now enforced, not just documented** (`backend/src/assets/images.ts`).
A panorama must be within 2% of 2:1 and at least 4096 across; a mask must be
within 2% of 2:1. This is the one upload error that used to pass silently — a
16:9 photograph stored, attached and rendered perfectly happily, wrapped round
the client's head. The 2% tolerance passes a real stitcher's odd-pixel rounding
(4097×2048) and still catches 16:9 at 1.78. Proved by `backend/tests/images.test.ts`
(7 tests): the accept cases would fail if the rule were too strict, the reject
cases would fail if it were absent.

---

## §34 — Email: Resend, wired and sending

**The decision.** Firebase was asked for first. It was declined for a factual
reason, not a preference: Firebase has no general transactional-email API. It
offers Firebase Auth (which sends its own mails, but only for accounts Firebase
owns — and its ID tokens are JWTs, contradicting this project's explicit
no-JWT/no-second-user-table rule), the Trigger Email extension (a Firestore
queue that still needs SMTP credentials of your own, plus the Blaze plan), and
Cloud Messaging (push, not email). Resend was chosen instead, with Tile Theory's own
scrypt/bearer-token auth left completely untouched.

**Shape.** `src/auth/mailer.ts` is now a factory and nothing else; the contract
and the drivers moved into `src/auth/email/`:

  · `contract.ts` — `Mailer`, `DeliveryResult`, `resetLink()`, `setupLink()`
  · `console.ts`  — logs the link, reports `delivered: false`
  · `resend.ts`   — one POST to `api.resend.com/emails` over plain fetch
  · `templates.ts` — the invitation and recovery messages

Splitting the contract out of the factory removed a genuine import cycle: a
driver needs the interface, the factory needs the drivers, and with both in one
file every new provider made module initialisation order load-bearing.

**No SDK, deliberately.** The entire API surface used is one authenticated POST.
A dependency to wrap that would be more code to audit than the code it replaces,
and it would put a supply-chain hop in front of the one request that carries
account-recovery links.

**The contract that matters is the failure path.** `delivered: true` means
Resend accepted the message and returned an id — it never means an inbox
received it, which no API can promise. On any failure — rejection, timeout,
unreachable host, or a 200 with no id — the driver returns `delivered: false`
*and the link*, so an administrator can relay it by hand exactly as the console
driver does. A provider outage degrades the flow; it does not break it. On
success the link comes back **null**: the token is in the recipient's inbox and
has no business travelling through an API response as well.

**Two stale UI claims fixed.** The admin screen said "No email provider is
configured" for *any* delivery failure — which becomes a lie the moment a
provider IS configured and merely refuses. The routes now return `driver`
alongside `delivered`, and the copy splits: no provider means relaying is simply
how this works, a configured provider that refused is a fault with a cause in
the log. Same fix in both places (invitation and admin-initiated reset).

**The boot banner reports mail**, like storage. `email : resend · from
onboarding@resend.dev`, or `email : NOT SENT — links are logged for an admin to
relay by hand`. An admin who clicks "invite" and hears nothing back had no way
to tell which half failed.

**Verified end to end**, not just unit-tested. A real invitation through
`POST /api/auth/users/invite` returned `{delivered: true, driver: "resend",
setupLink: null}` with a seven-day expiry, and the message was accepted with an
id. The test account was deleted afterwards. `tests/mail.test.ts` (10 tests)
stubs fetch and covers the rejection, timeout, unreachable and no-id paths, the
request shape, HTML escaping, and that the copy's stated expiry comes from
`LIFETIME_MS` rather than being typed twice.

**Still sandboxed.** Resend will only accept `onboarding@resend.dev` as sender
and only deliver to the address owning the Resend account until a domain is
verified. Every other recipient returns 403 — a sandbox, not a fault. To send to
real users: resend.com → Domains → add one, publish its DNS records, set
`MAIL_FROM` to an address on it.

---

## §35 — Rebuilt against the real reference app

Three references arrived: a functionality guide, a research breakdown, and —
the one that mattered — **a five-minute phone recording of the actual Varmora
Hybrid iPad app in use**. `REFERENCE.md` is the new evidence base, with every
claim tied to a timestamp.

**The recording corrects both documents.** They describe three or four modules;
the recording shows **at least eleven** on a horizontally scrolled row. The
breakdown states outright that "no feature named iMerchandise could be
verified" — it is on a plinth at 1:45. Where the documents and the video
disagree, REFERENCE.md records the video's answer and says so.

**What was actually learned.** It is a salesperson's tool used on a table beside
a customer — the recording shows the hand, the notebook and the calculator. Its
whole visual language is **showroom furniture**: modules on wooden plinths with
the name engraved, products on hanging boards, brochures on shelves, materials
on racks. Tile Theory's structure was already close; its presentation was generic
where theirs is furniture.

### Changed

**A module registry** (`frontend/src/data/modules.ts`). One declared list of
every studio. Home and the nav rail had each kept their own copy and had already
drifted — the rail said "DECO COVER" while Home said something else, both
visible on the same screen. Both now read the registry; only icons stayed in the
rail, because an icon is presentation and has no business in a data module.

**Home is the plinth row.** A horizontally scrolled rail of wooden blocks with
the module screen propped above each one and the name engraved into the wood —
cut in with a dark fill and a pale highlight beneath, so it reads as a groove
rather than printed text. The wordmark sits centred in the empty room above,
where the reference puts it. The first grain attempt drew regular high-contrast
stripes and read as corduroy; it is now two passes at very low opacity with
periods that never line up.

**CATALOGUE / SHOWROOM.** The reference's own top-bar toggle, mapped onto the
present mode this app already had rather than inventing a second concept.
Unfinished studios vanish entirely in SHOWROOM — a client never sees a part of
the app we have not finished, while the owner sees it every day until it is.

**Three studios declared but not built** — iMeta, Bathware, Faucet. They render
desaturated with a PENDING flag, and tapping one says what it is waiting for
instead of doing nothing. A control that looks live and isn't has produced a
user-reported defect every single time it has happened here (§DEFECT 5, 6, 9);
declaring the gap is the version of that mistake we can live with.

**iMockup's room bar is icon-led** (`components/RoomCategoryIcon.tsx`), matching
the reference's `All Category · TV Unit · Shopping · Restaurent · Bedroom …`
strip. Icons are matched on the lowercase category name, so a category added in
the admin portal picks up its pictogram with no code change, and anything
unrecognised falls back to a plain room outline rather than a hole.

### Still different from the reference

- **iPanel** shows a filtered grid; the reference hangs products on a rail as
  tall boards with visible bolts.
- **iShelf** lists brochures; the reference stands them on wooden shelves.
- **Decode Corner** is our Deco Cover renamed. Still missing its material
  library on shelves, its moodboard gallery of framed boards, and the QR code
  the reference composites **into the artwork** rather than into a share sheet.
- **iMockup** has 5 rooms against a count of `419` on screen in the reference.
  That gap is content, not code.
- **Bathware and Faucet** need a catalogue that is not tile. Nothing in Tile Theory
  today is anything but tile.

---

## §36 — Showroom furniture, module by module

Continuing the match to the recording. Each of these replaces a generic app
pattern with the physical object the reference borrows.

**iPanel — the board wall, and now the default view.** Products hang from a
rail as tall sample boards with the fixings showing, scrolled sideways
(REFERENCE.md §3). Each board carries one large uninterrupted face of the
material — which is what a customer is actually trying to judge — over a brass
plate with the name engraved into it. Grid and list survive as alternatives
behind the view toggle, which grew a third option rather than losing two.

`ViewToggle` gained a `board` flag rather than showing the option everywhere:
iCollection and iMerchandise would render one board per collection, which is
not what the wall is for.

**iShelf — the bookcase.** Brochures stand on wooden shelves and tip forward on
hover, the way you pull a book to look at it. The plinth in the reference reads
"iShelf — PDF & Video", so the shelf is the module's name, not our metaphor.

The plank is drawn on the CONTAINER as a repeating gradient at the row pitch,
not as a border on each cover. Per-cover borders break at every column gap and
read as separate blocks rather than one continuous plank — and this way the
number of covers per shelf is simply whatever fits.

*Bug caught in the build:* the first version anchored covers to the bottom of
the row while the gradient measured from the top, so every cover floated ten
pixels above its own shelf. Fixed by deriving both from one set of variables
(`--cover-h`, `--shelf-h`, `--label-h`) and pinning `background-origin` to the
content box, so the gradient and the grid rows share an origin.

**Decode Corner — renamed, and given its wall.** Was "Deco Cover"; the
reference's plinth reads "Decode Corner — Trade Non-Tile Moodboard". It is the
only module in Tile Theory with a surface behind it: a warm wooden wall, with
finished boards hanging in frames on wires, each over an engraved brass plaque.
A moodboard is a finished piece of work being shown to a client, and framing it
says so.

**The board plate.** A brass nameplate and QR at the foot of the moodboard
itself, not in a share sheet — the reference composites it into the artwork and
captions it "Tap link to Share", because the board is meant to be photographed
or handed over with the code already part of it.

The QR panel is a PROMPT, not a picture of a code. A decorative QR that scans to
nothing, held up in front of a client, is worse than no QR at all; tapping the
plate runs the real share flow and the server generates the real code.

**DEFECT 20 — Decode Corner collapsed in a narrow window.** Its three columns
assume an iPad in landscape. The fixed rail (200px) and side panel (290px)
between them left the middle column at **78px in a 672px window** — not a
layout, a crush. The side panel now drops below 1100px (everything in it is a
shortcut to somewhere reachable another way), the rail below 860px (the app rail
duplicates it), and the work itself has a floor of 260px.

### The engraving, stated once

Home plinths, iPanel board plates, Decode Corner plaques and the board plate all
cut their text into brass the same way: a dark fill with a pale highlight one
pixel BELOW. That reads as a groove catching light on its lower edge. Reverse
the shadow and the identical text pops outward as embossing instead.

---

## §37 — iPanel corrected, iCollection matched

**§36's iPanel board was wrong, and this replaces it.** The frame I worked from
(video 0:13) was motion-blurred, and I built what it looked like: a dark card
with one large tile face and a brass plate. A sharp frame at **0:21** shows
something quite different.

A real board is a **page of a printed sample book**:

  · a WHITE sheet, portrait, roughly 3:4
  · the brand wordmark centred at the very top, with a tagline under it
  · a room photograph spanning the width
  · a two-column grid of **colourway runs** — each a heading, a few courses of
    tile laid in RUNNING BOND, and its specification in small type
  · bolts at all four corners, into a rail above and a rail below

So a board is **not a product — it is a family**. That is the structural point,
not a styling one: it is why the reference can put a whole range on a wall and
let someone walk along it. `CatalogueBoard` now groups the filtered results by
collection and draws one sheet per family; `ProductBoard` is deleted.

Filters still decide what is on the wall, because the grouping is built from
`results` rather than the catalogue: narrowing to Green thins every board and
removes the families with no green in them entirely.

**The running bond is drawn, not faked.** Three staggered courses per run,
overflowing a clipped box so the first and last brick of an offset course are
cut — which is what happens at the ends of a real wall. A straight grid would
show the material but not the layout, and the layout is half of what is being
decided.

**DEFECT 21 — 540 bricks in the DOM, painting nothing.** `tileFaceUri()` returns
a `data:` URI built with `encodeURIComponent`, which does **not** escape
parentheses. Dropped into an unquoted CSS `url(...)`, the SVG's own `rgba(...)`
closed the url early and the whole declaration was discarded. Quoting it fixes
it — `encodeURIComponent` does escape `"`. Nothing looked wrong in the markup;
the elements were all there with the right classes.

**DEFECT 22 — the iPanel header overlapped itself.** The AI Search control ran
**53px underneath the action buttons** at a 672px window. The header's centre
column shrinks correctly; the search row inside it did not, because a flex item
defaults to `min-width: auto` and simply overflowed its own box. Fixed with
`min-width: 0`, plus dropping the button's label below 1080px — losing the word
costs a little discoverability, losing the taps costs more.

### iCollection — flat colour, no photographs (REFERENCE.md §4)

A sharp frame at 0:26 shows `COMBINA COLLECTION` in sage, `FORMA COLLECTION` in
amber, `MONOCHROMA COLLECTION` in coral: **plain colour tiles, name centred in
caps**, no imagery at all.

That is an argument rather than a style. A photograph of one tile from a
collection argues for that tile; a colour argues for the idea, and the idea is
what the customer is choosing between at this stage. The products are one tap
deeper.

**DEFECT 23 — two collections, one colour.** Hashing each id independently is
stable and order-free, but it collides: BASALT and SYLVA both landed on the same
violet and rendered side by side, which defeats the whole purpose. Assignment
now runs over the **whole set** — the hash picks a preferred slot and collisions
walk to the next free one — so every colour is distinct while the set holds
still, and a collection added later takes what is left rather than reshuffling
what is already in front of customers.

**DEFECT 24 — a band of dead black under every tile.** The card kept its old
fixed 3:4 ratio, sized for a photograph that filled it, and the foot was still
absolutely positioned to float over that photograph. Measured: 36px of overlap,
then 36px of nothing. The card is now flex-column and the foot is back in normal
flow.

### One factual correction to REFERENCE.md

The home toggle reads **`COMPANY | SHOWROOM`**, not `CATALOGUE | SHOWROOM`. I
read it off a blurred frame first; 0:25 is legible. Corrected in both the
document and the UI.

---

## §38 — iCollection verified, and the material shelf built

### iCollection: checked against a sharp frame, then deliberately improved

Re-read at 0:26.5 rather than from the blurred pass. What the reference actually
shows: a **frosted bottom sheet over the home screen**, holding a horizontal row
of **square** colour tiles with generous corner radius, name centred in caps on
two lines, a dark rounded ✕ at the bottom-right, and a search bar beneath.

Ours was a 4:3 grid with a separate info strip. Now square, radius 20, name
centred in caps over two lines. The flat colour is kept exactly as theirs,
because the argument behind it is sound: a photograph of one tile argues for
that tile, a colour argues for the idea, and the idea is what is being chosen
between at this stage.

**Where it deliberately departs.** Their tile carries the name and nothing else.
In front of a customer that leaves the salesperson saying "how many? what sizes?
what's actually in it?" out loud, for every collection, every time. So ours also
carries a strip of five **real material faces from inside the collection**, the
product count, and the size and finish spread. The colour still makes the
argument; the swatches are the evidence for it. The swatches lift together on
hover, which is the whole tile saying it can be opened.

The sheet-over-home presentation was NOT copied. It is a modal that has to be
dismissed before anything else can happen, and iCollection is a place a
salesperson returns to repeatedly mid-conversation. A screen is the better home
for it, and the plinth on Home already provides the "open from here" gesture.

### Decode Corner's material library (REFERENCE.md §8a)

New screen at `/deco/materials`. Swatches stand on wooden planks; selecting one
fills a specification panel — the reference's own layout, down to the stacked
label-above-value rows, which is right on a narrow panel because a two-column
row wraps exactly the values that matter (`800x3200, 1600x3200, 800x2600`).

Three deliberate improvements:

- **The shelf filters itself.** The reference offers a dropdown. Here the facet
  values are chips carrying live counts, computed from what is actually on the
  shelf — so a filter that would empty it is never offered.
- **The panel is never dead.** With nothing selected it says what the shelf is
  holding instead of showing an empty box.
- **A material can leave.** Straight into a room, a board, or full details.
  Nobody browses a sample shelf for its own sake; the reference's library is
  somewhere to look and stops there.

**Bug avoided, and worth recording because it nearly shipped twice.** The first
version chunked products into rows of six in JavaScript and drew a plank per
chunk. At a narrower window the grid drops to four columns, so a six-item chunk
wraps onto two lines and one plank ends up holding both. Replaced with a single
grid and the planks painted as a repeating gradient at the row pitch — the same
fix as the iShelf bookcase, and the reason `--face` is a fixed height rather
than an aspect ratio: a pitch derived from a column width nobody knows yet
cannot be written down.

**DEFECT 25 — Decode Corner's "Materials" link went to iPanel.** iPanel is the
*tile* studio; Decode Corner is explicitly the *non-tile* one. The link had
nowhere else to go when it was written. It has now.

---

## §39 — The top bar, and iMeta

### The home top bar, control for control

Zoomed on the bar at 0:26 and built what is there: a version pill · a brand
badge · `COMPANY | SHOWROOM` · a `MOODBOARD` pill carrying an indicator dot and
a green `NEW` button · a download glyph · a list glyph.

**Every one of them goes somewhere real**, which was the constraint. A bar of
six controls where two are decorative is worse than a bar of four — and this
project has a defect report for every dead control it has ever shipped.

- **badge** → the account sheet
- **MOODBOARD** → the boards; its dot is a live indicator, hollow when nothing
  is saved on this iPad and lit when there is, so an owner can see at a glance
  whether they left a board half-built for a client walking back in
- **NEW** (green, as in the reference — the one control on the bar that creates)
  → starts a board and opens it
- **download** → the share tray, with a count
- **list** → an **index of the studios**, built from the same registry the
  plinths are. A row of plinths is handsome and slow to scan; someone who
  already knows where they are going should not have to swipe a carousel.

**The version is no longer hard-coded.** It read `3.6` because I typed it. It
now comes from `package.json` through a Vite `define`, so the number on screen
cannot disagree with what was built.

### iMeta — built, and no longer pending

The reference's immersive module is a 360° walkthrough: stand somewhere, look
around, tap a marker on the floor to move (REFERENCE.md §7). PanoSphere has
done the looking-around since §33; what was missing was movement.

**It needs no new data.** A stop is any room with a real panorama attached —
upload one and that room joins the walk. That is deliberate over inventing a
`tours` table today: the sequence a showroom actually wants is "the rooms, in
the order we shot them", and a table would have to be authored before the first
walkthrough could exist at all. When a real photographed walkthrough arrives —
several positions inside ONE space — the stop list is the seam that changes and
nothing above it does.

The markers lie **flat on the floor** (`rotateX(58deg)`), not facing the camera.
That is the whole difference between "somewhere you could stand" and "a button".

With no panoramas uploaded the screen says exactly that and links to Admin →
Rooms, rather than showing a spinner or faking a space.

**Chrome over a photograph carries its own ground.** The hint text used a
text-shadow, which is enough over a dark room and vanishes over a bright one —
it sat white-on-white across a sunlit window. Anything floating on a panorama
now has a backing, because the panorama is not ours to control.

### Not built, deliberately

The reference's iPanel toolbar has a **`NEW TILE` toggle**. Tile Theory has no
"added" date on a product, so the filter would have to invent one — and a
filter that lies about what is new is worse than no filter. It needs a real
`createdAt` on the product record first.

---

## §40 — iMockup full-bleed, iMeta's two modes, iMerchandise

### iMockup — the room gets the whole screen

The reference gives iMockup the entire display and floats its controls on the
photograph (video 0:33): back, a count pill, a room-switcher glyph, a `Search…`
field, an orange edit pencil, a share glyph. No header band, no docked panels.

That is right for a reason beyond looks: the room is the argument being made to
the customer, and every pixel of chrome around it is a pixel not making that
argument. The `ModuleHeader` band is gone from the room view and the two panels
that were docked — the room switcher and the material library — are now
slide-overs opened from the glyphs that stand for them. Only one opens at a
time; they share an edge and the room is what should be visible.

The pencil carries the accent colour because it is the one control on that bar
that CHANGES the room. That is the reference's own logic — the pencil is the
only coloured glyph on its bar too.

**Two bugs, both found by measuring rather than looking:**

- **A "closed" panel stayed on screen.** The slide-overs translate by their own
  width, which puts them outside the room body — but the room body does not
  start at the screen edge, the app rail is to its left. Measured: translated
  −218px and still visible from −130 to 88, sitting on top of the rail.
  `overflow: hidden` on the body clips it.
- **The material panel filled the entire room.** Absolutely positioning it took
  it out of the flex row, so the `flex-basis` that used to size it stopped
  applying and it stretched edge to edge. Both panels now carry explicit widths.

### iMeta — the reference outsources it, so we support both

At 1:02 the browser chrome is fully legible: a `Done` button and the address
`360livedisplay.b-cdn.net`. **The reference's iMeta is not native at all** — it
is a hosted 360° tour in an in-app browser. REFERENCE.md §7 has been corrected;
it previously said only that a CDN URL was "briefly visible".

So iMeta now has two modes:

- **`META_TOUR_URL` set** → that tour, embedded. Many showrooms already have one
  from a 360 photography vendor and re-shooting it would be absurd.
- **unset** → the native walkthrough over panoramas uploaded here. No vendor, no
  dependency, works offline.

New public `GET /api/config`, kept apart from the catalogue payload because it
is configuration rather than content — it changes when an operator edits `.env`,
not when someone edits a product.

The iframe is sandboxed **without** `allow-same-origin`. `allow-scripts` is
unavoidable — a 360 viewer is JavaScript — but the two together hold the tour in
its own opaque origin, so a third-party vendor cannot read anything of ours.
`referrerPolicy="no-referrer"` keeps our URLs out of their logs.

Nothing renders until the config call has answered. Showing the native empty
state and then swapping to a tour would be a visible lie about what this is.

### iMerchandise — no video to match

**The recording never opens it.** The plinth is there at 1:45 and partly hidden
by a hand, reading only "…h Concept". There is nothing to copy, and the registry
now says so beside the label rather than presenting our reading as a quote.

So this is the app's own language applied consistently instead: a merchandise
panel IS a display panel, mounted on a showroom wall. Every other module borrows
its furniture — plinths, hanging boards, shelves, framed boards — and this one
had a plain card, which made it the odd screen out. It now hangs from a brass
bracket with the arrangement inset into its face.

**The header kicker came from the registry**, after finding it had drifted again:
the plinth said "Display Concept" and the screen said "Panel concepts". Same
class of bug as the nav rail's "DECO COVER", same fix.

---

## §41 — The design system

A mockup arrived showing where the UI should land, and it is a real step past
both the plinth row and the reference app. The plinths were a faithful copy of
Varmora's home screen; a faithful copy of a screen that is a row of names and
nothing else was never going to be the brief.

**What the reference's home actually lacks:** a hero, any sense of depth behind
a module before you open it, and any way to tell where you are without reading.
All three are now fixed.

### One hue per studio

`accent` and `tint` are fields on the module registry, so a studio's colour
lives beside its name and route rather than in a stylesheet somewhere. iPanel is
green, iCollection violet, iMockup amber, iShelf blue, iMerchandise rose, Decode
Corner gold, iMeta teal.

**It follows you in.** `App.tsx` reads the route against the registry and sets
`--studio` on the app shell; the module header's kicker and rule, and the active
rail item, all inherit it. Nothing had to be told about this and no screen
re-derives it — which is precisely the drift that put "DECO COVER" in the rail
while the plinth said "Decode Corner". Routes that are not studios fall back to
gold, so the share page and account sheet are untouched.

Within a card the same idea again: `--accent` / `--tint` are set once in the
markup and every rule below reads them, so a studio cannot be one colour on its
card and another on its badge.

**Colour belongs to the modules, never to the materials.** Everywhere else in
Tile Theory the interface stays deliberately quiet so the TILE is the only coloured
thing on a customer's screen. Home has no tiles on it, which is what makes it
the one place the app is allowed to be vivid.

### The home screen

A hero — the wordmark, a line about what this is, a gold CTA, and a photographic
scene that bleeds off the right edge and dissolves into the page rather than
sitting in a frame. A framed picture reads as an illustration OF a showroom; one
that bleeds reads as a window into one. It cycles through the studios that have
something behind them, so the front door is never showing an empty room.

Then a row of studio cards, each carrying its colour, a real scene, its
sub-label, **a plain sentence** and its depth as a pill. The sub-label says what
a studio IS in the company's vocabulary; the sentence says what it DOES, for
someone who has never met that vocabulary. The reference gives you only the
first, and on your first day it is not enough.

### Fixed while doing it

**DEFECT 26 — the rail lost its labels on the only device that matters.** It
collapsed to icons at `max-width: 1280px`. An iPad Pro landscape is 1366 or 1194
CSS pixels — both under that. So every real user got the icon-only rail, and
"which pictogram is iMerchandise?" is not a question to be answering in front of
a customer. The rail now narrows to 172px on iPad and only loses its words below
1080.

**DEFECT 27 — the scroll arrows sat on the words they help you reach.**
Vertically centred, they landed squarely on the studio name and blurb. Moved
over the card image and revealed on hover: this is a touch-first app where the
row is swiped, and cards bleeding off the right edge are the real affordance.

**DEFECT 28 — cards floated in a band of empty dark.** They were centred in a
taller stage with the status bar orphaned below. They stretch now.

**A stray `}` in AppSidebar.css.** A media-block replacement matched the closing
brace of the last rule inside it rather than the block's own, leaving an orphan.
Caught by the build's css-syntax-error warning, then located by counting braces
across every stylesheet rather than by reading.

Plus: "1 finishes" on the collection tiles.

---

## §42 — The iPad redesign

A full UI/UX brief arrived: make this a premium iPad showroom tool rather than a
desktop layout resized to fit. Architecture, routing, data and every module were
left alone; this is the presentation layer.

### The palette, exactly as supplied

`tokens.css` now carries the sheet's own values — ground `#091514`, raised
`#0B201E`, sunken `#080F0E`, gold `#D9B43A`, ink `#E5E6DD`, border `#182622`.

**Hairlines went from gold to dark green.** Every border in the app was a gold
tint, which made every panel edge shout and left the accent with nothing to
distinguish. Structure is now drawn in the dark and gold belongs to what is
LIVE. `--line-gold` remains for the few surfaces that genuinely carry a brass
edge.

### Typography

Cormorant Garamond for display, Inter for UI — both already linked. What changed
is the **fallbacks**, because they matter more here than usual: this app is meant
to keep working when showroom wifi does not, and a CDN font failing meant the
wordmark dropping to Georgia mid-presentation. The stacks now fall through to
faces that ship ON the device — Iowan Old Style and Palatino are iPadOS system
serifs and are genuinely editorial, and `-apple-system` resolves to SF Pro.

Self-hosting both families would remove the CDN entirely and is the right end
state; it needs font binaries committed, which is a repo decision rather than a
CSS one.

The hero wordmark is now the serif. It is the one word on the screen that has to
read as a brand rather than a label, and it is most of what separates a
catalogue from a dashboard.

### Touch

`--touch` was **40px** — a desktop number that every control in the app
inherited. It is 44 now, `--touch-lg` is 52, and the nav rows, status-bar
buttons, hero badge and scroll arrows were all raised to meet it.

Measured at 1180×820 afterwards: **one** control under 44px remains, the filter
glyph inside the search field at 40×40. That one is deliberate — it is a nested
affordance inside a 48px pill that is itself the target.

**A real bug came out of that.** The carousel dots refused to grow however much
padding they were given — the app sets `border-box` globally, so padding ate
INTO the 7px height instead of adding to it. They measured 36px when the maths
said 43. `box-sizing: content-box` on the dot fixes it; the visible dot stays
7px and the target is 45.

**And a second.** The dots then painted their whole 45px target as a grey block.
`background` is a shorthand that resets `background-clip`, and it was declared
after it — in the stylesheet AND in the inline style for the active dot. Both
now use `background-color`.

### The card-clipping problem (brief §17)

Cards ran off the right edge by accident. They now fit **on purpose**: at 1180
the rail is 172 and the edge padding 28 a side, leaving 952; four cards and
three 16px gaps is a card of 226. The width is that arithmetic with a floor and
a ceiling for other iPads, so four cards are fully visible at 1180×820 and at
1366×1024, with the fifth half-shown — which says "there is more" instead of
clipping something by accident. No scrollbar: this is a finger-driven rail with
snap points.

**The picture takes 38% of the card**, inside the brief's 35–40%. It filled
whatever was left over before, so a tall card meant a big photograph over a
cramped paragraph — handsome, and useless for choosing between four modules.

**Cards are capped at 412px and centred.** On a 1024-tall iPad Pro they grew to
534 — a 200px picture over a short paragraph with a lot of nothing before the
count pill. The extra height is margin now, which is what whitespace is for.

### The hero image is real photography

The brief asked for a premium architectural composition. The best image this app
owns is whatever room has actually been shot, so the hero now shows the uploaded
360° panorama's wide preview, falling back to the generated scene when nothing
is uploaded. A procedural scene is a placeholder that looks like a placeholder,
and it was the first thing on the first screen a customer sees.

### Sidebar

172px, safe-area aware, with every row a genuine touch target. The active module
is a raised container with a gold rim rather than a wash with a 2.5px spine —
at arm's length the spine did not register at all, and you could not tell which
module you were in without reading.

**Names may wrap; sub-labels may not.** "Decode Corner" was truncating to
"Decode Cor…" — a module's own name, unreadable, in the permanent navigation.

### Safe areas

`env(safe-area-inset-*)` on the rail's left and bottom and on the page's top,
right and bottom, so nothing important sits under a rounded corner or the home
indicator.

---

## §43 — iMerchandise: the large-format panel catalogue

Built to the module brief. It is a **slab catalogue**: 1200×1800, 15mm, sold by
panel code — not merchandise in the retail sense, and not the composed display
arrangements this app also has.

### A panel is a product

No new table. The products table already carried `code`, `collectionId`, `size`,
`thickness`, `imageKey` and `textureKey`; a panel is simply a product whose
`type` is `Slab`. iMerchandise queries that and every screen that already
understands a product understands a panel for free — favourites, share, the
product panel, iMockup.

**One field was genuinely missing: `applicationKey`** — the material INSTALLED
rather than the material itself, because a customer looking at three metres of
marble is really asking where it goes. Added to the schema, the API, the asset
kinds (`application`, with `full` and `card` derivatives) and the attach routes.

**DEFECT 29 — deleting an in-use application photo.** `deleteAsset` counts every
column that can hold a key, and a new column that is not in that list means the
asset behind it can be deleted while a screen is still serving it. Exactly the
failure brochures and videos had in §DEFECT 12. `application_key` is counted now.

**A migration that reported success and did nothing.** `drizzle-kit push --force`
printed "Changes applied" while the column was absent, and the running server
crash-looped on `no such column: application_key`. Applied directly with an
`ALTER TABLE` and verified against `PRAGMA table_info` rather than trusting the
tool's output.

### Seed data

Five slab ranges — Solterit, Statuario, Calacatta, Pietra, Onyx — generating
**108 panels** coded `PS-01`…`PS-108`, in 1200×1800, 1200×2400, 800×2400 and
1600×3200 at 6/12/15/20mm. Codes are unique across the whole slab catalogue
rather than per collection, because the code is how a salesperson refers to a
panel out loud.

This is demo data of the same kind as the 111 demo tiles, and a real import
replaces it. It exists so the module can be seen working rather than sitting at
an empty state.

### The module

Filter bar of `Collection · Panel Size · Thickness · Surface` plus `More filters`
(finish, colour), each showing only values that survive the OTHER filters — so
choosing one can never lead to an empty shelf. Active filters are removable
chips; nobody should have to reopen a dropdown to undo it.

Dynamic count, five sorts, 180ms-debounced search across name, code, collection,
size, thickness, colour and finish.

**Pagination, not infinite scroll** — 24 a page. A salesperson mid-conversation
needs to be able to go BACK to where they were, and an infinite list has no
"where". The pager prints first, last and a window around the current page, so
1,339 panels is 56 pages and not 56 buttons.

The detail panel opens BESIDE the grid rather than navigating away: someone
comparing four slabs should not lose the four while looking at one. It carries
the name, a gold code badge, the collection, a zoomable plate, the application
preview, a two-column spec table, previous/next, and the two actions.

**Application preview falls back** to any panel in the same collection that has
one, and when neither exists it says "Application preview unavailable" rather
than rendering a broken frame.

### The point of the module

`Show in iMockup` passes the product id into iMockup, which already knows how to
apply a material to a surface. Nothing is duplicated and no second visualisation
path exists.

**DEFECT 30 — the handoff silently did nothing.** `/mockup?product=…` landed on
the room LIST, and only the room VIEW read that parameter. The salesperson
tapped "show this slab in a room", picked a room, and got the room with its own
default dressing — the handoff looked like it worked. The list now names the
waiting material in a banner and carries it into whichever room is opened.
Verified end to end: iMerchandise → Show in iMockup → pick a room →
`Floor / Solterit Puro`.

### The composed arrangements were NOT deleted

They moved to `/merchandise/concepts` as **Panel Concepts**, with their own
header, filters and "Open in Free Style". Both features are real and answer
different questions — "what panels do you stock?" versus "what could I do with
them?".

**I did lose the original file and rebuilt it.** Writing the new catalogue over
`IMerchandise.tsx` destroyed the arrangements screen before it had been copied
out; there is no git history here to recover from. It was reconstructed from the
existing CSS class names and the surrounding code, and it works — but it is a
rebuild, not the original, and anything subtle in the old version is gone.
Moving a file before overwriting it is the lesson.

### Still needed from the showroom

Photography. 108 demo panels render procedurally and a slab is bought on its
face. The import needs: the spreadsheet (name, code, collection, size,
thickness, type, surface, finish, colour), a **main image** per panel, and an
**application image** per panel or per collection. Naming files by panel code —
`PS-11-main.jpg`, `PS-11-application.jpg` — makes a bulk import possible instead
of attaching them one at a time.

---

## §44 — Price, sheets, and a panel's own page

### Price

`price` (integer, whole rupees) and `priceUnit` (`panel` / `sqft` / `sqm`) on
products. Slabs are quoted per PANEL because that is the unit a customer buys;
tiles per square foot.

**An integer, not a formatted string.** The moment it is text it cannot be
sorted, filtered by range, or totalled into a quotation, and somebody ends up
parsing "Rs. 3,499" back into a number. Formatting belongs at the edge, in
`data/price.ts`, so the same slab cannot read "₹3,499" in one place and
"Rs. 3499" in another on the same screen.

`Intl.NumberFormat` with `en-IN` is doing real work there: Indian digit grouping
is 2,2,3, so ₹1,25,000 is correct and ₹125,000 is not. A hard-coded thousands
separator would be wrong for exactly the customers this app is for.

**Null means unpriced** — a sample, or a range quoted on request. Every screen
says "On request" rather than printing a confident zero.

Seed prices derive from area and thickness so they move the way a price list
does: a 1600×3200 20mm slab is ₹5,890 and a 1200×1800 20mm is ₹2,480.

### Sheets, scrolled sideways

The grid of image cards became a rail of **spec sheets** — the reference's own
model, and a better fit for the job. A salesperson turning the iPad toward a
customer wants one object that answers everything: size, thickness, collection,
panel code, price, the face and where it goes, all at once. A thumbnail answers
nothing and has to be opened first.

Each sheet is **paper** — light, in an otherwise dark app. That is the point:
it is the one surface meant to be read like a printed sample card, and reversing
it out of the dark interface is what makes it read as a document rather than
another panel of UI.

`scroll-snap-type: x mandatory`, so a swipe lands ON a sheet. A half-shown sheet
is not a state anyone wants to present from.

### A panel's own page

`/merchandise/panel/:id` replaced the side drawer.

A drawer is right when what is behind it still matters — comparing four slabs.
It is wrong at the moment the iPad is turned around and someone says "this one":
the grid behind becomes clutter, the drawer takes a third of the screen, and the
material competes with a list it has already been chosen out of.

The page gives the slab the room, states the price at display size, and carries
previous/next with a position — "2 of 108" — so moving between panels never
means returning to the catalogue. Being a real route, a shared link or a reload
lands on the slab rather than the catalogue.

**Neighbours come from the slab catalogue in catalogue order**, not from
whatever filter the browser happened to have. A page reached by URL has no
filter to inherit, and previous/next that sometimes means one thing and
sometimes another is worse than plain.

**A borrowed application photo says so.** When the shot comes from a sibling in
the collection rather than this panel, the page states it — a customer should
not be shown a neighbour's slab and left to assume it is this one.

### A dev-loop hazard worth knowing

`tsx watch` restarts the instant `schema.ts` is saved, which is BEFORE the
migration has run. The server then crash-loops on `no such column` until it is
restarted after the migration — twice now. It is a development ordering
artifact, not a product fault, but the symptom (a live app showing "0 panels
found" because it fell back to its offline snapshot) looks exactly like a bug in
the feature being built.

Related: `drizzle-kit push --force` printed "Changes applied" while adding
nothing, both times. Columns were added with explicit `ALTER TABLE` and verified
against `PRAGMA table_info` rather than trusting the tool's output.

---

## §45 — iCollection rebuilt

Built to the supplied reference. The information architecture is unchanged; the
presentation, the interaction model and the derivation of every number are new.

### Three scroll directions, deliberately

The collections scroll SIDEWAYS as a carousel, the page scrolls DOWN into the
products of whichever is selected, and the drawer scrolls DOWN on its own
without moving the page.

A grid would have been simpler and would have lost the thing that matters: a
customer is choosing between a handful of IDEAS, and swiping through them one at
a time is how that choice is actually made. The partly visible card at the right
edge is not a clipping bug — it is the only honest way to say "there are more"
without a scrollbar.

### Cards sized from arithmetic, not from a number

The brief asked for **three full cards plus a peek at 1180×820** and also for
280–300px cards. Those cannot both be true: at 1180 the rail takes 172, the page
padding 56 and the drawer 320, leaving about 620 for the carousel — and three
280px cards need 900.

The count won, because it is the one the interaction depends on. A card is now
whatever three-and-a-bit of them divide into the space actually available, with
a floor for legibility and a ceiling so they do not balloon on a 2048px iPad
Pro. **Measured at 1180×820: 3 fully visible, 1 partial, no page overflow.**

That forced a second change: `4 SIZES · 3 COLOURS · 2 FINISHES` in uppercase at
.09em tracking runs about 210px and will not fit a 190px card. It is sentence
case now and free to wrap to two lines — a count reading "3 COLOU…" is worse
than one on two lines.

### Everything is derived

One pass over a collection's products answers the card count, the card
metadata, the drawer statistics, the size pills, the colour swatches and the
filter chips. Computing them separately is how a card ends up saying "3 colours"
beside a drawer saying four. Verified by switching collections: BASALT gives
17 / 3 / 2 / 1 with three sizes, and the product grid follows to 17.

The colour swatches use **real product faces** rather than flat paint — the
customer is choosing a material, not a Pantone. The card background is a scene
tinted by the collection's own hue, because flat colour alone made four
collections read as four paint chips.

### The drawer

Hero (a real application photograph when the catalogue has one, the generated
scene otherwise), title, story, a four-up statistics row, available sizes,
collection colours, top products with a "View all", and three fixed actions —
View products · See in room · Share / QR — pinned to the foot because those are
the three things a collection is FOR.

Verified: See in room hands off correctly and iMockup shows
`Duna Black · Choose a room and it will be applied`.

### Two bugs found while building

**DEFECT 31 — "11 collections" rendered as "I I collections".** Cormorant
Garamond defaults to OLD-STYLE figures, where 1 has no serifs and sits at
x-height. A count that reads as letters is not a count. Fixed with
`font-variant-numeric: lining-nums` — worth remembering anywhere the display
serif carries a number.

**DEFECT 32 — the drawer crowded out the thing it describes.** At 800px it took
44% of the screen, leaving the carousel under two cards and the product grid
one. Below 940 it is now an overlay rather than a column.

---

## §46 — DEFECT 33: the drawer's close button did nothing

**User-reported.** Tapping × on the iCollection drawer had no effect at all —
and if a collection other than the first was open, it silently jumped back to
the first.

**Cause, and it was mine from §45.** The close handler set `selectedId` to null;
the "open on the first collection so the drawer is never blank" effect watched
`selectedId`, saw it empty, and re-selected the first collection in the same
frame. The two fought and the effect always won. An auto-open that cannot be
dismissed is not an auto-open, it is a stuck panel.

Fixed with a ref so the auto-open happens ONCE, on arrival. The guard still
earns its place afterwards: a search that filters the selected collection out
would otherwise jump the drawer to whatever now sits first.

**And a second problem underneath it.** Even once × worked, it did two things at
once — dismissed the panel AND deselected the collection, which took the whole
"Explore products in this collection" section with it. Someone closing a drawer
wants room to look at the carousel, not to lose their place.

Drawer visibility is now separate state from which collection is chosen:

```
on arrival        → TERRA,  21 products
select the third  → BASALT, 17 products
press ×           → drawer closed, 17 products still there
tap that card     → BASALT drawer back
```

The lesson is worth keeping: an effect that writes the same state a control
writes will beat the control every time, because the effect runs after the
render the control caused. If a control appears inert, look for an effect
watching the value it sets before looking at the handler.

---

## §47 — The drawer's close button, removed

The × is gone at the owner's request. The drawer is now a permanent column
beside the carousel whenever a collection is selected, which is what the
supplied design shows.

`drawerOpen` went with it. With nothing able to close the drawer that state
could only ever be `true`, and state that cannot change is a lie about the
component's behaviour — worse than no state, because the next person reads it
and assumes there is a way to close.

### DEFECT 34 — the collection title was clipped by the drawer's top edge

Noticed in the owner's screenshot: "TERRA / COLLECTION" sat half-cut at the very
top of the drawer instead of at the foot of the hero image.

Measured: the title's box was **214px tall — the full height of the hero — and
started 14px above the drawer**.

The cause was a selector describing a POSITION rather than a ROLE:

```css
.cdrw__hero > img,
.cdrw__hero > div { width: 100%; height: 100%; }
```

That was written for the generated-scene fallback. The title block is also a
div in the same box, so it inherited `height: 100%`, became as tall as the hero,
and with `bottom: 14px` its top landed above the drawer and was cut off.

Now targeted by class (`.cdrw__heroart`). Verified after: the title is 55px
tall, sits at the hero's foot, and nothing is clipped.

The general lesson: `parent > div` will eventually catch something that merely
shares the position. Name what the element IS.

---

## §48 — iMockup: the room gallery

The room list is now what the reference shows: the room fills the SCREEN and
everything else floats on it. Nothing is docked, because a room being shown to a
customer should not sit inside a frame of interface.

Chrome, and only this: back to Home · a live room count · a filter glyph · a
search field · enter-this-room.

**The category bar moved from the top to a sheet at the bottom**, and appears
only when the filter glyph is tapped. Docked permanently it was a hundred pixels
of chrome for something a salesperson touches once a visit. The glyph keeps a
gold edge while a filter is active, so a narrowed catalogue never looks like an
empty one.

**The panorama is untouched.** Opening a room still goes to RoomView, which
still renders PanoSphere for any room carrying a real 360° photograph. Verified
after the rebuild: `#/mockup/r-living` opens with a live canvas. This screen is
the way in, not a replacement.

### Scrolling was the ask, and it produced two real bugs

Each room is exactly one viewport wide, `scroll-snap-type: x mandatory` with
`scroll-snap-stop: always`, so a swipe lands on a room and never between two or
skips past one. `overscroll-behavior-x: contain` stops a swipe past the end
turning into a browser back-navigation — on an iPad that is the difference
between a fluid gallery and one that occasionally throws the salesperson out of
the app.

**DEFECT 35 — the position indicator jammed permanently.** The scroll handler
throttled with `requestAnimationFrame` and a `ticking` latch: set before the
frame is requested, cleared inside it. If the callback never runs — a hidden
tab, a backgrounded app — the latch stays set and EVERY subsequent scroll
returns early. Measured: scrollLeft moved to room 4, the dot stayed on 1, and it
never recovered.

Reading `scrollLeft` and `clientWidth` synchronously is two cached layout values
on an element nothing writes to during a scroll. Cheaper than the bug. Verified
across a shuffled sequence — 2, 4, 0, 3, 1 — including backwards jumps, which
the latched version could never recover from.

**DEFECT 36 — tapping a dot did nothing.** `scrollTo({ behavior: 'smooth' })`
SCHEDULES an animation, and with no frames the gallery simply never moved:
sampled six times over 1.8s, scrollLeft stayed at 0. The position is assigned
directly now and the animation is declared in CSS on the container, where the
browser owns it.

Verified by suppressing only the animation and running the same code path: taps
on 3, 0, 4, 1 land on 3, 0, 4, 1 exactly. The logic is correct; the animation
is simply unobservable in a pane that produces no frames, which is not a state
any user is in.

**The theme across both:** this screen kept being made to depend on the frame
loop for CORRECTNESS. Animation may depend on frames. Where the thing ends up
must not.

---

## §49 — iMockup: the room, uninterrupted

Four fixes from screenshots, all in the room view rather than the gallery.

**The app rail is gone once you are inside a room.** A room being shown to a
customer is the entire point of the screen, and a column of OTHER modules down
the side of it is the app talking over the material. `/mockup/:id` now renders
no `AppSidebar`; the room carries its own back button, so nothing is lost. The
room gained those 72px — the panorama canvas measures 714×742 where it was
642 wide.

**The ROOMS panel starts below the chrome instead of underneath it.** It was
positioned at `top: 0` with `padding-top: 66px` to clear the floating bar, which
put the back button and the room count ON TOP of the panel while the panel's own
heading sat under them — two layers of navigation fighting over the same 66
pixels. It now starts at `top: 66px`. Verified open: panel top 66, chrome bottom
66, exactly flush.

**The surface buttons were not collapsed — they were clipped, and something was
hiding behind them.** Two separate causes measured at the bottom edge:

- `.mk__surface` was `flex: 0 0 216px`. Three of them needed 648px in a 642px
  strip, so the third was cut off mid-card. They now flex down from a 150px
  floor and cap at 240px: three cards measure 231px each and fill 714px exactly,
  `scrollWidth === clientWidth`. The list still scrolls when a room has enough
  surfaces to need it — it just fits first.
- `.pano__controls` sat at `bottom: 16px` and so did the strip, so the gold
  "Reset view" button rendered UNDERNEATH the surface cards. A half-visible gold
  shape behind three others is most of why the whole bottom edge read as broken.
  The hint bar moved to `bottom: 118px`, clear of the strip by 32px.

**The enter-room button is gone from the gallery chrome.** Tapping the room
already opens it, and a button that repeats the gesture the whole screen is
built around earns nothing. The chrome is now exactly what was asked for: home,
a live count, a filter glyph, a search field.

### A bug found while verifying, not reported

Both slide-overs left a 16px sliver stuck to the screen edge while closed.
`.mk__rooms` carries `margin-left: 16px` from the docked layout it shares styles
with, and `translateX(-100%)` moves an element by its own WIDTH — the margin is
not part of that, so 16px of panel stayed on screen. `.mk__side` had it
mirrored on the right. Both now set `margin: 0` in the room override; measured
closed, the left panel's right edge is at exactly 0 and the right panel's left
edge at exactly 714.

**The theme:** every one of these came from a rule written for a DOCKED layout
still applying after the same element became an OVERLAY. Margins, padding meant
to clear a bar, a shared bottom edge. When a component changes from occupying
space to floating over it, its old geometry does not stop being true — it stops
being correct, which is much harder to see.

---

## §50 — iMockup: the filter stops fighting the swipe

**The gesture hint bar is gone.** Drag / Pinch / Tilt / Reset view, plus the four
icons and the shared attribute object that existed only for it. Three of those
four "controls" were captions for gestures the screen teaches in one touch, and
they cost a 526px bar across the room. **Reset view went with them** — it was the
only real function in the bar and there is now no way to recentre the camera
short of leaving and re-entering the room.

**No rail anywhere in iMockup.** Previously only `/mockup/:id` dropped it; the
gallery kept a 72px column of other modules beside full-bleed photography. Now
`/mockup/*`. Both screens carry their own way home.

**The room chrome lost the gallery's furniture.** It was showing a room COUNT and
a "Search rooms…" field while you stood inside a single room — the previous
screen's controls left running on this one. The count is gone. The search moved
into the rooms panel it actually filters: it had been floating in the top chrome
with nothing connecting it to that list, so typing there appeared to do nothing
at all unless the panel happened to be open. `.mkc__mid` was also doing the
spacing by accident, so `.mkc__right` now pushes itself over with `margin-left:
auto`.

### The filter had to stop being a sheet

The reference keeps scrolling the rooms while the categories are up. Ours could
not, for two reasons, both removed:

- **A full-screen `.mkg__scrim`.** It closed the filter on tap, which is a real
  convenience, but it also swallowed every swipe — so opening the filter froze
  the exact interaction this screen exists for. The filter glyph toggles it shut
  instead. Verified: with the row open, `elementFromPoint` at the centre of the
  screen returns the gallery, and the gallery scrolls (0 → 1272px).
- **A solid sheet.** `rgba(11, 32, 30, .94)` with a blur and a "Room type"
  heading, hiding a 110px band of the photograph. The container is now nothing
  but position — no ground, no blur, `pointer-events: none` — and each category
  carries its own translucent tile. Measured: tiles separated by 8px at
  `rgba(10, 16, 14, .58)`, room visible through every gap.

A swipe in the gaps BETWEEN tiles scrolls the category row rather than the
rooms. That band belongs to the filter, as it does in the reference; everything
above it is the gallery.

The position dots step up above the filter row when it opens rather than hiding
underneath it.

**The theme, again:** every problem here was a control that made sense on one
screen still running on another — gallery chrome inside a room, a modal scrim on
a screen whose whole point is that it never stops scrolling.

---

## §51 — iMockup: the panorama is out of reach

The instruction reversed §48's: no tap, no panorama. iMockup is now a browsing
gallery of room photographs and nothing else.

**The rooms are `<figure>`, not `<button>`.** A control that looks pressable and
does nothing is worse than a picture, and a `<button>` with no handler still
announces itself as a button to a screen reader. `cursor: pointer` is gone; the
figure's default margin is zeroed.

**Three entry points to `RoomView` had to be closed, not one.** Removing the
tap only closed the obvious one:

1. the gallery tile — now a figure;
2. `ProductInfoPanel`'s **"See in a Room"** action, which navigated straight to
   `/mockup/:id?product=` and would have walked right past the change. Removed,
   along with the now-orphaned `defaultRoomId()` helper and `RoomIcon`;
3. the `/mockup/:id` route itself, unregistered in `App.tsx`. Verified:
   `#/mockup/r-living` no longer resolves and redirects home, with no canvas and
   no room chrome.

**The material handoff went with it.** `?product=` existed so iMerchandise could
hand a tile to a room; the gallery's pending banner said *"Open a room and it
will be applied"*, which is now impossible. Banner, param plumbing and CSS
removed rather than left telling the user to do something the app forbids.

### What is still in the tree, deliberately

`RoomView` and `PanoSphere` are untouched and still export. **This project is not
a git repository**, so deleting them is one-way — and a file was already lost
that way here once. They are unreachable, not gone. The cost is a 513KB
`PanoSphere` chunk that still gets BUILT; because it is lazy and nothing renders
`RoomView`, it is never fetched at runtime.

Deleting `RoomView` also means deleting the surface-dressing feature entirely —
the material library, the assignment store wiring, `?product=`. That is the real
scope of "remove the panorama", and it needs to be asked before it is done.

### Measured

Filter row up: `elementFromPoint` at screen centre returns the gallery, and a
shuffled scroll sequence — 3, 0, 4, 1, 2 — lands on 3, 0, 4, 1, 2 exactly, dot
taps included. Choosing a category narrows 5 rooms to 1, closes the row, and
marks the glyph.

One trap worth recording: a scroll test read back **1px** instead of 2142. Not a
block — `scroll-behavior: smooth` on the container animates even a direct
`scrollLeft` assignment, and this pane does not reliably produce frames. Setting
`scroll-behavior: auto` for the duration of the test isolates the logic from the
animation. A second false alarm in the same session came from a category filter
left active by the PREVIOUS test: 1 room, nothing to scroll, and the gallery
looked broken. **Reset the state you filtered before you measure scrolling.**

---

## §52 — the position dots get a ground

Asked to "add" the carousel indicator, which already existed and already matched
the reference: five positions, active one gold and elongated to 26px, the rest
7px pills.

The one real gap was contrast. Every floating control on this screen carries its
own ground because the thing behind it is a photograph nobody controls — the
dots were the single exception. Over the dark rooms currently in the data,
white-at-38% read fine; over a sunlit floor like the one in the reference it
washed out completely and the position was simply gone.

Raised to `.55` and given `drop-shadow(0 1px 2px rgba(0, 0, 0, .55))`. A halo
rather than a pill background, so nothing new appears on the screen — the dots
just stop vanishing. Shape, size, spacing, colour of the active dot and both
resting positions (26px, and 126px with the filter row up) are unchanged.

---

## §53 — the floating studio rail

iMockup dropped the docked sidebar in §50 because a labelled column beside
full-bleed photography is the app talking over the material. That left the
screen with one way out and no way across. The studios are back as icons
floating ON the room instead of beside it — `components/StudioRail.tsx`.

**Eight entries, and not one of them is hand-written here.** Home, then
`availableModules()`: iPanel, iCollection, iMockup, iShelf, iMerchandise,
Decode Corner, iMeta. Bathware and Faucet are absent because they are
`available: false` — a rail navigates, and a button landing on a dead route is
worse than no button.

The icon map was private to `AppSidebar`; it is now exported and shared rather
than copied. The registry opens with a warning about exactly this — three copies
of one list is three chances for a module to exist in one navigation and not the
other — and an icon map is a list.

### Geometry

Right edge, vertically centred, 46px targets at iPad width (42px and tighter
padding below 820). `.mkg__top` gained 82px of right padding so the search field
can never slide underneath it: measured at 1180×820 the search ends at 853 and
the rail starts at 1104. Verified it clears the dots too, and that tapping
iPanel navigates to `/panel`, where the floating rail disappears and the normal
docked sidebar returns — this rail belongs to iMockup only.

### A screenshot that lied, again

The captured frame showed the position dots merged into one grey slab. They are
not: measured, each inactive dot paints 7×7 with 14px gaps, `background-clip:
content-box` intact. The pane was compositing a 1180px viewport down to 800px
and smeared them together. **Third time this session that the pane's rendering
disagreed with the DOM, and the DOM was right every time.**

---

## §54 — the studio rail moves to the left

`right: 14px` → `left: 14px` (and 8px at the narrow breakpoint).

The 82px of right padding on `.mkg__top` went with it. That padding existed only
to keep the search field from sliding under a rail on the right; with the rail
gone from that edge it was just an asymmetric chrome. Back to a symmetric 18px,
which moves the search field right by 32px to sit centred again — measured
465–885 at 1180 wide, previously 433–853.

The rail is vertically centred, so it shares no horizontal band with anything.
Verified at 1180×820 with box-intersection tests rather than by eye: the rail
occupies x 14–76, y 203–617, and overlaps the top chrome, the room name and the
position dots in none of the three cases. The nearest neighbour is the room
name, which starts 57px below the rail's bottom edge.

---

## §55 — the home dashboard redesign, and the end of the docked rail

The left rail is gone app-wide, replaced by `components/TopNav.tsx`. It cost
172px of every screen permanently on a device held in landscape.

**Two rows, not one.** The brief describes a single row — logo, nav, spacer,
search, utilities — but eight buttons at the specified 44px/18px need ~1100px
before the logo, a 320px search pill and four utility buttons ask for another
700. On a 1180px iPad that is an overflow, not a row. Identity and session
controls take the first line, navigation the second, which is also how the
reference image actually reads.

Measured at 1180×820: buttons 44px tall, 18px horizontal padding, 13px radius,
10px gaps, all eight fitting in 1136px with no scroll. Active state exactly as
specified — `rgba(218,169,42,.12)` fill, `.65` border, `#F0C53A` text, an
18px gold glow. Search 320×46 at radius 23; utility buttons 46×46 circles.

### What the rail was carrying that had to be rehoused

Removing it would have quietly deleted three things:

- **Favourites and Share** → the utility circles, per the brief.
- **Present mode** → already on every module screen via `ModuleHeader`, and on
  Home as the "Showroom mode" button. Nothing lost.
- **Admin** → nothing else anywhere links to the portal. It is now a gear in the
  utility group, rendered only when `user.role === 'admin'`. Without it, an
  administrator would have had no door into the portal from the showroom at all.

### Home

Hero is 42/58 with a 36px gutter (measured 539.6 / 745.2). The image plate is a
true 16:9. Wordmark at 82px, weight 400, line-height .95, one clean colour per
letter in the brief's order — gold, coral, purple, blue, teal, teal.

Cards: four across at the brief's 18px gap, exactly 300px tall, `#0C1917` on a
`rgba(255,255,255,.10)` hairline, 20px radius. **All nine studios are still
there** — the row scrolls, so four in view is a layout, not a deletion.

**The page scrolls now.** A 16:9 hero plus 300px cards plus the brief's own
spacing is taller than 820px once a two-row header is above it. Cramming was the
one thing the brief forbade outright, so the page grew — and the status bar is
`position: sticky` at the bottom, because otherwise the only reward for
scrolling was a status line.

### A latent bug the palette work exposed

`.scard`'s background was `linear-gradient(…, var(--bg) 78%)` and **`--bg` is
not defined anywhere in the app**. An unresolvable custom property invalidates
the whole declaration at computed-value time, so the studio cards have had no
background at all — the tint appeared to work only because the scene art sits
above it. Now `var(--ground-raised)`.

### Palette

The brief gives a GLOBAL palette, so it went into `tokens.css` rather than being
duplicated on one page: ground `#061311`, card `#0C1917`, ink `#F1F3EF`, soft
`#9AA7A1`, faint `#697771`, gold `#D8A72B`, bright gold `#F0C53A`, and borders
moved from a solid `#182622` to `rgba(255,255,255,.10)`. Studio accents in the
registry took the brief's four values. Every module screen inherits this; all
seven were checked and render clean.

### Deviations, stated

- **Navigation labels are ours, not the brief's.** It lists "Studios,
  Collections, Mockups, Merchandise"; §25 of the same brief says keep existing
  navigation names, and the registry drives the cards, the rail and the headers
  from one list. Renaming the nav alone would desync it from every card.
- **No "More ▾" menu.** The nav row scrolls, and below 900px the labels drop and
  the icons stay. A More menu buries half the app behind a second tap on the one
  screen whose job is to show what the app contains.
- **iMockup keeps its floating studio rail** and still has no top bar. It is
  full-bleed photography and was deliberately built that way two changes ago.

---

## §56 — home refinements: the divider, and colour where it earns its place

A visual correction pass over §55. No structure, routing, content or handlers
touched.

**The header line is gone.** It came from exactly one place — `border-bottom` on
`.tnav` — and nothing replaced it: no shadow, no gradient, no wrapper. Verified
by sweeping every element inside the header and the page for anything under 2px
tall and over 400px wide with a border or a background; the list came back
empty. Header and hero are one canvas, separated by 28px of air.

**Navigation buttons, measured:** 42px tall, 18px horizontal padding, 10px
vertical, 12px radius, 9px gaps, 13px/500 text at `#A3AEA9`, 17px glyphs with an
8px gap, on `rgba(255,255,255,.025)` over a `.09` hairline. Active: `.10` gold
fill, `.65` gold border, `#E3B832` text and glyph, a 16px `.07` glow.

### The icon carries the colour; the label does not

Each button sets `--icon` from the registry and only `.tnavbtn__i` reads it. The
label stays neutral grey, so the row reads as controls rather than a paint
chart — and hover changes the button's `color` without touching the glyph, so
the accent survives it. Measured, all eight:

HOME `#D8A72B` · iPanel `#42C88A` · iCollection `#8B78FF` · iMockup `#F0A52E` ·
iShelf `#5EA7FF` · iMerchandise `#EF6C8E` · Decode Corner `#5FCF91` ·
iMeta `#72B7FF`

Three of those (iMerchandise, Decode, iMeta) were changed IN THE REGISTRY rather
than hardcoded in the nav, so a studio cannot be pink on its button and rose on
its card. Decode moved off gold, which it should never have had — gold means
"active" everywhere else in this app.

Active overrides the studio hue with gold. Two colours competing to say "you are
here" is one too many.

### Two things the brief's own numbers contradicted

- **§5 vs §7 on icon colour.** §5 asks for `#8F9B96` glyphs; §7 lists a
  per-studio accent for each and says it is important. §7 wins as the more
  specific instruction — `#8F9B96` survives as the fallback in
  `var(--icon, #8F9B96)`, so a nav item with no accent still renders correctly.
- **The 1180px breakpoint was under the stated floor.** §3 sets a 16px minimum
  horizontal padding; the tablet rule inherited from §55 used 14px. Raised to 16.

### One consequence worth recording

`--bright-gold` became `#E8B832`, which is exactly the hero CTA's resting
colour — and the CTA's hover was `background: var(--accent-bright)`. Hover
would have been a no-op. It now lifts to `#F2C64A`. **A token changing value can
silently delete an interaction that referenced it.**

---

## §57 — the homepage fits in one viewport

Home no longer scrolls. The height chain is now definite from the root down:
`html, body, #root` are `100dvh` with a `100vh` fallback and `overflow: hidden`;
`.app` is the same; `.app__main` and `.home` carry `min-height: 0`, which is the
declaration that actually does the work — a flex item refuses to shrink below
its content without it, so one tall child silently pushes the whole column past
the viewport.

The column divides rather than accumulates:

    .tnav        flex: none            122–138px
    .hero        flex: 1 1 auto        whatever is left
    .home__rail  clamp(280, 24vh+108, 310)
    .home__foot  flex: 0 0 48px

**The hero image stopped dictating the page height.** It was `aspect-ratio:
16 / 9`, which computes height from width — on a 1280×720 screen that is a 393px
plate in a space that does not have 393px, and everything below it went off the
bottom. It fills the hero row now with `object-fit: cover`, so the row decides
the picture instead of the picture deciding the page.

Card descriptions are clamped to two lines. A long sentence used to grow the
card, and the cards were the thing being pushed off.

### Verified at every resolution in the brief

| | 1280×720 | 1366×768 | 1440×900 | 1600×900 | 1920×1080 | 1180×820 |
|---|---|---|---|---|---|---|
| v-scroll | none | none | none | none | none | none |
| h-scroll | none | none | none | none | none | none |
| card height | 251 | 262 | 280 | 280 | 280 | 275 |
| cards→footer | 14px | 14px | 14px | 14px | 14px | 14px |
| footer at bottom | yes | yes | yes | yes | yes | yes |

All four cards, their descriptions and their bottom buttons are inside the card
box at every size. Nothing is hidden, nothing is scaled, no `transform`.

### Short screens give up spacing, never content

Under `max-height: 800px` the header drops to 122px, the wordmark becomes
height-aware (`min(5.8vw, 8vh)` — a title sized only in vw has no idea it is on
a short screen), and the hero rhythm tightens. Content is untouched.

### A hit area that was never live

Chasing a phantom overflow found a real bug. `.hero__dots` carried
`margin-bottom: -16px` to absorb the dots' own padding while keeping a 44px
target — but `.hero__copy` clips its overflow, so those 16px were the BOTTOM
THIRD OF EVERY DOT'S HIT AREA: painted nowhere, clickable nowhere. The negative
margin is gone and the padding reduced to match, so the row costs the layout the
same 39px and the whole target is now live.

**The lesson:** `scrollHeight > clientHeight` was reporting "clipped" at
1920×1080, where there is obviously room. A measurement that says a thing is
broken where it cannot be broken is pointing at something else — here, a
negative margin. Chase the anomaly, not the symptom.

---

## §58 — iPanel as a workspace

A visual refinement pass over the existing iPanel. No routes, data, handlers or
components rewritten; the smallest set of components changed.

**iPanel no longer shows the global navigation.** `/panel` joins `/mockup` and
`/admin` in rendering no `TopNav`. It has its own toolbar with its own way home,
its own search and its own primary action — a second app-wide bar above that is
two headers stacked.

**The filter rail became a drawer.** It used to hold 264px of every session open
permanently for a control touched a few times a visit. It is now a 320px panel
that slides over the boards from the left with a scrim, opened by a Filter
button in the toolbar which shows a count while filters are active. All the
filtering logic is untouched — the same store, the same facets.

**The grid/list selector is gone**, per §14. The board wall is the only layout.
The other two renderers are LEFT IN PLACE rather than deleted, so restoring the
choice is a control, not a rewrite.

### A TypeScript trap worth recording

Replacing the view state with `const view: ViewKind = 'board'` broke the build:
TypeScript narrows a `const` to its literal initialiser **even when it is
explicitly annotated**, so `view === 'list'` became "no overlap" and the retained
branches turned into errors. `const [view] = useState<ViewKind>('board')` keeps
the declared type wide. **An annotation does not stop narrowing on a const.**

### Both stylesheets got their measurements appended, deliberately

`IPanel.css` already declared `.ip__countrow` and `.ip__count` twice from
earlier passes, and `ProductInfoPanel.css` declares `.pip` twice. A surgical
edit higher up would have been shadowed by the later rule. Each file now ends
with one clearly-marked section carrying the brief's values, where they win.

### Measured against the brief

Browser at 1440×900: no page scroll on either axis, boards 400px wide with
exactly three fully visible, rail scrolls horizontally only, count at 40px,
Present `#E8B832` at 50px, search capped at 490 (the `.ip__searchrow
.searchfield { flex: 1 1 auto }` above it grows past any width, so the cap had
to be written at that specificity with the grow turned off), Filter 54px,
Sort 54px. Also clean at 1280×720 and 1180×820 — three boards at both.

Detail drawer: 540×876 at top/right 12, `#081714`, radius 18, title 30px, sub
13px `#9BA7A2`, close 44px circular, preview 306px at radius 14, swatches 56px,
gold section labels, 4-column action grid at 92px, CTA 58px at radius 29.
Scrim `rgba(0,10,8,.45)` — the catalogue stays readable behind it.

Interactions verified: opening a second product updates the SAME drawer (one
`.pip` in the DOM, not two), Escape closes, the × closes, the rail's scroll
position survives opening a product, and the route stays `#/panel` throughout.

### Two gaps that are data, not layout

- **The material preview is a generated tile face, not a photograph.** §27 asks
  for the real texture; 218 of 219 products have no photo. The panel renders
  what exists and will show the real thing the moment one is uploaded.
- **"View in Room" is absent from the actions.** It was removed in §51 when the
  panorama was made unreachable at the user's instruction. Re-adding it would
  reopen the route that was deliberately closed.

---

## §59 — the detail drawer stops starving its own specifications

**The cause was not absolute positioning.** Nothing in the drawer was ever
absolutely positioned. `.pip__actions` — seven action cards plus the CTA, about
280px — was a fixed-height flex sibling BELOW `.pip__scrollarea`. It took its
height off the top of the column first, leaving the scroll region roughly 390px
for a 306px preview plus the whole specification grid. The specs were therefore
below the fold of a region too short to show them, which looks exactly like the
actions covering them.

Restructured to the brief:

    .pip            header / content / footer, height calc(100dvh - 24px)
    .pip__top       flex: 0 0 auto
    .pip__scrollarea flex: 1, min-height: 0, overflow-y: auto
       gallery -> PRODUCT DETAILS -> ACTIONS   (all in normal flow)
    .pip__foot      flex: 0 0 auto  -> Share / QR + PDF

ACTIONS moved INSIDE the scrolling content and the CTA moved OUT into its own
footer. Measured at 1440×900: specs end at 623, actions begin at 942, no
intersection; footer never overlaps the actions even scrolled to the bottom.
Also clean at 1280×720, where the preview gives up height first
(`clamp(230px, 28vh, 260px)`) so the specifications never get squeezed.

Specs are now a real grid — `1fr 1fr`, 24px column gap, rows at 32px, label
left, value right-aligned. Nothing positioned, nothing able to sit on anything.

**A lesson about the tooling, not the code:** the fix was written twice because
an apostrophe in a code comment ("the panel's own footer") terminated the bash
single-quoted `node -e` string and shredded the command. Nothing was written, so
nothing was lost — but prose inside a shell-quoted script is a liability.
Use the Edit tool for anything containing an apostrophe, a backtick or `${}`.

---

## §60 — the filter becomes a floating drawer

Same store, same facet values, same handlers, same reset. Only the UI layer
changed.

Fixed at left 20 / top 100 / bottom 20, 320px wide, capped at
`calc(100dvh - 120px)`, radius 18, `rgba(8, 23, 20, .96)` over a 14px blur. It
floats ABOVE the catalogue: measured, the boards do not move by a single pixel
when it opens. The scrim is `rgba(0, 8, 6, .25)` — a tint, not a blackout, so
the products stay readable while they are being narrowed.

Header / scrolling content / footer, so the reset button is always reachable and
the page never scrolls. Closes on the ×, on the scrim, and on Escape — the
Escape listener is bound only while the drawer is open, so it can never swallow
an Escape meant for the product drawer underneath.

**Finish is a real control now.** It was a `FacetBlock` accordion that showed
nothing until opened, sitting under a Surface row that was already visible —
which is why the section looked unfinished. It renders the same
`repository.facetValues('finish')` as compact pills, like Surface. No new
values, no new state.

Controls to the brief: Collection and Type at 46px, colour swatches 40px in a
3×2 grid with a gold ring when selected, Surface and Finish pills at 36px,
reset 44px at `calc(100% - 36px)`. The toolbar button turns gold while the
drawer is open and carries an 18px `#D8A72B` count badge when filters are set.

Verified end to end: 234 products, pick one pill, 54 products and a badge
reading 1; Clear all returns 234 and the badge disappears; the boards stay in
one horizontal row throughout; no page scrollbar at 1440×900 or 1280×720.

---

## §61 — iCollection as a workspace

`/collections` joins `/panel` and `/mockup` in rendering no `TopNav`. The
component is untouched and still renders everywhere else.

**Almost everything the brief describes already existed** — the toolbar, the
card rail, the tick indicator, the three filter rows, the detail drawer with its
hero, stats, sizes and three actions. This was a measurement pass, a layout
change and one real bug, not a rebuild. No new state, no duplicated data, no
second detail panel.

Measured at 1500×1050: Home 50px at radius 25, search 520px, Present gold at
50px, kicker `#8B78FF` (iCollection is the purple studio and this is the one
line that names the module), count 32px, sort 245×44, cards 305×400 at radius
18 with a `#D8A72B` ring when selected, 11 ticks, filter pills 40px.

### Two layout changes

**The page no longer scrolls.** `.cols__main` is a fixed column now; the
products block below the filters is `flex: 1; min-height: 0; overflow-y: auto`,
so the grid is reached by scrolling that region rather than the page. Cards
shrink from 400px to a 316px floor via `clamp(316px, 42vh, 400px)`, which keeps
1280×720 clean.

**The detail drawer floats.** It was a flex sibling, so selecting a collection
narrowed the card rail every time. It is `position: fixed` at right 20 / top
140 / bottom 20 now — which is why the reference shows the fourth card
continuing underneath it. Measured: eight cards run behind the panel.

### The bug the screenshot exposed

`.cdrw__stats` sized its columns to their content — 139 + 72 + 122 + 117 =
450px inside a 388px panel — so "FINISHES" ran 100px past the drawer and the
scroll area clipped it. `overflow-x: hidden` was hiding the symptom, not
preventing it. Now `repeat(4, minmax(0, 1fr))` with `min-width: 0` on the
items, which is the declaration that actually lets a grid item shrink below the
width of its own text. Four equal 89px columns, nothing beyond the panel edge.

### Verified

Selecting a collection updates the SAME drawer (one `.cdrw` in the DOM), the
gold ring follows, product filters still filter (17 → 12), search still narrows
(11 → 1 → 11), and the three drawer actions are intact.

**One dead end worth knowing:** the drawer's "See in room" navigates to
`/mockup?product=…`. The route is valid, but the gallery stopped reading
`?product=` in §51 when room entry was disabled, so the material is silently
ignored. Fixing it means reopening the flow that was deliberately closed —
flagged, not changed.

---

## §62 — the half card was mine

§61 made the detail drawer `position: fixed` and I justified it by reading the
reference as showing the fourth card intentionally running underneath. It was
not intentional. Floating the panel left the cards at full width and simply
dropped the panel on top of the fourth one.

**Back to two columns.** `.cdrw` is a flex sibling again at `flex: 0 0 380px`,
`.cols__body` has a 16px gap, and the rail lives entirely in the main column.

**The card width is a fraction of the row, not a number.** A fixed 305px could
not know the row loses 396px the moment a collection is selected. Now
`calc((100% - 54px) / 4)` — four cards and three 18px gaps dividing whatever
width the row actually has — stepping down to 3, 2 and 1 card at 1400, 1040 and
720px so a narrow window shows fewer WHOLE cards rather than a fraction of one.

Measured at 1536×1024: rail 32→1088, four cards of 251px, gaps 18/18/18, the
fourth ending at exactly 1088 with zero slack, the fifth beginning outside as
the scroll affordance, drawer at 1136. Also 4 complete at 1920×1080 (347px),
3 at 1366×768, 2 at 1024×800 — **zero partial cards at every size**, all above
the 230px floor.

### A gap and a width that disagreed

The rail still had `gap: 20px` from §61 while the card width assumed 18. Six
pixels of disagreement put the fourth card past the rail edge — the same class
of bug as the original, just smaller. Both numbers are 18 now.

### And the stats were upside down

§61 added `.cdrw__stats dt { font-size: 22px; color: gold }` — but `dt` is the
LABEL and `dd` is the number. It rendered "PRODUCTS SIZES COLOURS FINISHES" at
22px gold across 87px columns, overlapping into each other, with the numbers at
9px grey underneath. The file already had correct rules at line 498 using
`column-reverse`; my block was overriding them with the roles swapped. Deleted,
rather than patched over.

**The theme of this section:** three separate defects, all introduced by the
previous section, all found by measuring rather than by looking. Writing an
override block at the end of a file wins the cascade — including against rules
that were already right.

### Environment note

The dev servers had stopped. Both restarted from `.claude/launch.json`; with the
backend down the app serves its offline snapshot, which is why the collection
count read 6 instead of 11 until `hybrid-backend` was running again.

---

## §63 — the second video, and an iPad touch audit

### The video does not cover what it was assumed to cover

`Sample Video hybrid.mp4` (7:12, 848×480) is a **different recording** from the
one behind REFERENCE.md §1–§7 — a showroom wall display rather than an iPad —
and **every second of it is Decode Corner**. 108 frames were sampled at 4-second
intervals and read as contact sheets; the sheets covering 0:00–0:36, 0:36–1:12,
1:48–2:24, 3:36–4:12, 5:24–6:00 and 6:36–7:12 are all the same module. iPanel,
iCollection, iMockup, iShelf, iMerchandise and iMeta never appear.

So there is no backlog of missing iPanel or iCollection features to take from
it. Full extraction written up as REFERENCE.md §8, including the Type/Color
filter vocabularies, the chosen-materials list, the IVA QR panel and the ~2
minute render wait.

**Our Decode Corner already implements everything shown**, and the material
shelf goes further: the reference offers Type and Color as dropdowns, ours
offers the same two facets as chips with live counts, so a filter that would
return nothing is never presented. The real gap is a rendering service and
photography, not features.

### The iPad audit, which found real defects

Measured every interactive control on ten screens at 1180×820. **198 of 713 were
under a 44px touch target.** Now 10.

| screen | before | after |
|---|---|---|
| Home | 7 | 0 |
| iPanel | 11 | 9 (all brief-specified) |
| iCollection | 36 | 0 |
| iShelf | 21 | 0 |
| Decode Corner | 3 | 1 (text link) |
| Material shelf | 120 | 0 |

**The worst was invisible in every screenshot.** iShelf's catalogue actions —
open, download, add to share — were revealed by `.book:hover`. An iPad has no
hover. Three controls per catalogue, 26×26, effectively unreachable by finger
and unlabelled for a screen reader besides. They are now always present under
`(hover: none), (pointer: coarse)`, 44px, and carry real `aria-label`s naming
the catalogue.

**The most repeated was the favourite heart at 38×38** — 138 of them on the
material shelf alone. Now 44.

### Growing a target without moving anything

`.ccard__go` (34px) and `.hero__dot` were sizes the briefs specified, and the
layouts around them have been measured repeatedly. Both keep their visual size
and gain a 44px `::after` overlay instead: the finger gets its target, the
layout does not shift, and nothing already verified needs re-measuring.

### What is deliberately still under 44

`frail__x` at 32px and `fword` at 36px are the iPanel filter brief's own stated
sizes (§6 and §11). `frail__clear` and `deco__seclink` are inline text links,
not buttons. Raising these would contradict an explicit instruction, so they are
flagged rather than changed.

---

## §64 — the iPad recording, and the first two gaps closed

`Hybrid sample screen record ipad.mp4` (8:24, 832×576) is a **direct recording
of the real app on an iPad** — no room, no glare, every label readable. 126
frames at 4-second intervals, 14 contact sheets, all reviewed. It is now the
project's most authoritative reference and is written up in full as
REFERENCE.md §9.

### What it showed that we do not have

1. **SpiderGrid** — a cascading attribute explorer, reached from a web icon in
   the global bar. **Built this session.**
2. **NEW TILE and AI SEARCH toggles** on iPanel. **Built this session.**
3. **Sign in with Apple / Google** — the real app runs the Google account
   chooser. We have email + password only.
4. **iBook, The Brand Story** — certifications, 30th anniversary, outlet counts,
   and Art / Classic / Elite Edition boards.
5. **A tile-laying planner** — size list, VERTICLE / HORIZANTAL / TILE ROTATE,
   Add More Tiles, grout-colour swatches, Random / Render, and a grid canvas
   that fills with the chosen tile.
6. **COMPANY | SHOWROOM mode toggle**, which changes the toolbar itself.
7. **Account menu**: Smart Report · Manage Storage · All Data Sync ·
   Delete Account.
8. **iPanel's room strip** — Random, Showroom, Bathroom, Bedroom, Kitchen,
   Lobby, Reception, Restaurant, Swimming Pool, Outdoor, Download.
9. **A named preload screen** — "Preparing decodecorner moodboard…".

### SpiderGrid

`/spidergrid`, no top nav — it carries its own bar. Three columns: roots →
values → narrow by a second attribute. Driven entirely by
`repository.facetValues()` and `repository.filter()`, so it cannot promise a
combination the catalogue cannot show.

**Two places it goes past the reference, for one reason.** The reference's third
column is an empty search box, which tells a salesperson nothing. Here every
pill carries its count, and a value with nothing behind it is never offered —
standing at this screen with a client, "how much do you have in that" is the
question being answered.

The handover is the point: verified, "Open 7 products in iPanel" lands on
`#/panel` showing 7 with a filter badge of 1, and the column-two magnifier
shortcut ("Beige 30") lands showing 30.

### The two toggles

Measured: 234 → NEW TILE → 24 → 234. AI SEARCH applies `is-ai`, opens the AI
sheet, and **keeps the animated edge after the sheet closes**, because the mode
is still armed.

**"New" needed defining and the old code was lying.** `isNew = index < 2` marked
the first two rows of whatever list was on screen. The catalogue carries no date
on a product, so NEW TILE is now the most recent `NEW_COUNT` (24) entries in
catalogue order — deterministic, from real data, and stated in a comment. A real
badge wants a date column on `products` and an admin control; that is flagged,
not faked.

The AI edge is a gradient in a `::before` behind the field, so the input keeps
its own background and the border can travel without repainting it. It stops
moving under `prefers-reduced-motion`.

### Environment

The dev servers stopped twice mid-session. With the backend down the app serves
its offline snapshot — 111 products across 6 collections instead of 234 across
11 — which is worth recognising before treating a count as a bug.

---

## §65 — the laying planner, and iPanel's boards become products

### The laying planner (`/laying`)

Panel size on the left, how to lay it in the middle, the wall taking everything
that is left. Random shuffles the tiles across the cells; Render lays them in
order; fifteen grout colours; Tile rotate turns every other piece.

**The grid is real millimetres.** A 3.6m × 2.4m elevation divided by the chosen
panel: 200×1200 gives 18 × 2 pieces, 600×600 gives 6 × 4 — measured, and the
grid's aspect ratio is the true one for that many pieces at that size. A client
asking "how will that look on my wall" is asking how many pieces they will see
and how often the pattern repeats; a lattice that ignored the size would answer
neither.

Tiles come from `MaterialLibrary`, the same shelf every other module picks from,
so a tile cannot exist here and nowhere else.

### iPanel's wall is per-product now

`ProductBoard` replaces `CatalogueBoard` on iPanel, matching the iPad recording:
a white sheet with the VARMORA masthead, the product name, its surface, its
size / thickness / finish, the tile filling everything below, four bolts, and a
selection checkbox with a 44px target.

`CatalogueBoard` is **left in the tree, not deleted** — it is the correct drawing
of the OTHER reference (the wall-display footage) and iCollection may yet want
it.

The reference prints "RANDOM 5" in the spec line — how many faces exist in the
run. Our catalogue does not record that, so the line shows FINISH instead: a
real field rather than an invented number.

### What a selection is for

The reference puts a room strip under the boards that drops picked tiles into a
Bathroom, Kitchen or Lobby. **That destination is the room view which was
deliberately closed in §51**, so rather than a row of buttons leading nowhere,
picking tiles raises a bar offering the two things the app can actually do:
*Lay them on a wall* (hands the ids to the planner) and *Add to share*.

Verified end to end: three same-size boards selected → "3 selected" → the
planner opens on that size with exactly those three tiles and a 24-cell wall.

### A familiar bug, caught in verification

The handoff first arrived showing 4 tiles for a 3-tile selection. An effect on
`[size]` filtered `picked` down to the tiles made at the new size — and it ran
in the same commit as the handoff effect while closing over the PREVIOUS size,
so it filtered the three incoming tiles against the size they were replacing and
emptied the wall, which then fell back to the pool.

`inWall` is derived at render now instead of synchronised by an effect. **Third
time this project has been bitten by an effect writing state that something else
also writes** — DEFECT 33 on iCollection's drawer, the §62 stats override, and
this. Derive it if you can.

### Worth knowing

The wall went from 11 collection boards to **234 product boards** — 5382 DOM
nodes, 29MB heap, which is fine, but **52,876px of horizontal scroll**. The
reference has the same flat rail with 39 products; ours is six times the
catalogue. The filters ARE the navigation (drawer, search, SpiderGrid, NEW TILE)
and the count is always on screen, but a flat rail at this depth is a lot of
swiping and may want a cap or a jump control.

### Not built, with reasons

- **COMPANY | SHOWROOM** — the COMPANY half is the brand infographic and iBook,
  neither of which exists. A toggle to an empty mode is worse than no toggle;
  it should land WITH iBook.
- **The named preload screen** — the app boots instantly from a bundled
  snapshot. The reference's splash exists because their app genuinely fetches
  first; ours would be an artificial delay added to a fast app.

---

## §66 — one header, everywhere

### The global bar belongs to Home

`TopNav` renders on `/` and nowhere else. It used to be an EXCLUSION list that
grew a route at a time — `/admin`, then `/mockup`, then `/panel`, then
`/collections`, then `/spidergrid`, then `/laying` — which is precisely how
iShelf ended up wearing a bar that iPanel did not. Stated as an inclusion
instead, the modules cannot drift apart again.

Every module carries a `ModuleHeader` with its own title, search and way back,
so nothing is lost: verified, all ten module routes have a back control and none
has the bar. Home keeps it, with all eight buttons.

### The header was defined three times

The workspace treatment lived twice — once under `.ip`, once under `.cols` —
with the sizes written out and the kicker colour HARDCODED green in one and
purple in the other. Both copies deleted; the treatment is now stated once in
`ModuleHeader.css` and the colour comes from `--studio`, which the shell already
sets from the route. Each module gets its own hue without a line of its own.

Measured across six modules — identical in every dimension, differing only by
hue: title 24px, kicker 13px, back 50px at radius 25, Present 50px in gold.

| | kicker + rule |
|---|---|
| iPanel | `#42C88A` |
| iCollection | `#8B78FF` |
| iShelf | `#5EA7FF` |
| iMerchandise | `#EF6C8E` |
| Decode Corner | `#5FCF91` |
| iMeta | `#72B7FF` |

### And the hairline under it was defined three times

`.mhead__titles::after` existed in `app.css`, in `ModuleHeader.css`, and again
in my own appended block. **The `app.css` copy loaded last and won**, so every
module wore a 34×1px GOLD gradient and the studio colour never showed at all —
which is why the accent bar had looked the same on every screen. One rule now,
42×2px in `var(--studio)`, keeping the draw-in animation.

### iShelf's card controls

They were already hover-revealed. My §63 iPad fix pinned them open under
`@media (hover: none), (pointer: coarse)` — and **a Windows laptop with a
touchscreen reports a coarse pointer while still having a mouse**, so the
broader query put a control bar on all twelve cards at once on a machine that
hovers perfectly well.

Narrowed to `(hover: none)` alone. Verified with a real pointer: hovering one
card shows its three actions at 44px, and exactly **1 of 12** cards is showing
them. A device that genuinely cannot hover still gets them permanently, because
there they would otherwise be unreachable.

**The lesson:** `pointer: coarse` is not a synonym for "touch device". Ask
whether the device can HOVER, because that is the actual question.

---

## §67 — iMockup becomes a television

The gallery was a full-bleed horizontal scroller: every room exactly one
viewport wide, swiped one at a time. That made a room easy to look at and every
OTHER room invisible — you could not see what you were choosing between, which
is the one thing a salesperson standing beside a client needs.

It is now a hero and a deck. One room fills the screen; the rest wait along the
bottom and read like choosing content on a television.

### The layer that matters

`.mkg__stage` holds the room and **nothing else**, in its own stacking context
at `z-index: 0`, with every control above it. The scene can become a WebGL
canvas, a video or a Unity view without a single control moving — which is the
whole reason it is a separate layer rather than a background on the page.

The hero is keyed on the room id, so React swaps the element and CSS
cross-fades it (`opacity` plus a 1.035 → 1 settle over 500ms) rather than
mutating one node in place.

### Measured at 1180×820

Glass top bar 88px: back, `1 / 5`, a 520×52 search, filter, account — every
control 52px. Title at the lower left with a 46px gold rule above it,
`clamp(34px, 4.2vw, 54px)` display serif, metadata in tracked caps. Deck of
five cards at 191×119; the selected one scales to 1.08 with a gold edge and a
soft bloom. Two 52px step buttons, five progress bars beneath.

Verified: tapping card 4 moves the counter to `4 / 5`, swaps the hero and
retitles it; next/prev step and disable at the ends; a progress bar selects;
the deck scrolls the selection toward centre. Filter still narrows to `1 / 1`
and clears back to `1 / 5`; search still works. No page scroll at 1180×820,
1366×1024 or 1024×768.

### Two gradients, not a wash

The veil darkens the top 30% for the glass bar and the bottom 52% for the title
and deck, and leaves the middle of the room — the part worth looking at —
completely alone. A single overlay would have dimmed the photograph to buy
contrast it only needed at the edges.

### The rail

Kept and restyled rather than replaced: one translucent pill, icons with their
names beneath, and the studio you are in lit in gold with a bloom instead of a
ring — a hard edge inside a pill that already has one is the difference between
premium and busy.

Its items are the real modules. The brief's example list (Surfaces, Gallery,
Guide) would have meant three buttons leading nowhere, and a control that looks
live and is not has cost this project a defect report every time.

Widened from 72px to 80px because **iMerchandise and Decode Corner truncated** —
a row of ellipses being exactly the clutter the rail exists to avoid. Below
780px of height the labels go and the icons stay.

### Note

The deck does not overflow at 1180 wide because there are only five rooms and
five cards fit. That is the catalogue being honest, not the layout failing; at
1024 it does overflow and scrolls.

---

## §68 — the rail stops standing on the deck

### The collision

`.srail` was `top: 50%` with a -50% translate — centred on the VIEWPORT, which
knows nothing about the deck. Eight studios with labels stand 516px tall, so at
1180×820 it ran from y152 to y668 while the deck began at y611: its last two
items sat on the first room card. Measured, not eyeballed.

It is bounded by the band between the top bar and the deck now, scrolls inside
itself if the studios ever outgrow it, and the band is two custom properties on
`.mkg` so moving the deck moves the rail with it.

**The first pass at those numbers was still wrong**, by 7px at the bottom and 2
at the top — the rail ended at 568 against a deck starting at 561, and the band
began at 86 against a top bar ending at 88. Close is a collision. The values are
now measured from the real boxes at each breakpoint.

**And the title had its own fixed `bottom`**, which is why it still sat on the
deck at 1366×1024 after the rail was fixed. It reads `calc(var(--deck-band) +
18px)` now — one source for where the deck begins, so the two cannot drift.

Verified at four iPad landscape sizes — 1366×1024, 1180×820, 1112×834,
1024×768 — every pairing of rail / title / deck / top bar / dots tested for
intersection: **zero collisions, all eight studios visible, no page scroll.**

### The pagination pills

Rebuilt to the reference: 44px dark pills at `rgba(255,255,255,.22)`, the active
one 56px in `#E8B94A`, 5px tall, 4px apart, sitting on the darkened foot of the
picture rather than on a bar of their own. Width and colour both transition over
340ms.

### Motion

- **A bubble under the finger** on every rail item — a radial gold gradient in a
  `::before` that grows from .6 to 1 and fades in on hover. It lights the
  CONTROL rather than moving it, because nudging one item in a 480px column
  makes the whole rail look loose.
- **The active studio breathes** on a 4.5s cycle, so the eye finds where it is
  without a hard ring.
- **Cards rise 4px to meet the pointer** and carry a gold glow from below; the
  selected one breathes on a 5s cycle like a lit channel.
- Press states scale down — 0.94 on the rail, 0.95 on a card, 0.92 on the step
  buttons — so touch is acknowledged on a device with no hover at all.
- All of it stops under `prefers-reduced-motion`, colour kept, travel dropped.

### One gold, defined once

`#E8B94A` now carries the active rail item, the selected card edge and glow, the
title rule, the active top-bar button and the active pill.

### The console

Eight `ERR_CONNECTION_REFUSED` entries were the backend being down again, not a
defect: restarted, `/api/catalogue` returns 200, and the live network log shows
catalogue, auth, designs and favourites all at 200. **The console buffer keeps
stale entries after the cause is fixed** — check the network log before treating
a red line as current.

---

## §69 — the films get the same shelf

### One module, one metaphor

The Videos tab was a plain horizontal `Rail` while Catalogues stood on wooden
planks. In a module whose own plinth reads **"iShelf — PDF & Video"**, the two
halves cannot belong to different applications.

Videos now render through the same `.bookcase` and the same `.book` parts, so
the ledge is the one repeating gradient already drawn on the container and runs
unbroken beneath a row of films exactly as it does under covers — including
across the column gaps, which a per-card border could never do.

Only the geometry differs, because a film is landscape and a book portrait:
`--cover-h: 148px`, columns at `minmax(236px, 1fr)`, a 10px radius and no spine.

**The frame height cannot be an `aspect-ratio`.** The plank is a repeating
gradient at a FIXED row pitch; an aspect ratio would move the ledge with the
column width and stop it lining up between rows. Measured: 263px wide against
132 gave 1.99:1, so the pitch went to 148 for 1.76:1. `object-fit` keeps the
still itself undistorted whatever the frame does.

Everything else is inherited rather than rewritten — the hover-revealed
controls, the lift, the label under the plank. Added on top: a play disc that
grows and turns gold under the pointer, a duration badge, and a blue **FILM**
badge where a catalogue carries **PDF**.

`Rail` and `MoreButton` are no longer imported by this screen.

### The console, item by item

- **Both React Router future-flag warnings** — real, and now opted into:
  `future={{ v7_startTransition: true, v7_relativeSplatPath: true }}` on
  `HashRouter`. `v7_relativeSplatPath` matters here because the app has several
  splat routes (`/admin/*`, `/mockup/*`). Verified by sequence, not by absence:
  a logged marker was pushed, three navigations run, and the three page loads
  after it produced no warning at all. **The console buffer is cumulative — the
  old warnings stay in it, so order is the only proof.**
- **`apple-mobile-web-app-capable` deprecated** — the standard
  `mobile-web-app-capable` is now first, with the apple- prefix kept beneath it
  because older iPadOS still reads that one.
- **`content.js:7374 Uncaught (in promise)`** — **not this app.** `content.js`
  is a browser-extension content script; it appears on every page in that
  browser and there is nothing in Tile Theory to fix. Reproduce in a private window
  with extensions off and it goes.

### A self-inflicted 500

Two transient `500 Internal Server Error` entries in the buffer were mine: I put
a JSX comment directly inside `return (` above `<HashRouter>`, which gave the
return two root children and broke the module until it was moved above the
`return`. Vite reported it as an HMR failure rather than a syntax error, which
is a slower way to find out.

---

## §70 — the laying planner, rebuilt to the frame

Re-extracted the recording at 7:56 and rebuilt the screen against it rather than
against memory. The first version had the right parts in the wrong clothes.

### What changed

- **The header bar is gone.** The reference has no title and no wall count —
  just a back arrow at the top of the size column.
- **Sizes are a scrolling column of pills**, the chosen one SOLID WHITE with
  dark text. That is the whole reason the reference reads across a showroom.
  The per-size product counts went with the header; the reference shows none.
- **Two near-black rails on a lighter stage.** The page was uniformly dark
  before, so the columns did not separate.
- **The canvas is graph paper**, not a dark plate: `#E4E4E4` cells with the
  grout showing through a 1px gap, so it reads as a plan before a single tile
  is on it — which is exactly how the reference opens.
- **Grout is two rows of swatches** with an empty ring for no grout at all and
  a spectrum disc that opens the real platform colour picker, so a grout the
  client names can be shown rather than approximated from six chips.
- Random and Render are dark pills with the reference's sun and arrow;
  **Add More Tiles** is the one gold thing in the controls.

### The lattice, twice wrong before it was right

The reference draws ~16 × 11 for both 600x600 and 600x1200, so its cell count
does not come from the panel size. Mine did, and a 3.6m wall in 200×1200 asked
for 18 columns of slivers.

**First fix**: fix the columns at 16 and solve for rows. A 200×1200 laid flat
then wanted 64 rows of 6:1 slivers — physically correct, visually useless.

**Second fix**: solve BOTH axes for a canvas of a constant shape and roughly
constant cell count, with each cell keeping the panel's true proportion:

    cols / rows = 1.5 ÷ (cellW / cellH)      cols × rows ≈ 176

Measured across all seven sizes: canvas aspect stays 1.42–1.56 and cells
165–189, with 600×600 landing on exactly **16 × 11** — the reference's own
lattice — and 200×1200 on 7 × 26.

### A grid with a ratio and no width is 8 pixels wide

`aspect-ratio` plus `max-width/max-height` collapsed the wall to **8 × 5px**:
the cells have no intrinsic size, so there was nothing for the ratio to work
from. Container query units fit it exactly, with no JavaScript measuring
anything:

    width:  min(100cqw, calc(100cqh * var(--a)))
    height: min(100cqh, calc(100cqw / var(--a)))

where `--a` is the wall's aspect passed inline as a number. Verified: the wall
fills an axis and fits inside its stage at 1180×820, 1366×1024 and 1024×768.

### Kept correct rather than copied

The reference labels these **VERTICLE** and **HORIZANTAL**. Spelled properly
here — a typo in a client-facing showroom app is a defect, not a detail worth
reproducing. Say the word if literal parity matters more.

Our catalogue has seven panel sizes; the reference lists thirteen. That is data,
not layout — the column renders whatever `facetValues('size')` returns.

---

## §71 — the room strip, and the account menu

iBook was dropped at the owner's request, so the two remaining features the iPad
recording actually shows and this app can honestly support were built instead:
**iPanel's room strip** (§64 gap 8) and the **account menu** (§64 gap 7).

### The room strip

The rail along the foot of iPanel, as the reference has it: Random, one item per
room category, and Download at the end, line icons over small labels.

Tapping one raises an **overlay**, not a route — the wall keeps its scroll
position and the client keeps looking at the boards. The picked tiles are laid
into the room by `dressWith`: the **floor takes the first pick**, because that is
the surface the question was asked about and the largest area of the picture;
walls follow; fewer tiles than surfaces cycles, so one tile picked means that
tile everywhere. A surface the picks cannot fill keeps its prepared material
rather than emptying.

**It is not the room view.** `interactive={false}`, no panorama, nothing that
moves under a finger — the pannable 360° room was closed deliberately and a
still that cannot be knocked out of position is the better thing to hold up
anyway.

Download tries a **PNG** and falls back to writing the **SVG** when the canvas is
tainted. That is a real case, not a theoretical one: product photographs come
from the API and the storage CORS policy still has not been applied. Measured on
the live catalogue it takes the PNG path, because every face is currently a
generated data URI. The rail's own Download opens a room and exports in the same
tap rather than sitting there disabled.

Categories come from `roomCategories()`, so ours reads Random · Living Room ·
Kitchen · Bedroom · Restaurant · Commercial where the reference shows eleven.
That is the room catalogue, not this control.

`defaultAssignments` moved out of `screens/IMockup.tsx` into `data/rooms.ts`. A
component reaching into a SCREEN for it is how a second copy gets written.

### Two measured geometry bugs in the still

**The dialog had a ceiling but no height.** With `max-height: 92vh` alone the
body sized to its content and the render — a flex child with `min-height: 0` —
collapsed to **110px** on a 746px viewport. The room is why the dialog exists, so
the dialog claims `height: min(92vh, 860px)` and the room takes what the head,
the tile row and the foot leave. Stage went 110 → 548px.

**The room was squashed to 0.65 of its width.** I had copied iMockup's card crop
— a flat `width: 200%` — onto a full-size stage. The renderer draws
`preserveAspectRatio="none"`, so measured at 1072×548 that scaled x by .297
against y by .455, turning a tiled floor into a comb of stripes. Sizing the crop
off the stage's HEIGHT fixes it at every shape with no JavaScript:

    height: 100cqh;  width: calc(100cqh * 6);   /* the strip's own 6:1 */

Measured squash: **1.000**, at 1180×820 and at 1024×768. iMockup's cards keep the
flat percentage — at thumbnail size the distortion is invisible, and this is the
view where it is not.

**And centring framed the seam.** The viewBox is 7200 wide because the 3600-unit
room is drawn TWICE so panning wraps without a join. `translateX(-50%)`
therefore centred the window on the join between the two copies, which is why
the first render showed a blank wall. The room's own middle is a quarter along —
`translateX(-150cqh)` — which lands on a corner with the feature wall to one
side. Measured visible range 623–2977 of the room's 0–3600.

### The account menu

Smart Report · Manage Storage · All Data Sync · My account & security · Admin
portal, then Sign out, then **Delete account** in red — the reference's own
order.

- **All Data Sync** is a real pull: `refreshCatalogue()` then `refreshMe()`,
  whose announce is what the favourites and design stores listen to in order to
  reconcile. Verified: "Synced — 234 products, 11 collections".
- **Smart Report** counts live from the repository, so it cannot flatter the
  app. It reports what is MISSING as well as what exists — verified showing
  "234 of 234 products have no photograph".
- **Manage Storage** reads `localStorage` itself rather than a hand-kept key
  list. Verified: 494 B across 4 items, correctly labelled. It does not offer to
  delete boards or favourites — those are the owner's work, and a board is
  deleted beside the board.
- **Delete account**: new `DELETE /api/auth/me`, guarded three ways — the
  current password, the last-administrator rule, and every session revoked
  before the row goes. Four tests; suite now **156 passing**.

### A pre-existing bug this uncovered

`api()` treated EVERY 401 as a lapsed session and dropped the token. But
`/change-password` also answers 401 — for a mistyped CURRENT password — so
fumbling that password signed the owner out of the iPad in their hand. The new
delete endpoint would have done the same.

Fixed with `passwordInBody: true` on the two endpoints that verify a password
submitted in the body. Verified end to end against the live account: a wrong
password now returns "That password is not correct.", the token is kept, and the
sheet stays on the step instead of dumping the owner at the sign-in form.

### Where the §64 gap list now stands

1. SpiderGrid — **built** (§64)
2. NEW TILE / AI SEARCH — **built** (§64)
3. Sign in with Apple / Google — needs OAuth credentials, and reverses the
   earlier decision to keep Tile Theory's own auth with Resend only
4. iBook, The Brand Story — **dropped at the owner's request**
5. The tile-laying planner — **built** (§65, redrawn to the frame in §70)
6. COMPANY | SHOWROOM toggle — the COMPANY half was iBook, which is now gone,
   so this toggle has nothing left to toggle to
7. Account menu — **built** (§71)
8. iPanel's room strip — **built** (§71)
9. A named preload screen — still declined: the app boots from a bundled
   snapshot, so this would be an invented delay

The only thing left in the recording that Tile Theory does not do is **3**, and it
needs credentials from the owner before a line of it can be written.

---

## §72 — saved rooms: the last dead endpoint, finished and wired

### The audit first, because §18's table is out of date

§18 listed ~28 live-but-unused endpoints. Re-derived from source rather than
trusted: **63 router routes plus 12 mounted on the app**, each grepped against
the frontend. Almost everything on that old list has since been wired — the
admin portal covers collections, catalogues, videos, rooms, panels and users;
`AdminCatalogue.tsx` reaches them generically as `/api/admin/${kind}`, which is
why a literal grep for `admin/catalogues` finds nothing and the endpoint is used
all the same.

**One surface was still genuinely dead: saved rooms.** Four endpoints, a table,
repo functions, and zero references anywhere in the frontend.

### Finishing the backend

Two real gaps, not just missing UI:

**Nothing validated the inside of `assignments`.** The column is JSON, so the
database enforces nothing within it: `roomId` has a foreign key, but a surface
id or a product id in the payload was only ever a string. An arrangement could
name a surface the room does not have, or a product deleted since — and it would
come back months later as a room that dresses itself wrong with nothing to
explain why. `checkAssignments` now verifies every key against the room's own
surfaces and every value against the catalogue, both against the same in-memory
snapshot every other read is served from.

**No round-trip cover.** The only assertion was that anonymous callers get a
401. Five tests now cover save → list → upsert-in-place → delete → 404, plus the
two validation refusals. Suite: **156 → 161**.

Deliberately NOT changed: `listSavedRooms` is not scoped to a user. `designs` is
not either, and that is the model — one showroom's staff share the owner's work.
Scoping one and not the other would be the inconsistency.

### Wiring it

`store/useSavedRoomsStore.ts`, the same local-first shape as favourites and
designs: localStorage is the working store and never waits on the network; a
signed-in owner has the list reconciled on sign-in.

**The id is minted on the iPad, not by the server** — that is what makes an
offline save safe, because the same room pushed later is an upsert on an id the
server has never seen rather than a second copy. On reconciliation the newer
`updatedAt` wins per id, so an afternoon offline is not overwritten by a stale
row and does not overwrite a colleague's later edit.

`clean()` strips nulls before pushing: the server takes `{surfaceId: productId}`
with no nulls in it, and an undressed surface is one the arrangement does not
mention. Sending the nulls straight through would have been a 400 the owner
would read as "could not save" with nothing to act on.

**The UI is the room preview**, which is where a room is dressed. "Keep this
room" saves it, kept arrangements appear as pills above the foot, tapping one
re-dresses the room in place and the × removes it here and on the server.

**A name nobody types.** The tiles are the description of an arrangement, so it
is saved as "Salina White · Vela White". An empty prompt in front of a client is
a prompt that gets dismissed.

**Derived, not synchronised** — `opened` is only honoured while it belongs to
the room on screen. An effect clearing it on room change would run a frame late
and show one room wearing another room's materials. Verified: switching from a
kept Kitchen arrangement to Garden Living Room shows no kept row and different
faces.

### Verified end to end, against the live server

- Keep → `PUT /api/saved-rooms/sr-…` **200**, validation passing on all three
  surfaces.
- **localStorage wiped, page reloaded → the arrangement came back from the
  server.** That is the only proof that matters here.
- Reopening applies it: measured face hashes go from three distinct materials
  to `p-1` on floor and counter with `p-3` on the splash — exactly the saved
  assignments, and exactly what `dressWith` should produce (floor takes the
  first pick, the rest cycle).
- Delete → gone locally and `GET /api/saved-rooms` returns `[]`.
- Layout at 1180×820 with the kept row present: stage 1072×494, squash 1.000,
  foot inside, no page scroll.

The test arrangement was removed afterwards — that is the owner's real database,
not a fixture.

### Still dead, and NOT touched

`RoomView` in `screens/IMockup.tsx` — roughly 450 lines — is exported, imported
by nothing, and routed by nothing: `App.tsx` has `/mockup` but no `/mockup/:id`,
so the `navigate('/mockup/' + r.id)` inside it lands on the catch-all redirect
to Home. It is the pannable room view the owner deliberately closed, so deleting
it is their call, not a tidy-up to slip into this pass.

---

## §73 — the console, and the last three unwired endpoints

### The console, sorted into what is ours

Of everything reported, **two were Tile Theory's and both are fixed**:

**1. The 360° panorama was CORS-blocked.** `GET /assets/pano/…/full` 302-redirects
to the R2 bucket, which sends no `Access-Control-Allow-Origin`. A plain `<img>`
does not care, which is why product photography always worked and only iMeta
broke — into a black sphere with nothing but a console line to say why.

The proxy path (`?proxy=1`, serving the bytes from the API's own origin) already
existed and had been written for exactly this. **The frontend simply never asked
for it.** Added `corsSafeAssetUrl()` and pointed the five call sites that READ
pixels rather than merely show them:

- `PanoSphere` texture — a WebGL texture must be CORS-clean
- `PanoSphere` mask — sampled with `getImageData`
- `RoomPanorama` panorama and mask — rasterised by the room download
- `productTextureUrl` — pattern fills, which the same export rasterises

Plain `<img>` sites keep the redirect: they work, and proxying them would push
every tile photograph through Node for nothing. Measured after the change:
`?proxy=1` → **200**, the panorama renders as a real photograph, and a plain
`<img>` on the redirect still loads. Configuring CORS on the bucket remains the
better answer and makes the proxy unnecessary — but the app no longer depends on
a bucket setting to render its own rooms.

**2. "A form field element should have an id or name attribute" ×19.** Real, and
about autofill rather than accessibility — the checkboxes already carried
`aria-label`. Named the product selection checkboxes, both searches, the sort
select, the grout colour input, the asset file input and the three password
fields. Measured: **367 fields across 13 routes, 0 unnamed.**

**Neither of the other two is Tile Theory.** `content.js:7374 … code: 403` is the
Monica browser extension — its `monica-content-root` div is visible in the
Elements panel of the screenshot. `VM557/VM558 … reading 'startTime'` at
`et.reportAllChanges` is DevTools' OWN Web Vitals instrumentation (note
`window.devToolsReportSoftNavs`), injected into the page by the Performance
panel. Both appear on every site in that browser and there is nothing in this
codebase to change.

Verified by hooking `console.error`, `error` and `unhandledrejection` FORWARD
and then sweeping 13 routes: **zero errors from the app.** The console buffer is
cumulative, so counting forward is the only honest measure.

### The wiring audit

Re-derived rather than trusted: **75 routes** enumerated from source, each
grepped against the frontend and the read-only ones fired against the running
server. Three write routes had no caller at all:

- `PATCH /api/admin/rooms/:id`
- `PUT /api/admin/rooms/:roomId/surfaces/:surfaceId/default`
- `PATCH /api/admin/panels/:id`

Both admin screens could attach a photograph and do nothing else, so **renaming a
room meant editing the database by hand**, and the single highest-leverage
setting in the app — what a surface wears when a room opens, which is the first
thing a client ever sees — had no control anywhere.

Now wired through one shared `MetaEditor` (rooms: name, category, story,
horizon; panels: name, category, size, story) and a `SurfaceDefault` picker whose
options come from `materialsForSurface(kind)`, so an admin cannot set a default
iMockup would refuse. `MetaEditor` **sends only changed fields** — every field on
these endpoints is optional, and posting the whole set would let an untouched
empty box silently erase a paragraph somebody wrote.

`assetTargets` had to grow the fields to edit: room `category`/`story`/`horizon`
and per-surface `defaultProductId`, panel `story`/`size`.

**Audit after: 52 write routes, 52 wired, 0 unwired.**

Four GETs remain uncalled and all four are fine: `/api/health` is for ops;
`/api/products/:id` and `/api/rooms/:id/surfaces/:id/materials` are redundant
because the whole catalogue loads at once; `/api/admin/products/:id/references`
backs the delete guard server-side. `GET /api/videos/:id/file` still 404s
`asset pending` — no footage uploaded, and the player says so by name.

### A real defect fixed on the way

`setSurfaceDefault` wrote to `room_surfaces` and never touched `rooms.updated_at`
— flagged as a known gap back in §18. A surface's default IS what the room looks
like, so an iPad comparing timestamps decided it already had the latest version
and kept showing the old dressing: a change that appeared to save and silently
did not take. Now bumps the room.

**Verified in the database**, not by reading the code: after one change through
the new picker, `r-living.updated_at` reads today while every other room still
shows the 2026-08-23 seed date.

### Verification, and putting the data back

Every write was exercised against the live server and then reverted, because
this is the owner's own database: the floor default went `p-1 → p-2 → p-1`
(server confirming each), and the room story was appended to, saved, read back
and restored to its exact original 167 characters.

161 backend tests pass; backend and frontend typecheck clean; production build
clean.

---

## §74 — iMeta becomes a showroom you walk through

### Two features had been living in one screen

iMeta was the panorama walk, and that conflation was the mistake. A **panorama**
is a photograph of a real room with materials blended into it — that is
iMockup's job and it depends on a shoot that may never happen. A **virtual
showroom** is a built space. Merging them is why iMeta showed "nothing to walk
yet" on a catalogue nobody had photographed.

Split:

- **`/meta` — iMeta**, a hall you walk through, every module hanging on its
  walls as a sample board. Tap the iPanel board and iPanel opens. Geometry and
  light, no photography, so it works offline on the day it ships and **cannot be
  empty** — the walls are the registry.
- **`/panorama` — Panoramas**, the previous screen preserved whole, including
  the hosted-tour handling. Reachable from iMeta's header, and from nowhere that
  implies it is the same thing.

The registry's iMeta count went from "positions photographed" to
"**7 studios inside**", which is what the module now actually contains.

### The hall

24 × 7 × 40, boards alternating left and right walking in, so a tenth module
needs no layout change. Boards are drawn into a 512×700 canvas — the module's
name, its studio line, its live count, and **six real tiles from the catalogue**,
because a sample board showing something other than the range is a board nobody
can point at. Faces arrive asynchronously and flag the texture once per board
rather than once per image.

Navigation is Street View's, which is the idiom that already works on a touch
screen: **drag to look, tap a floor disc to glide there, tap a board to open the
module**, WASD for a laptop. A drag of more than 7px is not a tap, so looking
around never navigates by accident — verified.

Stock imagery was offered and deliberately not used. Remote images would make
the showroom depend on a network and on somebody else's licence, and the
catalogue is better content than stock anyway. Real photography drops straight
in when it exists.

### Why it is cheap, measured

- **Render on demand.** No permanent animation loop; a frame is scheduled only
  when something changed. **Measured: 114 frames during a glide, and 0 frames
  across 2.5 seconds of standing still.**
- three.js stays out of the initial bundle — its own chunk, **129 kB gzipped**,
  loaded when somebody walks in.
- No shadow maps; Lambert rather than Standard materials; one geometry and one
  material shared across every wall, and one of each across every floor disc.
- Pixel ratio capped at 2, antialiasing off when the screen is dense enough.
- Raycasting on pointer events only, never per frame, against boards and discs
  rather than the scene.
- Everything disposed on unmount, including the WebGL context.

### Two bugs found by building it

**The camera faced the wrong way.** `yaw = Math.PI` turned the visitor around to
stare at the entrance wall two metres away, and the scene rendered as a black
rectangle that looked exactly like a broken renderer. A camera's default
direction is −z, which is yaw **0**.

**A class name collision I had just created.** The admin metadata editor from
§73 used `.meta`, which is iMeta's own screen class. `AdminScreens.css` loads
later, so its `display: grid` won and iMeta's stage rendered 529px wide in a
1180px viewport. The admin editor is now `.medit`. Generic class names in a
codebase with a shared stylesheet are a landmine; `.meta` was already taken.

### The console, again

The `content.js:7374 … code: 403` line is **not this app and cannot be fixed
here**. Its own stack names the culprit:
`chrome-extension://…/background.js`, calling `POST /generate/tone` and getting
`exceptions.UserAuthError`. That is the Monica AI extension failing to
authenticate. It appears on every page in that browser. Loading Tile Theory in a
private window with extensions off removes it.

Verified after this pass by hooking `console.error`, `error` and
`unhandledrejection` forward and sweeping 8 routes: **zero errors from Tile Theory.**

161 backend tests pass; both typechecks clean; build clean.

---

## §75 — the showroom becomes an exhibition hall

The first version was a corridor with posters on it, and the owner was right to
say so. Rebuilt as a hall worth walking into.

### What is in the room now

- **Freestanding pylons**, angled toward the centre, each standing on two legs
  with a television-sized 16:9 screen — not a sample board on a wall.
- **The screens show the APPLICATION**: dark interface, the module name at 82px,
  a rule in the studio's colour, the live count, and six real tiles from the
  catalogue on a materials rail. A pale sample board was the wrong object for a
  screen to be showing.
- **A house-scale LED wall** closes the far end: Tile Theory at 210px over THE
  DIGITAL TILE EXPERIENCE CENTRE, throwing gold light back down the hall. It is
  what the room walks you toward.
- **A mirror-polished floor**, a luminous ceiling spine in cyan, wall coves at
  ankle height, a coloured light pool under each pylon in that studio's own
  accent, and an accent bar under every screen.
- **An arrival**: the camera glides in from the door once, on entry. It is the
  only thing that animates by itself — a gallery is otherwise still, which is
  also what keeps it free.

### Every rich thing here is the cheap version of itself

- **Reflections are not a render pass.** Each screen is drawn a second time,
  mirrored through y=0, with the translucent floor laid over the top. A real
  `Reflector` re-renders the whole scene into a target; this costs one extra
  draw for nine small quads.
- **Bloom is not post-processing.** One shared radial-gradient texture on an
  additive quad behind each screen, tinted per material — the colour is free.
- **ACES filmic tone mapping** at 1.18 exposure does the cinematic work, while
  the screens set `toneMapped: false` so they stay as bright as screens actually
  are against a dim room. That one flag is most of the difference between this
  looking photographed and looking underexposed.
- **Lambert, not Standard.** No shadow maps anywhere.
- Shared geometry across every wall, every pylon frame, every glow, every disc.

**Measured, not claimed: 0 frames rendered across 2.5 seconds of standing
still**, in the richer scene, and three.js is still its own **129 kB gzipped**
chunk outside the initial bundle. Entering and leaving iMeta twice leaves **0
canvases** in the document, so the WebGL context is genuinely released.

### Two bugs, both mine, both instructive

**Every screen faced the wall.** A plane's normal is +z and `rotY` maps it to
(sin, 0, cos), so a pylon on the RIGHT must be −π/2 and one on the LEFT +π/2. I
had them the wrong way round, and because `MeshBasicMaterial` is single-sided
the room rendered with no screens in it at all — while the double-sided
reflections underneath still showed, which is what gave it away.

**The hall had no back wall.** Walls went up at ±x and at the entrance, and the
far end simply stopped, so the fog ran out into a black void. The hero wall is
now both the fix and the destination.

Interactions re-verified after the rebuild: tapping the iCollection screen lands
on `#/collections`, a floor ring glides, a drag looks without navigating.
161 backend tests pass; typecheck and build clean; zero app errors across the
route sweep.

---

## §76 — the hall becomes a rotunda

The hall was replaced with a cylindrical room, and the change is not cosmetic:
it changes what the navigation IS.

In a corridor half the exhibits are behind you and the far ones are a walk away;
the room has a front and a back and most of it is floor nobody uses. In a
rotunda nothing is behind you that a turn does not fix, every screen is the same
distance, and the centre is a real place to stand rather than a passage to walk
down. It is the shape a showroom actually wants: one person, turning, showing.

### What is in it

- A **drum** of radius 13.6, eight television-sized screens set evenly around
  it, each angled to face the centre, on legs, with an accent bar beneath and a
  pool of its studio's colour on the floor in front.
- An **oculus** in the ceiling with a luminous ring, and a shaft of light
  falling from it — an open cone with additive blending, not volumetrics.
- A **cove strip** running the full circumference at ankle height.
- A **floor inlay** of concentric gold rings and sixteen radial ticks.
- A **frieze** banded round the drum above the screens carrying the house name.
- The **arrival**: the camera descends through the oculus to standing height in
  the centre. The only thing that animates by itself.

### Three decisions worth keeping

**The room no longer contains a door to itself.** iMeta is filtered out of its
own screens — standing in iMeta and being offered a screen that opens iMeta is a
loop, and it was costing a bay a real studio could have had. Eight screens, not
nine.

**The built studios face the way you come in.** Placing bay 0 straight ahead put
the two PENDING screens immediately beside iPanel — the first thing a client
would see. The arrangement is now rotated by half the built count, so the
unfinished ones sit behind the viewer.

**The house name left the floor.** It began as a wordmark inlaid at the centre,
which is exactly where somebody standing in a rotunda is standing: it filled the
screen sideways and upside down and could not be read at all. Floor text you are
stood on is never legible. The floor kept the geometry; the name went to the
frieze, which is where a round building has always carried it. The frieze
texture repeats with a NEGATIVE x — seen from inside a BackSide drum a texture
is mirrored, and a mirrored wordmark is worse than none.

### Still cheap

Same techniques as the hall: mirrored twins under a translucent floor instead of
a reflection pass, additive radial-gradient quads instead of bloom, ACES filmic
tone mapping with the screens opting out, no shadow maps, shared geometry.
Walking now clamps to a RADIUS rather than to four walls.

**Measured: 0 frames across 2.5 seconds of standing still**, and 0 canvases left
in the document after entering and leaving iMeta twice, so the WebGL context is
released. three.js remains its own 130 kB gzipped chunk.

Interactions re-verified: tapping the Decode Corner screen lands on `#/deco`, a
drag turns without navigating, floor rings glide. 161 backend tests pass;
typecheck and build clean; zero app errors across the route sweep.

---

## §77 — the admin overview, and three name bugs the sweep found

### The console, settled with evidence rather than assertion

Neither pasted error can be Tile Theory's, and this is now provable rather than
argued: `web-vitals`, `reportAllChanges`, `onINP` and `devToolsReportSoftNavs`
have **zero matches anywhere in the codebase**, and the frontend has twelve
dependencies, none of them a metrics library.

- `content.js:7374 … code: 403` — the stack names
  `chrome-extension://…/background.js` calling `POST /generate/tone` and getting
  `exceptions.UserAuthError`. The Monica extension, unauthenticated.
- `VM2765 … reportAllChanges` — a `VM####` script is injected, and
  `window.devToolsReportSoftNavs` is DevTools' OWN flag. This is Chrome's
  Performance panel instrumenting the page. Google's AI helpfully suggested
  patching it with optional chaining; that source belongs to DevTools.

Both vanish in a private window with extensions off and the Performance panel
closed. There is nothing here to fix.

### The overview, rebuilt around what is unfinished

The old dashboard was five cards of counts in the top-left, using **297px of an
820px screen** and leading nowhere in particular. Rewritten around three
questions:

1. **How ready is this showroom?** — one readiness figure over a bar, counting
   every asset slot the app can actually use. Currently 0%, which is the honest
   answer.
2. **What is in the way?** — a Needs attention list, weighted by what it costs
   to leave undone, each row carrying its shortfall and a button to the screen
   that fixes it. Only unfinished things appear: a row reading "12 of 12" is a
   row nobody reads, and a list that never empties is one people stop looking at.
3. **What else is here?** — nine tiles at the foot, each a door.

Progress renders as a wash BEHIND each row rather than as another widget beside
it, so the list stays a list.

### AdminPage, and the navigation of uploaded data

`AdminPage` gives every admin screen one header, with a `feeds` link — the
destination as something you can press. Seven screens already shared
`.ascr__head` by copy and paste; a component rather than a convention, because a
convention is what let the other two drift.

`ModuleTag` already carried that link. What it did NOT have was a correct route
table: it was a hand-written second copy of the registry and had drifted to
**"Deco Cover"** long after the module became **Decode Corner** — so passing the
real name would have produced dead text instead of a link, with no error and no
symptom beyond a tag that quietly stopped being clickable. It now derives from
`MODULES`, so it cannot drift and a module added tomorrow gets its link free.

**Verified: pressing the tag on Admin → Products lands on `#/panel`.** That is
the upload-then-look-at-it loop, closed.

### Three name bugs found by sweeping

- **"Deco Cover" was still shown to users on three screens** — Moodboard,
  Free Style and IVA, in kickers and back-button labels — while the home card,
  the sidebar and the top nav all said Decode Corner. A salesperson tapped one
  name and arrived somewhere calling itself another. Seven strings fixed.
- **Photography called itself "Assets"** while every route to it said
  Photography. Two names for one place.
- The same stale name again in Photography's own `also=` line.

### The sweep

28 routes walked with `console.error`, `error` and `unhandledrejection` hooked
FORWARD — the console buffer is cumulative, so counting forward is the only
honest measure. **Zero errors, and no page scrolls horizontally.** The large
"spill" counts are horizontal scrollers doing their job: iPanel's wall keeps
5,494 elements off-screen by design.

Behaviour, not just layout: iPanel search 234 → 21, a finish filter 234 → 54,
favourites empty state correct, iShelf 12 brochures across two tabs,
iMerchandise 108 panels, iMockup 5 rooms with the scene rendering, admin
Products 234 rows with live stats.

161 backend tests pass; both typechecks clean; build clean.

---

## §78 — one header across the portal, and a self-inflicted break

### A transient break I shipped to a running dev server

The owner's console carried a genuine Tile Theory error this time:
`ReferenceError: MODULES is not defined at ModuleTag.tsx:28`.

Mine. In §77 I wrote the `ROUTE` derivation that uses `MODULES` in one edit and
added its import in the NEXT command. Vite hot-reloaded the ~40-second gap
between them, the module threw, and HMR then refuses to re-apply until a
reload — so the broken state persisted in the browser long after the file was
correct. Typecheck and build were clean throughout, which is exactly why it went
unnoticed: the fault only ever existed in a running dev server.

**The lesson is one this session already learned and I did not apply: a symbol
and its import belong in the SAME edit.** Verified clean after a reload.

Also worth recording: two `node -e` string replacements in that pass silently
did nothing while reporting success — the same shell-escaping trap logged
earlier. Multi-line replacements go through Edit, which fails loudly.

### The portal now wears one header

`AdminPage` was split so the header can travel on its own as `AdminHead`.
Products and Photography carry their own body layouts — a dense editing table
and an upload queue — whose CSS is keyed to their own wrappers, so swapping
their shells wholesale to get a consistent header would have meant restyling two
large screens to fix a header. They drop the header in instead.

**All ten admin screens verified sharing it**: no `.mhead__title` and no
`.mtag` on any of them.

### One way of saying where things land, not two

The header's `feeds` prop and the old `ModuleTag` were two components doing the
same job, which is the duplication §77 set out to remove and had instead
doubled. Every screen now uses `feeds`, and **`ModuleTag.tsx` and `ModuleTag.css`
are deleted** — verified orphaned first.

Measured across the portal: Products → iPanel, Collections → iCollection,
Photography → iPanel, Brochures → iShelf, Videos → iShelf, Rooms → iMockup,
Display panels → iMerchandise. Overview, Users and Sessions correctly show none;
they do not feed a module.

`AdminCatalogue`'s copy table gained a `to` for each kind, so the route travels
with the module name rather than being looked up in a second map.

### Photography has one home

`/assets` was an orphan route: an admin screen sitting in the SHOWROOM's route
table, wearing none of the portal's chrome, with nothing anywhere linking to
it — reachable only by typing the URL. Now a redirect to `/admin/assets`, so an
old bookmark still lands somewhere sensible and the screen has exactly one home.

The screen also stopped calling itself "Assets" while every route to it said
Photography.

### State

161 backend tests pass; both typechecks clean; production build clean; zero app
errors across the ten admin routes measured with the handlers hooked forward.

---

## §79 — the rotunda takes the real showroom's finish

### Demo-Hybrid.mp4 is OURS, not the reference

Worth recording before anyone analyses it again as source material: the 4:47
`Demo-Hybrid.mp4` (23 Aug) is a demo of **Tile Theory itself** at an earlier stage —
green theme, the left sidebar we later removed, the old admin. Its iMeta is the
panorama walk, which is now `/panorama`. It is a record of our own progress, not
a specification.

### The room, drawn from the actual showroom

`Sample Video hybrid.mp4` DOES show the real Varmora space — clearly at 5:20 —
and the rotunda was wearing Tile Theory's interface palette rather than that room's:

| The real room | The rotunda had | Now |
|---|---|---|
| Curved cream plaster wall | Dark teal drum `0x0d1618` | Warm plaster `0xB8A48C` |
| Discrete floor uplighters, dark wall between | One continuous cyan cove band | **16 separate warm ovals** |
| Dark polished concrete | Dark teal | `0x242426` concrete |
| Screens on rolling A-frame stands with a shelf | Two thin floating legs | Uprights, foot bars, shelf |
| Soft cream soffit | Black lid | `0x6E6459` |

**The uplighters are the change that matters.** The real room has no glowing
band round it: it has separate lamps throwing separate ovals up the plaster with
dark wall between them, and that rhythm — light, gap, light — is most of what
makes the space read as a room rather than as a lit cylinder. Sixteen of them,
each a wall wash plus a floor spill, with every fourth carrying a real
PointLight so the plaster genuinely brightens rather than only appearing to.

The LIGHTING METHOD stayed ours, as asked: per-studio accent glows, the mirrored
reflections, ACES filmic tone mapping, screens opting out of it. Warm walls under
our own light.

Ambient and key warmed to match (`0xE8D6BE` / `0xFFEFD8`), and the clear colour
and fog moved off blue-black to `0x1a1712` so the room does not sit in a cold
void.

### A typo worth remembering

I wrote `color: 0xB8A punkt` into the drum material — a corrupted literal that
would have failed the build. Caught and fixed on the next edit, before any
verification ran. Colour constants get typed once and checked.

**Measured after: 0 frames idle, 0 errors, build clean.**

---

## §80 — the preload screen, built honestly at last

### What it is, and why it was declined twice

The reference opens on its wordmark over a progress bar reading
**"Preparing decodecorner moodboard…"** — it NAMES what it is fetching instead
of spinning a generic wheel (REFERENCE.md §9). That is the good half of the
idea: a person waiting is calmer when the wait is accounted for.

It stayed unbuilt because Tile Theory boots from a catalogue snapshot bundled into
the app, so the showroom is on screen in milliseconds whether or not a server
exists. A loading screen in front of that is theatre — a delay invented so the
app can look busy, on the one device where the owner is standing in front of a
client waiting for it.

### What changed: a threshold, not a timer

There IS real work at boot — validating a saved session and pulling catalogue
changes — and on showroom wifi that is occasionally slow. So the screen exists
now, with the rule that makes it honest:

- **Nothing for the first 240ms.** A boot that finishes inside that window never
  paints anything, which is the common case and the fast one.
- Past it, the screen appears and **names the step actually running**.
- It leaves **the instant** the work is done. No minimum display time, because a
  minimum is exactly the invented delay this was avoiding.

So on a good day nobody ever sees it, and on a bad one it explains itself.

The two boot calls stay PARALLEL. Sequencing them for a tidier progress story
would make the slow path slower, which is the wrong trade on the screen somebody
is waiting at.

**The bar is indeterminate deliberately.** The app cannot know what fraction of
a network call has completed, and a bar filling at a made-up rate is a lie told
in a progress indicator — the one place people believe a number.

**Verified:** the markup and stylesheet render correctly (z-index 200, app
ground, sweep animating), and a healthy boot never painted it. The slow path is
reasoned from six lines rather than forced, which is worth stating plainly.

### The showroom, closer to the photograph

Two details from the reference frame at 2:02 that the first pass missed:

- **The washes are CONES, not ovals.** A floor can throws a narrow bright spot
  at the skirting and spreads as it climbs. A radial blob centred halfway up the
  wall reads as a spotlight aimed AT the wall rather than a lamp standing on the
  floor. New `uplightTexture()` draws the cone properly.
- **The fixtures are visible.** Short dark cans stand at the skirting in the
  photograph; without them the light has no source. Sixteen added.
- **Castors** under the screen stands — what makes it a stand somebody wheels
  into position rather than a fixture bolted down.

---

## §81 — the right reference room at last

### I had been building from the wrong showroom

`sample.mp4` (5:00, 12 Aug) settles it. At **1:04 the iPad's URL bar reads
`360livedisplay.b-cdn.net`** — this is the hosted 360° tour that IS the
reference app's iMeta, recorded in §9 and never actually looked at until now.

And it is a completely different space from the one §79 copied. The warm cream
plaster, the floor uplighter cans, the cone washes — all of that came from
`Sample Video hybrid.mp4`, which is the **Decode Corner demo room**: a small
warm-plaster space with a touchscreen on a trolley. A different room, for a
different module.

The actual iMeta showroom:

- **Cool charcoal surfaces**, not warm plaster
- **Recessed LINEAR ceiling light runs** in an angular geometry — the signature
  of the space, and nothing like a soft cove
- **Backlit display bays** — tall glowing panels of tile between the displays,
  reading as bright white rectangles down both sides against dark surfaces
- **Polished floor** carrying strong reflections
- A white **chevron on the floor** for walking forward, Street View style

### What changed

Repalette: drum `0xB8A48C` → `0x33373A`, ceiling → `0x14171A`, floor →
`0x2E3134`, ambient and key from warm to cool, clear colour and fog to
`0x0F1214`.

The uplighter machinery is **gone entirely** — texture factory, cans and all —
rather than left dormant, because it belonged to another room.

Added **backlit bays** between the screens and **eight ceiling light runs** as
spokes from the oculus to the wall, which keeps the reference's straight-line
language in a round plan.

### The bays were invisible, and the arithmetic says why

First cut spaced them independently as `i/8 · 2π + π/8`. With eight modules that
series lands on **exactly the screen angles** — every lit panel sat directly
behind a display, so the panels were hidden and the wall between them stayed
dark: precisely the opposite of the rhythm they exist to create.

Fixed by deriving the bays from the SAME base the screens use and adding half a
step, so they interleave for any module count rather than only for eight.

**Verified: 0 frames idle, 0 errors, a screen tap still lands on `#/shelf`,
build clean.**

### Still not copied, and deliberately

The reference iMeta is a PHOTOGRAPHED tour hosted on a CDN. Ours is built
geometry, which needs no shoot and works offline — and `Panorama.tsx` already
honours `META_TOUR_URL` for any showroom that owns a real tour, so the hosted
path is available without pretending we have footage we do not.

---

## §82 — the second stale-HMR incident, and stopping it

### What the owner saw

`ShowroomScene.tsx?t=1788634200809 → 500` and a repeating
`[hmr] Failed to reload`. Real, and mine.

Asked for fresh: the dev server transforms that exact module **200** with valid
output. The 500 was TRANSIENT — a moment mid-edit when the file was briefly
inconsistent (the pass that deleted `upTex`, `canGeo` and `canMat` and then, in
a separate command, removed the `uplightTexture` factory they came from).

Vite baked that failure into the browser's HMR session under a fixed timestamp,
and it will not recover on its own: every retry re-requests the same dead URL.
A reload clears it. Verified after one: scene rendering at 1425×888, **zero
errors**.

### This is the second time, so the cause is the practice, not the accident

§78 was `MODULES` used in one edit and imported in the next. This is the same
shape: **a file left broken between two of my commands, against a dev server the
owner has open.** Typecheck and build both stayed green, because both ran after
the sequence finished — the fault only ever existed in the gap.

The rule that prevents it, and which the earlier note did not state strongly
enough:

> **Any change that spans more than one edit must not leave the file
> inconsistent between them.** Remove a symbol and its definition together;
> add a symbol and its import together. When a change genuinely cannot be
> expressed in one edit, expect a transient failure and say so, rather than
> letting the owner discover it in their console.

Batching related edits into a single tool call is the mechanical fix. Two
incidents is enough to make it a standing rule rather than a lesson.

### The remaining console lines

Every other line in the paste is `et.reportAllChanges … startTime` from `VM3520`
/ `VM3697` / `VM3930` — DevTools' own INP instrumentation, which fires on
interaction while the Performance panel is recording. Not ours, not fixable
here, and it will keep appearing until that panel is closed.

---

## §83 — rooms carry two photographs, because two modules need two things

### The owner was right, and it was a data-model fault

Rooms admin asked for one asset, a "360° Panorama", and fed it to two modules
that need different photographs:

- **iMockup** shows a FLAT still — an ordinary interior shot framed like a
  photograph. That is the room a client actually looks at.
- **The panorama viewer** needs a 360° EQUIRECTANGULAR at 2:1, a sphere
  unwrapped, so somebody can turn on the spot.

They are not interchangeable: an equirectangular shown flat is stretched
everywhere except the horizon, and a flat photo wrapped on a sphere bends the
room. One column serving both is what had iMockup cropping a window out of an
unrolled panorama and calling it a room.

`rooms.render_key` added alongside `pano_key`, through the schema, the
catalogue payload, `assetTargets`, coverage, and a new
`PUT /api/assets/attach/rooms/:id/render`. Schema pushed; **161 tests still
pass**; the route verified live at 200 with both fields present.

**A gap caught on the way:** `deleteAsset` guards every column that can hold a
key — its own comment says so — and would have missed `render_key`, letting an
asset a room was using as its iMockup photograph be deleted out from under it.
Now checks both.

### The screen, rebuilt around what feeds what

Each room is a card of labelled sections, every one naming its destination:

- **ROOM PHOTOGRAPH · iMockup**
- **SURFACES · one mask each, and what it opens with**
- **360° PANORAMA · Panorama viewer · optional**
- **DETAILS**

Plus a state chip per room (Ready for iMockup / Needs work), the category, and
filters: All / Needs work / Ready with live counts, and a category select. The
tally now separates the two: **Photographed 0/5 · Masks 0/14 · 360° optional
1/5**, where before a single "Panoramas 1/5" implied iMockup was 20% done when
it has no usable photograph at all.

The shooting brief was split to match — flat photograph, then masks, then the
optional panorama.

### Another defect the session surfaced

The backend had stopped, and the admin portal responded by telling a signed-in
administrator to **"Sign in to continue"** — with a button opening a form their
credentials would fail against for the same reason.

`restore()` deliberately keeps an unvalidated token and leaves status 'authed'
with a null user, which is correct: the session is probably fine and the server
is simply unreachable. The gate only asked `!user`. It now distinguishes them
and says **"Cannot reach the Tile Theory server — you are still signed in on this
iPad"**, which is a very different afternoon from being locked out.

### Not done, and stated rather than implied

`RoomPanorama` still draws the 7200×1200 unrolled strip, so **uploading a flat
render will not yet display correctly in iMockup** — the renderer needs its own
branch that draws a flat photograph with masks over it, in the photograph's own
coordinate space. The admin, the schema and the plumbing are ready for it; the
renderer is the remaining piece.

---

## §84 — sign in with a username

### First, what the backend actually did

Verified before changing anything, because the request was to remove something:

**There was never any email verification in Tile Theory.** No confirmation link, no
`verified` column, no gate on a new account — signup returns a session
immediately. The only occurrences of the word are about Resend's *sending
domain*, which is a different thing entirely.

What existed was a FORMAT RULE: `z.string().email()` on login, signup, admin
create, admin update, invite and recovery. So a showroom had to invent an
address to make an account, and could not sign in as `gowtham`.

### The change

An `identifier` schema replaces the email rule where no message is sent —
**login, signup, admin create, admin update**. It takes a username of letters,
digits, dots, dashes, underscores or plus, three characters or more, or a full
address for anyone who prefers one.

No column was added. `users.email` keeps its name and its unique index and now
holds whatever the owner signs in with; `normaliseEmail` already trimmed and
lowercased, which is the right treatment for a username too. `createUser`'s
fallback display name is `email.split('@')[0]`, which for a username is simply
the username.

**Two paths still demand a real address, and both send a message:**
`forgot-password` and `users/invite`. The recovery screen now says so, and says
what to do instead — an administrator resets that password from Admin → Users.

### The front end would have blocked it on its own

`type="email"` refuses to submit anything without an `@` before the request ever
leaves the page, so relaxing the server alone would have changed nothing. Three
fields moved to `type="text"` and the label **Username**: sign-in, sign-up, and
the admin's edit-user form. The invite field stays an email, correctly.

### Verified

Six new tests (**167 total, up from 161**): signup from a bare username; login
with it and a working session from the token; case and whitespace normalised so
`  SHOWROOM  ` is the same account as `showroom`; a full email still accepted;
`two words`, `has/slash` and a two-character name refused with no row created;
and recovery still rejecting a username, because there is nowhere to send it.

End to end against the live server: created `floorstaff…`, signed in **200**,
`/api/auth/me` returned that username, then deleted the account. The sign-in
sheet reads **Username · type=text · placeholder "your username"**.

---

## §85 — a photo is all a tile needs

### The owner's workflow exposed a fallback gap

The owner will upload product PHOTOS only, never textures. Checked what that
would have produced: `tileFaceUri` was `texture ?? generated face`. It never
fell back to the photo. So a photo-only catalogue would still show the FAKE
generated tile on every room floor and wall in iMockup, the room strip, the
laying planner, moodboards, Free Style, iShelf's catalogue boards and the
screens in iMeta — with the real photo appearing only on cards, boards and PDFs.

Now `texture ?? photo ?? generated`. Correct because every surface draws one
face per tile with grout between, so a clean shot of a single tile IS a valid
face. The photo goes through `corsSafeAssetUrl`, same as the texture, because
these faces are rasterised.

**Verified against a fresh copy of the running module:** nothing uploaded →
GENERATED, photo only → PHOTO, photo + texture → TEXTURE, photo URL ends
`?proxy=1`. (A first run reported GENERATED for photo-only; disk and dev server
both had the new code — it was a stale module cached in the page.)

### What a texture still adds

A texture is a close crop that repeats WITHOUT a visible join. It matters only
where one image must read as a continuous surface — a large slab or a
book-matched marble floor — where a photo repeated per tile would show a seam
at every edge. For ordinary tiles laid with grout, the photo is enough.

### Everything that still treated textures as required

- **Photography**: "done" meant photo AND texture, so a photo-only catalogue
  would read "0 done" forever. Done now means photographed. Copy, counts
  ("Textures · optional"), the texture slot ("Optional · seamless repeat"), the
  guide heading ("A photo is all a tile needs — a texture is optional") and the
  page lede all say so.
- **Overview**: the "Surface textures" task is gone — a missing texture is no
  longer visible anywhere. "Room panoramas" became **Room photographs**, reading
  the new `rooms.renders` count from §83. Readiness counts only what the app
  requires — product photos, room photographs, masks, panel photos (279 slots)
  — and its sentence names those instead of textures and panoramas.

### A regression of mine, found and fixed

§78 dropped `AdminHead` into Products (`.adm`) and Photography (`.assets`),
wrappers with no top padding. The portal's sticky Showroom button has a -8px
bottom margin that `.ascr` screens clear with 26px of padding — so on those two
the kicker sat at y=52 under a button ending at y=60. Measured at 1180: both
overlapped, Rooms and Brochures did not. The header now takes `.ascr`'s padding
in those wrappers; all three measured screens put the kicker at 78px, left 258.
Typecheck and build clean, zero errors.

## §86 — iMockup's room photo is the main upload; the 360° panorama is an optional extra on its own page

The owner: *"keep a separate upload for the imockup … for imockup we don't upload a
panoramic image, that is optional — the normal image upload is the main purpose."*

### The bug underneath the confusion

§83 gave rooms a `renderKey` slot for iMockup, but its upload still went to
`POST /api/assets/pano`, and `processImage` rejects any `pano` that is not 2:1 and
4096+ wide. **A normal room photograph could not be uploaded at all.** Masks were
also forced to 2:1 ("the panorama's shape"), so a mask painted over a flat photo
was refused too. And nothing drew `renderKey` — `RoomPanorama` stretched the
*panorama* across iMockup instead.

### Backend

- New asset kind **`room`** (`assets/images.ts`): variants `full` 2400 / `card` 960
  / `preview` 480. Checks: landscape (checked first — a portrait shot needs a
  re-shoot, not a re-export), then ≥1600px wide. No fixed shape. Added to `KINDS`
  and the `assets.kind` enum (which also lacked `application`; TS-only, no migration).
- Masks: no shape rule at upload. Checked on **attach** against the room photo
  (`repo/assets.ts → maskShapeProblem`): photo must exist first; aspect within 2%
  (resolution may differ).
- Each room slot takes one kind (`kindProblem`): `/render` only `room`, `/pano` only
  `pano`. Replacing the photo with a different framing while masks exist is refused
  (`photoShapeProblem`); a same-framing re-shoot keeps its masks.
- Tests: `tests/roomPhotos.test.ts` (7, the full admin round trip), `images.test.ts`
  (room kind + mask). **178/178 passing.**

### Admin

- **Showroom → Room photos** (`/admin/rooms`, feeds iMockup): each room is one card
  with the photo as a 16:10 plate (`PhotoSlot`), three steps (Room photo → Surface
  masks → Opens with), mask rows that unlock once the photo is in, details below.
  Filters: All / Needs photo / Needs masks / Ready. No panorama anywhere on it —
  just a signpost line pointing to the extras page.
- **Optional extras → 360° panoramas** (`/admin/panoramas`, feeds the 360° viewer):
  one row per room, kicker "Optional extra", lede says iMockup never reads these.
- `AssetRow.tsx`: upload/attach/clear extracted to `useAttach`, shared by `AssetRow`
  and `PhotoSlot`. Overview: CTAs say "Open room photos"; new tile "360° panoramas
  · optional". Readiness still excludes panoramas.

### Showroom

- **`components/RoomPhoto.tsx`** draws the uploaded photo (viewBox = the photo's
  real size, cover-cropped) with each dressed surface's tile through its mask.
  Walls straight; floor as depth rows below `horizon` so tiles shrink toward the far
  wall; the photo is laid back over the tile with soft-light so shadows stay. Used by
  the iMockup hero (`full`), deck cards (`card`) and the iPanel room preview.
- `RoomPanorama` no longer touches `panoKey` — it is only the generated room.
- The 360° viewer (`Panorama.tsx`) is look-only: masks belong to the flat photo, so
  laying them on the sphere would put a floor tile on the ceiling.
- Room download (`RoomStrip.exportNode`) inlines every `<image>` as a data URI before
  rasterising. An SVG drawn through `<img>` loads nothing external, so every
  photograph used to come out blank. It now sizes from the viewBox, so a photo
  downloads whole.

### Verified live, then removed

At 1180×820 against the running backend (R2 storage): uploaded a synthetic
2400×1500 kitchen photo + floor mask through the real endpoints. Mask-before-photo
got 400 with the right message; photo and mask attached 200. The admin card showed
"Needs masks · 1 of 3". The iMockup hero rendered RoomPhoto at viewBox 2400×1500,
cabinet left untiled by the mask, floor tiled. An in-page export check: PNG not
tainted; wall, window and cabinet pixels were the photo's, floor pixels the tile's.
Then detached and deleted both assets. The 360° viewer still opens Garden Living
Room with no overlays; zero console errors throughout. Build and typecheck clean.

## §87 — one Tiles page: add, edit, photograph, hide

The owner, on Photography: *"i want a full customization on this — the admin
needs to update the category, whether Salina White or any new thing, then add
the photo. Don't make it messy, make it simplified."*

### Why one page

Two screens edited the same tile from different ends. **Products** could add,
publish and delete a tile but never change one or show its photo; **Photography**
could upload a photo but not fix a name, a collection or a finish. Correcting
"Salina White is in the wrong collection" was impossible from either.

### What it is (`screens/admin/AdminTiles.tsx`, route `/admin/products`)

- Nav: **Catalogue → Tiles** replaces Products and Photography. `/admin/assets`
  and the old `/assets` redirect here; Overview's photo task links here.
- **Grid** of tiles as they look: photo (or generated face), name, code ·
  collection, a "No photo" / "Hidden" tag. A tile without a photo has **Add photo**
  under it — one tap, or drop a file on the card; it uploads straight away.
- **Bar:** + Add tile · search (name, code, colour, finish, type) · All / Needs
  photo / Hidden · collection filter. 48 at a time, "Show more".
- **Editor** (side sheet), the same for new and existing tiles. Nothing is saved
  until **Save**:
  - Photo: large picker; a chosen file previews locally and says it uploads on save.
  - Details: name, code, collection (with **+ New collection…** inline).
  - Category: type, surface, finish, colour, size, thickness — existing values
    suggested, new values allowed.
  - Price (₹, per sq ft / sq m / panel; empty = on request) and description.
  - **Show in the showroom** switch (published / hidden).
  - More images · optional (folded): texture, room shot for iMerchandise.
  - Delete checks what uses the tile first. If anything does, it offers
    **Hide instead** rather than the backend's `?force=true`.
- Save order: details (POST/PATCH), then each changed image. If an image fails,
  the details stay saved, the error names the image, and the editor keeps the
  new tile's id, so a retry edits it rather than creating a duplicate.

### Backend

Price could never be set: `productSchema` did not list `price`/`priceUnit`, so
zod stripped them and the save "succeeded" unchanged. Now accepted (whole
rupees, nullable; unit panel/sqft/sqm) and carried through `normaliseProduct`.
An edit that omits price keeps it; an explicit null clears it.
`tests/adminTiles.test.ts` (6): add with price and normalised category, edit
name/collection/finish keeping price, clear price and refuse 12.5, hide, code
clash 409, references + delete. **184/184 passing.**

### Verified

At 1180×820: 234 tiles, 4 columns, no overflow. Salina White's editor opened
with every field filled from the server (Terra, Stone/Structured/Honed/White,
600x600, 12mm, ₹119/sq ft, visible). A dropped image previewed locally; Cancel
discarded it and uploaded nothing. Save without changes left every field
identical on the server (toast "Salina White saved"). Zero console errors.

`screens/Admin.tsx` / `Admin.css` and `screens/Assets.tsx` / `Assets.css` are no
longer imported anywhere and can be deleted.

## §88 — console clean-up: HMR crash, 400s, favicon, form-field issues

The owner pasted the console and DevTools Issues from `/admin/panels`.

### What each line was

- **`AdminPanoramas is not defined` / `AdminTiles is not defined`** — mine. In
  §86 and §87 the `<Route>` edit landed before its import edit in
  AdminPortal.tsx, and Vite reloaded in between. The code was consistent after
  the next edit (build clean), but the console keeps the history. Saved as a
  feedback memory (`hmr-import-first`): import and first use in one edit, or
  import first, never in parallel.
- **`POST /api/assets/pano` 400 ×2** — a normal photo sent to the panorama
  slot; the server was right to refuse it.
- **`/favicon.ico` 404** — there was no icon link, so the browser guessed.
- **Issues: "form field should have an id or name" / "no autocomplete"** —
  71 fields across the app; 21 had no name (admin search boxes, every hidden
  file picker, account/reset forms, share, PDF viewer, moodboard, SpiderGrid)
  and most had no autocomplete.

### Fixes

- **Browser-side shape check before upload** (`AssetRow.tsx → shapeProblem`):
  pano must be 2:1 and 4096+ wide; room photo landscape and 1600+ wide. It uses
  the upright size (`createImageBitmap`); TIFF falls through to the server.
  Verified: a 1600×1000 image dropped on a panorama row gives the message and
  sends no request.
- **Server judged phone photos by stored size** (`assets/images.ts`): EXIF
  orientations 5–8 swap width and height. It now checks and records the
  upright size, which the stored (rotated) pixels have and masks are matched
  against. Test: stored 1500×2400 with orientation 6 is accepted as 2400×1500;
  the reverse is refused as portrait.
- **Favicon**: `public/favicon.svg` ([H] mark) linked from index.html, also in
  the manifest (`icons` was empty).
- **Every form field named and given autocomplete**, applied by a script that
  resolves every change before writing, so nothing is half-applied. Credential
  fields keep proper tokens (username, current-password, new-password, name)
  and gained names. Everything typed about a client or a product is
  `autocomplete="off"`, so the browser never offers the owner's own details
  as a client's name. Re-audit: source 71 fields, 0 flagged; runtime across 21
  routes plus the tile editor, 0 flagged.
- **ErrorBoundary** (`components/ErrorBoundary.tsx`) around the app's routes:
  a screen that throws shows "This screen could not open" with Try again /
  Back to the showroom instead of blanking the whole app. Resets on route
  change; the message shows only in dev. Typechecked, not yet seen triggered.

Build clean; **185/185** backend tests; zero console errors across the routes.

## §89 — Photo | 360° switch inside iMockup

The owner: *"where can I go and watch the panorama in the iMockup — add a toggle
switch."* Until now a panorama was only visible in the separate 360° viewer
(iMeta → 360° rooms, `/panorama`).

### What it does (`screens/IMockup.tsx`)

- A **Photo | 360°** segmented switch in iMockup's top bar, next to search. It
  is shown only when the selected room has a panorama; a room without one
  offers no switch.
- **360°** replaces the hero with the look-around sphere (`PanoSphere`, lazily
  loaded, keyed per room). Drag to turn; wheel or pinch to zoom. The subtitle
  adds "360° — drag to look around".
- **The choice carries across rooms.** Someone presenting in 360° stays in it
  while stepping through the deck; rooms without a panorama show their photo,
  and stepping back to a panorama room returns to 360°.
- **Look-only:** the sphere gets the room with `surfaces: []` and no materials,
  because masks are painted over the flat photo (§86), not over the panorama.
- Deck cards carry a small **360°** badge on rooms that have a panorama.

### Fixed along the way

- **The badge first covered the whole card.** `.mkgcard > *:not(...)` stretches
  every child to fill the card, so the badge also had to be excluded. Measured
  after: 48×20 in the top-right corner, and the room name is visible again.
- **PanoSphere redrew 60 times a second forever** in a rAF loop — now also
  behind iMockup's gallery. It now renders on demand, via `draw()` on turn,
  zoom, pinch, resize, texture load and overlay change. Measured: 0 draws in
  1.5s while idle, 5 draws for 5 pointer moves.
- **`setPointerCapture` could throw** for a pointer the browser doesn't track
  (`NotFoundError`), leaving the drag unset, so the room would not turn at all.
  The capture is now wrapped; a failed capture costs the capture, not the gesture.

### Verified (1180×820)

On Garden Living Room (photo + panorama): the switch shows Photo selected, 360°
mounts a 1180×820 canvas, the middle of the stage hit-tests to the canvas, and
the subtitle updates. Stepping to Open Kitchen (no panorama) hides the switch
and shows the photo/generated room; stepping back returns to 360°; Photo
restores the RoomPhoto. Zero console errors.

## §90 — iPanel becomes the Product Portfolio

The owner: *"the ipanel rename as Product portfolio … the panel consists of
Brand, Category (floor, wall floor, only floor …), available size, finish,
collection, endless or random … remove the lay them on wall, share, clear …
description is given in the admin portal … clear the things in the image."*
The image was the product panel's action grid.

### Three new product fields, admin-owned

`products.brand` (default `Varmora`), `products.category` (free text — the
showroom decides its own wording; "Floor & wall", "Floor only", "Wall only",
"Outdoor", "Facade" are offered as suggestions) and `products.pattern`
(`endless` | `random` | `''`). Normalised like every other facet, so
"floor & wall" typed twice cannot become two categories. An edit that does not
mention them leaves them alone; `pattern` accepts only the two tags.
Carried through `ProductInput` → `productSchema` → `ApiProduct`, and offered
back to the admin through `/api/admin/facets`. Columns pushed with
`drizzle-kit push`; the 234 existing tiles took the brand default and have an
empty category/pattern until someone classifies them.

### The panel (`ProductInfoPanel.tsx`)

Now states exactly, in this order: **Brand · Category · Size · Finish ·
Collection · Pattern**, then Description (the admin's own text), Available
sizes, Variants. An unset field shows "—" rather than hiding, so a
half-finished tile looks half-finished.

**Removed:** the whole action grid (View Collection, Add to Moodboard, Add to
Free Style, Favourites, PDF, Video, Try in IVA) and the Share / QR footer,
along with `Act`, its icon set and the imports only they used. The heart in the
header still favourites; sharing is still reachable from the top bar, the
sidebar and every module header.

### The screen (`IPanel.tsx`)

Titled **PRODUCT PORTFOLIO** (registry name too, so the home cards, the
sidebar and the iMeta showroom all follow). The selection bar — *Lay them on a
wall · Share · Clear* — is gone; picking tiles still dresses the room strip.
The filter rail gained **Brand, Category and Pattern**, each shown only when
the catalogue has values for it (a single-brand showroom is not offered its own
name). `plural()` also learned consonant + y, which was rendering
"All Categorys".

### Admin (`AdminTiles.tsx`)

Details now carries **Brand** (suggested from what is in use). A new
**Category** section holds the category (suggestion list, free text) and the
**Pattern** select — Not tagged / Endless / Random — with one line explaining
what the two tags mean. The old facet block is now headed **Specification**.

### Verified live, then restored

Opened Salina White in the admin, set Category "Floor & wall" and Pattern
Endless through the UI, saved: the server stored `Floor & wall` / `endless`,
the portfolio panel read back Brand Varmora · Category Floor & wall · Size
600 × 600 mm · Finish Honed · Collection Terra · Pattern Endless, with no
action grid and no share footer, and the rail showed "All Categories".
p-1 was then set back to blank. **186/186** backend tests (one new case covers
brand/category/pattern, the untagged default, PATCH leaving them alone, and a
rejected tag); frontend build clean; zero console errors.

Still open: the 234 existing tiles have no category or pattern yet, and they
can only be set one tile at a time. A bulk "classify these N" action on the
Tiles page is the obvious next step if the owner wants it.

## §91 — the portfolio panel redesigned: a tile laid down the page

The owner: *"the details panel is not displaying the image correctly and the
additional images are not displayed … add a + icon in the more images … fix the
alignment … the tile could be in various size … remove the surface because the
finish is the one which is for surface … images should be arranged vertically to
show the pattern … the layout is very very ordinary."*

### The panel (`components/ProductInfoPanel.tsx`, rewritten)

One idea carries it: **the tile is laid DOWN THE PAGE**. The photographs stack
flush in the tile's own proportions, seams showing, so an endless face runs on
through the seams and a random one changes at each — the question a client
actually asks about a patterned tile, answered by the picture rather than the
word. The tag beside it says which, with a sentence in plain language.

- **Real photographs, at last.** The old panel drew a 4:3 hero and three "views"
  beside it, all generated from the same procedural face — so an uploaded photo
  was cropped to a shape no tile has and extra uploads changed nothing. The run
  now renders `imageKey` + the gallery, at the `full` variant; a tile with no
  photographs falls back to the generated face, as every other screen does.
- **Alignment fixed** by dropping the two-column icon grid: one column, label
  left, value right, hairline between. Measured: every label at x=669, every
  value right-aligned at 1133.
- **Made in** lists every format from `product.sizes`, the tile's own marked.
- **In a room** shows `applicationKey`, which nothing displayed before.
- Tapping any cell opens that photograph full-bleed; Escape steps back one level.

### Three data changes behind it

1. **`surface` is gone**, merged into `finish` — one word for the face (glossy,
   matt, rough). Dropped from the schema, the API, the admin editor, the filter
   rail, iCollection, iMerchandise, SpiderGrid, MaterialShelf, the cards and the
   generated tile face (relief and sheen now read the finish). The seed carries
   its old `surface` vocabulary as the finish, since that is the word a showroom
   says. **The live database's surface values were dropped with the column.**
2. **`products.sizes`** — every format a tile is made in, so one tile answers
   "which sizes?" instead of needing a row per format. The tile's own size is
   always in the list; duplicates and spellings collapse (600 X 1200 → 600x1200).
3. **`product_images`** — any number of photographs per tile, ordered, cascading
   with the product. `GET/POST /api/admin/products/:id/images`, `DELETE …/:imageId`;
   the catalogue serves the keys as `images`. An asset a gallery uses can no
   longer be deleted out from under it.

The migration was written out (`scripts/migrate-portfolio.ts`) rather than
pushed: `drizzle-kit push` could not tell a dropped column from a renamed one
and offered to rename `surface` → `sizes`, which would have turned every tile's
face into its size list.

### Admin (`AdminTiles.tsx`)

**More images** now opens with the gallery: each photograph as a thumb with a
remove ×, and a **+ Add photo** tile that uploads on choosing (it needs a saved
tile, and says so until there is one). Texture and Room shot keep their own
labelled slots below. **Also made in** edits the size list as chips — the tile's
own format is marked "this tile" and cannot be removed.

### Verified live, then removed

Created a scratch tile with three photographs and three formats: the admin
showed 3 thumbs + the + button and the chips; the portfolio stacked the three
real photographs with seams, the ENDLESS tag, aligned specs and the size chips.
A tile with no photographs still shows the generated face and no tag. The
owner's own "Sample tile" now displays its room shot under **In a room**. The
scratch tile and its three uploads were then deleted (catalogue back to 235).
**189/189** backend tests (3 new: sizes, gallery order + cascade, and the asset
guard); frontend build clean; zero console errors.

Also deleted: `screens/Admin.tsx`, `Admin.css`, `Assets.tsx`, `Assets.css` —
unrouted since §87 and still reading `product.surface`.

## §92 — iMerchandise, Bathware and Faucet removed

The owner: *"remove the faucet, bathware, imerchandise completely."*

### Data first

26 display panels and 73 panel→product links were written to
`backend/.data/panels-backup-2026-09-17.json` (`scripts/backup-panels.ts`)
before anything was dropped. No panel carried an uploaded photograph, so no
stored image was orphaned. `scripts/drop-panels.ts` then dropped `panels` and
`panel_products`. Removing a feature is not the same instruction as destroying
the data behind it, and only one of the two can be undone.

### Gone from the showroom

- **Screens deleted:** `IMerchandise.tsx/.css`, `MerchandiseCatalogue.css`,
  `PanelConcepts.tsx`, `PanelPage.tsx/.css`, `PanelSheet.tsx/.css`, and the
  admin `AdminPanels.tsx`. Routes `/merchandise`, `/merchandise/concepts` and
  `/merchandise/panel/:id` are gone; the catch-all sends an old link home.
- **Registry:** `imerchandise`, `bathware` and `faucet` are out of `MODULES`
  and the `ModuleId` union, so the home carousel, the sidebar, the studio rail
  and the iMeta showroom all follow from the one list. Home now shows six
  studios: Product Portfolio, iCollection, iMockup, iShelf, Decode Corner, iMeta.
- **Decode Corner** loses its "Panel concepts" nav item and quick action.
- **Free Style** loses "opened from a panel": `fromPanelId` and
  `loadFromPanel` are out of the design store, and the header no longer
  claims a panel origin.
- **Share** loses the `panel` section kind — frontend type, `ShareFlow`
  rendering, the backend's `shareSectionSchema`, the PDF's `panelPages`, and
  the client landing page's panel branch. An old share bundle holding a panel
  section is now refused by the schema rather than rendered as a blank page,
  and there is a test saying so.

### Gone from the backend

`panels` / `panelProducts` tables and `PanelRow`; the `panel` asset kind (with
its recipe) and `/attach/panels/:id/image`; `updatePanel`, `setPanelProducts`,
`attachPanelImage`, `getPanel` (repo and cache), `ApiPanel`; panel counts in
`productReferences`, asset coverage, `assetTargets`, the catalogue payload and
fingerprint, the seed, and the startup log.

`src/data/panels.js` held the seeded moodboards as well as the panels, so it
became `src/data/boards.js` with the moodboards only. It used `mulberry32`,
which lived in the deleted half — `catalogue.js` now exports its copy instead
of the two files each keeping one. **Verified**: the regenerated boards are
byte-identical to the six the database already serves, so the demo boards did
not shift.

### Verified

189/189 backend tests (panel fixtures updated, plus the new "an old panel
share is refused" case); frontend build clean; `/api/catalogue` no longer has
a `panels` key; at 1180×820 Home lists exactly the six studios, `#/merchandise`
lands on Home, the admin rail has no Display panels and the overview no panel
task or tile, Decode Corner has no panel entries, and iMeta still walks. Zero
console errors throughout.

The bundled offline snapshot (`frontend/src/data/catalogue.snapshot.json`)
still carries its old `panels` array — nothing reads it. `npm run sync:catalogue`
regenerates the snapshot when the owner wants it refreshed.

## §93 — a tile takes as many photographs as it has

The owner: *"a single product can have multiple tile photo — for now only the
single photo is available to add."*

The gallery added in §91 existed, but it was folded away inside **More images ·
optional** and disabled until the tile had been saved ("Save first"). What the
admin saw was one square. So the photographs came out of the drawer and became
the first thing the editor shows.

### One strip, in the editor

**Photos** now lists every photograph a tile has, in order: the face, the rest,
then **+ Add more**. The file picker takes several at once.

- The **first is the tile's face** (`imageKey`) — the card, the PDFs, every
  floor and wall in iMockup — and is marked "On the card". The rest are gallery
  rows the portfolio stacks.
- **Removing the face promotes the next photograph into it**, so a tile that
  still has photographs never falls back to the generated face.
- **A tile that does not exist yet** queues its photographs ("On save") and
  uploads them the moment it is created — the old "Save first" block is gone.
- Photographs save as they are added; fields still save on Save. The note under
  the strip says which of the two is happening, and the header comment explains
  why: a file is not a field, and holding a dozen until the button is pressed
  risks losing the lot to one failure.
- A part-failed batch leaves exactly the un-uploaded files queued (`done`
  counts only what landed), rather than dropping them all.

### And on the grid card

A photographed tile now offers **Add more** rather than the dead text "Photo
added", and both the button and the card's drop target take several files —
drag a tile's whole folder onto its card. The first fills the face if it is
empty, the rest join the gallery, through the same `attachPhotos` the editor
uses, so the two cannot drift.

### Verified live, then removed

At 1180×820: three photographs queued on a NEW tile all showed "On save"; after
Add tile the server held face + 2 gallery rows. Reopening showed the strip of 3
with "On the card" on the first. Adding a fourth uploaded on the spot and left
the face alone; removing the face left 3 and promoted the second (server agreed:
its `imageKey` became the old gallery[0]). The portfolio panel stacked all three
distinct photographs. The scratch tile and its four uploads were then deleted —
catalogue back to 235. Build clean, 189/189 backend tests, zero console errors.

## §94 — iMockup becomes TTMockup: a gallery of mockup pictures

The owner: *"redesign the imockup … rename it as TTMockup … the image of the
mockups (each image will have the category … living room, bathroom, kitchen)
… a floating details button (which will show the description of the mockup)
on the bottom right. The admin portal should have + for adding the image of the
mockup … i dont want the surfaces so remove that completely … category,
story (name it as description), Name."*

### What a mockup is now

A picture, a name, a category and a description. Nothing else. It is still the
`rooms` table and `/api/admin/rooms` underneath, so share links and asset keys
minted earlier keep resolving; everywhere a person reads it, it is a mockup.

### Surfaces — removed completely

Masks, "opens with", laying a tile into a room, saved room arrangements, the
generated fallback room and its palette/props/horizon, the materials-per-surface
rule and endpoint. Gone from schema, API, admin and showroom.

- **Migration:** `backend/scripts/migrate-ttmockup.ts` (hand-written, re-runnable;
  `drizzle-kit push` would have offered "rename story → description" as a
  drop-and-add). Renames `rooms.story → description`, drops `horizon`, `palette`,
  `props`, drops `room_surfaces` and `saved_rooms`.
- **Backed up first**, to `backend/.data/ttmockup-backup-2026-09-18.json` (5 rooms
  as they were, 14 surface rows, 0 saved rooms, 8 mask asset rows) and the 8 mask
  PNGs themselves to `backend/.data/ttmockup-masks-2026-09-18/`. Only after every
  copy was on disk were the mask files deleted from storage.
- Every mockup kept its text (description lengths matched before and after).
- The Product Portfolio's **room strip** went with it — it laid the picked tiles
  into rooms — and so did the per-tile **checkbox** whose only job was feeding it.
- "See it in a room" doors (iCollection drawer, Material shelf, Decode Corner)
  now read **Room mockups** and open TTMockup: there is no longer a tile to lay.
- Stale `product.surface` reads left over from §91 (share page, PDF spec table,
  PDF cards, the generated tile face) now read `finish`.

### TTMockup (`screens/TTMockup.tsx`, `TTMockup.css`)

The cinematic hero-and-deck layout stays. Changes:

- Only mockups **with a picture** are shown; one without has nothing to show.
- **Details** — a floating button bottom right, on the title's line, clear of the
  deck. It opens a glass card anchored to the same corner: category (with its
  icon), name, the description (line breaks kept), and a note when a 360° view
  exists. Stays open while stepping through mockups; Escape closes it.
- **Upright pictures** are shown whole over a blurred copy of themselves instead
  of being cropped; landscape fills the screen. Decided on load (ratio < 1.2).
- Deck cards show the category under the name; search covers the description.
- Picture | 360° switch is unchanged and only appears when a panorama exists.
- Empty catalogue → "No mockups yet" with a door to Admin → TTMockup.

### Admin → TTMockup (`screens/admin/AdminMockups.tsx`)

Route `/admin/mockups` (the old `/admin/rooms` redirects). Sidebar: **Mockups**.

- The first card is **+ Add a mockup**. Dropping a picture on it opens the
  editor with the picture in place.
- The editor (the tile editor's side sheet, reused): **Picture** (drop or tap;
  whole-picture preview; uploads on save), **Name**, **Category** (typed, or one
  tap on the categories in use plus Living room · Bedroom · Kitchen · Bathroom ·
  Dining · Outdoor · Commercial), **Description** ("shown when Details is tapped").
- **Add mockup** creates it, uploads the picture and attaches it in one go. A
  failed upload keeps the mockup and the chosen file, and Save retries only the
  picture.
- A category typed as "  bathroom " is filed under an existing "Bathroom" (server
  side), so the showroom's filter never splits one kind of room in two.
- **Delete** removes the mockup and its picture files, after a confirm that says so.
- Mockups without a picture are marked "No picture yet — not shown in TTMockup".

### Backend

- `POST /api/admin/rooms` {name, category, description?}, `PATCH` partial,
  `DELETE` → `{ deleted, filesRemoved }`.
- Mockup pictures may now be **portrait**; the rule is 1600px on the longer side.
- Replacing or removing a mockup's picture or 360° **deletes the file it held**
  (unless something else points at it) — replaced pictures used to linger in the
  bucket with no screen listing them.
- The 360° sphere (`PanoSphere`) is look-only: no mask overlays, no tap-to-surface.
- Share: a mockup section is `{ kind: 'room', roomId }`; old `assignments` are
  stripped. The share page shows the picture and description; the PDF, the
  description.

### Verified

176/176 backend tests (surfaces, saved-rooms and room-photo suites replaced by
`tests/mockups.test.ts`). Frontend `tsc` and `npm run build` clean. Live at
1180×820: added "ZZ Test Bathroom" through the **+** with a portrait picture
(POST 201 → upload 201 → attach 200, toast "added to TTMockup", new Bathroom
chip); TTMockup showed 2/2, the upright picture whole over its fill, Details with
both description lines, no 360° switch; the Bathroom filter gave 1/1; deleting it
from the editor returned `filesRemoved: 1`. Live data back to 5 mockups, one
picture file (in use), no mask files, 235 products. Zero console errors across 11
routes after a fresh load.

### Left for the owner

Four sample mockups (Open Kitchen, Quiet Bedroom, Restaurant Floor, Office
Reception) have no picture, so TTMockup shows only Living Room until pictures are
added or those four are deleted. Living Room is filed under "hall".

## §95 — TTMockup scrolls sideways; a mockup lists its tiles

The owner: *"remove these preview of the mockups so make it horizontal scroll
… the details button placement i have not satisfied … change the colour of the
button and add the hover colour also … in the admin page add … the tiles used
in the mockup … if user click more detail it will fetch the tile used in the
mockup and show the tiles alone from the product portfolio … make the
navigation between the pages properly."*

### TTMockup (`screens/TTMockup.tsx`, `TTMockup.css` — rewritten)

- **No thumbnail deck.** Each mockup is a full-screen page in a horizontal
  scroll-snap track: swipe on the iPad, arrows either side of the position
  pills, ← → keys, or one mouse-wheel notch per mockup. Only the current
  mockup and its neighbours load their picture.
- **Details** sits bottom right on the title's line (title bottom left, same
  baseline), clear of everything. It is now the screen's one **gold** control —
  gold fill, dark ink; hover lifts it 2px into a lighter champagne gold. Open,
  it steps back to a gold outline and hands the fill to **More details** in the
  card, so only one gold button shows at a time.
- The card: category, name, description, **Tiles used** (thumbnails and names;
  a tap opens that tile's product panel), and **More details · N tiles in the
  Product Portfolio**. No tiles listed → no More details.
- 360° still locks the track while the sphere is up (a drag turns the room);
  the arrows still move on.
- The stylesheet was rewritten rather than patched: it had one override per
  deck adjustment, and none of them applied without a deck.

### Where you are is in the address

`#/mockup?m=<id>` follows the mockup on screen (replaced, not pushed), and the
screen follows the address — so returning from the Portfolio by its banner, its
header back button or the browser's back button lands on the same mockup. A
bug found while testing: resetting to the first mockup "after the first run" of
a filter effect broke under React's double-run of effects in development; it
now resets only when the category or search actually changed.

### The Portfolio showing one mockup's tiles (`screens/IPanel.tsx`)

`#/panel?mockup=<id>` shows only that mockup's tiles, in the admin's order
(unless a sort is picked). Facet filters stand aside — they would silently hide
tiles the client was just told about — and search still narrows. A banner names
the mockup (thumbnail, "Tiles used in", category · count) with **Back to the
mockup** and **Show all tiles**; the header's back button reads **TTMockup** and
does the same.

### Admin → Mockups

A **Tiles used** section in the editor, using the existing `ProductPicker`
(search by name or code, chosen tiles pinned as chips, up to 60). Cards show
"N tiles used". `ProductPicker` gained `label` and `emptyNote` props.

### Backend

- New `room_products` (room_id, product_id, position), cascading from both
  sides; `scripts/migrate-mockup-tiles.ts` created it on the live database.
- `ApiRoom.productIds` in the catalogue (published tiles only), in `getRoom`
  and in `/api/assets/targets`. POST/PATCH `/api/admin/rooms` take
  `productIds`; an edit without it leaves the list alone; a tile that does not
  exist is refused by id, before a new mockup is created.
- A tile's references now count mockups, so deleting one used in a mockup
  offers "Hide instead" like a brochure or video would.

### Also

The Portfolio boards' masthead read "VARMORA / TILES + BATHWARE" — hardcoded,
and Bathware was removed in §92. It now shows the tile's own brand and "TILES".

### Verified

179/179 backend tests (three new: order and replacement of the tile list, an
unknown tile refused without leaving a mockup behind, mockups counted as uses
and hidden tiles hidden). Frontend build clean. Live at 1180×820 with a scratch
mockup of 3 tiles added through the "+": three full-width slides, no deck;
arrow, keys and scroll move between them with the address following; Details
card listed the 3 tiles; a tile opened its product panel; More details showed
exactly those 3 boards with the banner; all three ways back returned to the
same mockup; Show all tiles → 235. Scratch mockup deleted (`filesRemoved: 1`);
the owner's 6 mockups, 2 picture files and 235 tiles untouched; zero console
errors across 8 routes after a fresh load.

## §96 — Decode Corner becomes TT Moodboards: boards, AI mockups, the client's room

The owner asked for Decode Corner to become **TT Moodboards** with Moodboards,
Free Style and Try IVA Custom, plus **Rendered Mockups** where Free Style and
IVA results are kept. Every board is built on one horizontal page:

    tiles + filters → the board → a panel per tile → actions → mockups → share

### The screens (`screens/TTMoodboards.tsx`, `screens/RenderedMockups.tsx`)

- `/deco` — four doors: Moodboards, Free Style, Try IVA Custom, Rendered Mockups.
- `/deco/moodboards` — every moodboard, each with **Share**; admins also get
  **+ Create moodboard**. `/deco/moodboards/new` and `/:id` are one route, so a
  first save moves the address to the board's id without losing anything.
- `/deco/freestyle`, `/deco/iva` — the builder in those modes.
- `/deco/rendered` — TTMockup's layout for kept renders: sideways, the gold
  Details (description, which tile went where, tiles, More details, Share,
  Delete for its maker or an admin), a Free Style / IVA filter, `?m=` in the address.
- Old addresses `/deco/moodboard` and `/deco/materials` redirect.

### The builder (`components/tt/BoardBuilder.tsx`)

One component, three modes. Tap a tile (search + Category / Finish / Colour /
Collection filters; the list scrolls inside its column) and it lands on the
board (a collage laid out per count, up to 8 tiles), and a panel opens to the
right with everything the Portfolio knows: brand, category, collection, finish,
every size, thickness, pattern, price, description, Full details. **Order
matters**: first tile = Floor, second = Walls, third = Feature wall, rest =
Accents; each panel moves its tile earlier or later.

- **moodboard** (admins): name, **Save moodboard**, **Add mockup** (their own
  picture → TTMockup, with the board's tiles as "tiles used"), **Create mockup**
  (AI → approve → name + category → TTMockup), Share, Delete (not seeded
  boards). Anyone else sees a saved moodboard read-only with Share.
- **freestyle**: **Create mockup**; approved mockups line up to the right, each
  with a tick, and **Share board + N** sends the board, its tiles and the
  ticked mockups.
- **iva**: the same, after **Add a photo of the room** (a room at home, or one
  under construction; 800px is enough).

### The AI dialog (`components/tt/AiMockupDialog.tsx`)

Describe (typed, **Speak** via the browser's speech recognition, **Read aloud**
via speech synthesis, or an example) → **Generate** → preview with **Discard /
Regenerate / Swap tiles / Approve**. Swap rotates which tile goes on the floor,
walls and feature wall and asks again. Each new preview replaces the last on
the server. Closing with an unapproved preview discards it.

### Backend

- `src/ai/imageGen.ts` — one adapter, plain HTTPS, no SDK: **Gemini**
  (`gemini-2.5-flash-image` by default) or **OpenAI** (`gpt-image-1`, edits
  endpoint with every tile as a reference image). Chosen by `.env`
  (`GEMINI_API_KEY` / `OPENAI_API_KEY`, `IMAGE_AI_PROVIDER`, `IMAGE_AI_MODEL`),
  read at call time. `IMAGE_AI_PROVIDER=mock` composes labelled SAMPLE
  pictures locally — the tests use it. Provider errors come back readable
  (bad key → "check the API key", 429 → "at its limit").
- `src/ai/mockups.ts` — placements and the prompt (keep the client's room and
  camera for IVA; copy each tile exactly; real sizes, fine grout). References:
  the tile's photo, or its generated face rasterised when it has none.
- `renders` table (`scripts/migrate-renders.ts`) — drafts and kept mockups,
  with tiles, placements, room photo, board id. Drafts older than a day are
  cleared. 40 generations per person per hour.
- `routes/renders.ts` — `/api/ai/status`, `/api/renders/room-photo`,
  `/generate`, `/:id/approve`, `DELETE /:id`, `GET /renders`. A moodboard
  render needs an admin; approving it creates the TTMockup mockup
  (`createRoom` + `attachRoomRender`) and removes the render row.
- Moodboard designs (create/change/delete) are **admin-only**; Free Style
  designs stay anyone's.
- Share: a `render` section. The page shows its picture, description, placements
  and tile cards; the PDF embeds the picture (WebP → JPEG) with "which tile went
  where" and the tiles' specs, and uses the first mockup as the cover.
  A draft or deleted render is refused at share time.
- `processImage` takes a server-only `minLongSide` (AI output keeps its size;
  IVA photos need 800px). Kept renders count as "in use" in `deleteAsset`.

### Also fixed on the way

- **Sharing was broken app-wide**: `useShareStore` posted with a plain `fetch`
  and no token, and `/api/share` requires sign-in, so every Generate QR got
  "Sign in to continue." It now posts through `api()`.
- **WhatsApp** beside the QR (with an optional number) — the message carries
  the share page link, which has the PDF download.
- A one-tap `shareNow(sections, title)` goes straight to the QR without
  touching the owner's share tray.
- `.btn` styles lived in the old Moodboard sheet; moved to `styles/app.css`.
- Rendered Mockups briefly rewrote `?m=` to the first mockup while its list was
  loading; the position now arrives with the list.
- The Portfolio's "only these tiles" view also takes `?tiles=…&title=…&back=…`.

### Removed

Decode Corner's canvas Moodboard and Free Style editors, the procedural IVA
scene, the Material Shelf, `DesignCanvas`, `IvaScene`, `TileSurface` and
`data/iva.ts`. Copied first to `.archive/decode-corner-2026-09-19/` (the
project has no version control). The design store stays — Account tools
still counts designs with it.

### Verified

188/188 backend tests (9 new in `tests/renders.test.ts`, on the sample
generator). Frontend `tsc` and build clean. Live at 1180×820 with
`IMAGE_AI_PROVIDER=mock` added to `.env` for the walkthrough and removed after:
Free Style board of 3 → generate → regenerate → swap (Fumo Beige onto the
floor) → approve ×2 → side by side, ticked → untick one → Share → QR +
WhatsApp with exactly board + 1; the share page and a 6-page PDF with the
picture, placements and tiles. Moodboard: create → save (address moved to the
id) → AI → approve with a category (refused without) → in TTMockup with its 2
tiles; Add mockup → TTMockup. IVA: Create disabled until the room photo →
generate on it → kept. Rendered Mockups: filter, arrows, Details, More details
→ Portfolio with 3 tiles → back to the same mockup. Everything made was deleted
(6 mockups, 7 moodboards, 2 picture files, 235 tiles, 0 renders — as before);
zero console errors across 11 routes after a fresh load.

### For the owner

- **Add an AI key** to `backend/.env` — `GEMINI_API_KEY=` or `OPENAI_API_KEY=`
  — and restart the backend. Until then Create mockup is disabled with a
  message saying exactly that.
- Speech input needs a browser with speech recognition (Safari on iPad, Chrome).

## §97 — several admins: Activity with reasons, join requests, availability, light mode

The owner: many admins add to the catalogue, so every addition, change and
removal must show **who** did it, and a change or removal must carry a
**reason** the other admins can read. Admins set a tile's **availability**
in the Product Portfolio. Normal users and admins sign in with a username and
password, and **an admin accepts** a new user's request. Keep it simple. An
admin panel lists the actions. And a **light mode** in the given palette.

### Activity (who, what, when, why)

- New `activity` table (`backend/scripts/migrate-activity.ts`, run on the live
  DB): time, actor (id, "Name (username)", role), action, item type/id/name,
  reason, and `changes` as `{field: [before, after]}`.
- `backend/src/activity.ts`: `record()` never throws (the change already
  happened); `requireReason(req, doing)` refuses with 400 "Say why you are …";
  `diff()`; `listActivity()` with `before` paging, person, type, action, a
  plain-words `group` (added / changed / removed) and text search.
- **Adding needs no reason; changing or removing does — enforced by the
  server**, so a screen that forgets to ask cannot skip it. Covered: tiles
  (edit, hide/show, delete, photos in/out/replaced, texture, room shot),
  collections, brochures + their PDF, videos + their film, mockups + picture,
  360° views, moodboards (edit/delete), kept rendered mockups, loose files, and
  accounts (edit, role, disable/enable, password reset, delete, decline).
  Filling an empty slot counts as adding.
- Saving something **unchanged** needs no reason and writes no line (tile,
  mockup, collection editors skip the request; the moodboard route compares
  before writing).
- The reason travels in `X-Change-Reason` (URI-encoded, so any language).
  Frontend: `api(..., { reason })` or `withReason(reason, () => …)` for a Save
  that makes several requests.
- **The "Why?" prompt** (`components/ReasonPrompt.tsx`, mounted once in the
  App shell): `await askReason({ verb, what, confirm, danger, detail, quick })`
  → the text or null. One-tap quick answers per verb, a free-text box, and a
  confirm button that names the action. It replaced the separate "Delete?"
  confirm cards, so deleting is still one dialog.
- **Admin → Activity** (`screens/admin/AdminActivity.tsx`): a day-by-day list;
  each line says it as a sentence ("Asha deleted the tile Salina White"), shows
  the reason as a quote and every field that changed as before → after
  (₹1,200 → ₹1,350, Not set → Low stock). Filters: search, All / Added /
  Changed / Removed, person, kind of thing; "Show older activity".
  The Overview shows the latest six.

### Accounts: requests to join

- `users.status` (`active` | `pending`). Sign-up is now **Request access**
  (name, username, password): it waits and cannot sign in ("Your request to
  join is waiting for an admin…", only after the password matches) until an
  admin approves it. The very first account on an empty system still becomes
  the admin.
- **Admin → Users** shows "Waiting for approval" at the top: Approve as User /
  Approve as Admin / Decline (with a reason; the request is removed). The Users
  item in the admin nav carries a count; the Overview lists it first under
  Needs attention.
- The role the database calls `owner` reads **User** everywhere.
- The sign-in sheet: Sign in (username, password) → "New here? Request access"
  → "Request sent" with the username to use once approved.

### Availability

- `products.availability` (Not set / In stock / Low stock / Out of stock /
  Made to order) and `availabilityNote` (≤120 chars, "About 40 boxes").
- Tile editor: one-tap chips beside the price, note appears once a state is
  chosen. Portfolio: a badge on the tile's board, a coloured line in the
  product panel, and an **Availability** filter in the rail (appears once any
  tile has one; sage for In stock).
- The product panel also has the **✨ Wanna try AI?** sage pill: Free Style
  opens with that tile already on the board (`/deco/freestyle?tile=<id>`).

### Light mode

- `:root[data-theme="light"]` in `styles/tokens.css` with the owner's palette:
  Alabaster `#F9F8F6` canvas, Studio White `#FFFFFF` cards and rails,
  Terracotta `#D97452` accent (buttons, active and selected), Sage `#7A8F75`
  positive states, Charcoal `#2B2D2F` text and lines, Linen Gray `#8C8E90`
  muted meta. Secondary text is charcoal at 75% (`#5F6164`) so it still reads.
- Toggle: sun/moon in the Home top bar and at the foot of the admin rail;
  remembered on the device (`hybrid.theme`), applied before first paint (an
  inline line in `index.html` and `applyStoredTheme()`).
- ~300 hardcoded colours became tokens: golds → `--accent*`, white hairlines
  → `--line`/`--line-strong`, faint white fills → new `--fill-faint`/
  `--fill-hover`, grey text → `--ink-soft`/`--ink-faint`, dark panels →
  `--ground-raised`. Dark mode resolves to the same colours. What tokens cannot
  reach is in `styles/light.css`: captions on photographs keep light text,
  studio cards use their tint mixed into white, the portfolio panel is white.
- **Present mode stays a dark stage in both themes** (cast to a display).
  TTMockup, the panorama viewer and the laying planner are photo/tool stages
  and keep their dark glass.

### Fixed on the way

- The design store re-sent every moodboard to the server on each sign-in —
  once moodboards needed a reason, that became a loop of 400s. It now syncs
  Free Style designs only (moodboards live in TT Moodboards and arrive with
  the catalogue).
- Signed-out visitors to TT Moodboards no longer fire `/api/ai/status` and
  `/api/renders` (two 401s in the console).

### Verified

197/197 backend tests (8 in the new `tests/activity.test.ts`; the sign-up
tests rewritten for requests). Frontend `tsc` and build clean. Live at
1180×820 in light and dark: Home, Portfolio (+ panel, filters), iCollection,
iShelf, TT Moodboards, Free Style, Admin Overview / Users / Activity / Tiles.
Walked through with a throwaway admin and a throwaway request: decline with a
quick answer → a throwaway tile added → price and availability changed with a
reason (badge, panel line, "Wanna try AI?" → Free Style with the tile) →
deleted with a typed reason → all four lines in Activity with before → after.
Everything made was removed afterwards, including its Activity lines: the live
DB has the 3 real accounts, 235 tiles and an empty history.

### For the owner

- Change the admin password you pasted earlier, and rotate the R2 and Resend
  keys (both appeared in chat).
- Anyone can now ask to join; nobody gets in until an admin approves them.

## §98 — TT Moodboards as a dealt deck; share screen on glass; clearer edges

The owner: fix the share screen's buttons; make the share page light and
semi-transparent; borders were hard to see, so give buttons, pages, panels
and hovers clear colours and some motion; rebuild the TT Moodboards landing as
the card design they supplied (images in `Images/`), without Favourites /
Share / Present, with the cards rotating over one another as you scroll.

### TT Moodboards landing — `components/tt/CardDeck.tsx`

- The four supplied cards, converted to WebP in `src/assets/tt/` (≈150 KB each
  from 2.5 MB). "Render mockup menu card.png" had a checkerboard painted in
  instead of transparency; it was keyed out (flood fill from the edges over
  cool neutral greys, then trimmed).
- A horizontal deck with native scroll + snap. Every scroll frame writes each
  card's distance from the middle (`--d`, `--a`); CSS turns that into rotation,
  lift, scale and stacking, so the middle card sits on top and its neighbours
  tuck in behind, turned and tilted. The picture inside drifts against its card
  and the tinted sheet behind shifts (parallax). Dealt in once on arrival.
- Swipe on the iPad; a wheel notch or an arrow key moves exactly one card; a
  side card comes to the middle on the first tap, the middle one opens. Dots
  show where you are. Opens on Free Style, as in the design.
- `ModuleHeader` takes `plain` to leave out Favourites / Share / Present; the
  title is centred over the deck.

### Share

- The QR step's buttons (Close / Open the client's page / Done) used to float
  at a fixed height and sat on the WhatsApp row; they now follow the content in
  one row, and the code shrinks first on a short screen.
- The whole share flow is frosted glass over the screen it came from — light in
  light mode, smoked in dark. Close is neutral, "Open the client's page" is an
  accent outline, Done is the filled accent; all lift on hover.
- The client's page (`/s/<id>`) now uses the owner's palette, is always light,
  has frosted top and bottom bars and a terracotta Download PDF.
- **Fixed:** on that page every tile face took the FIRST tile's colour (all
  inline SVGs used `id="g"`); ids are now per tile (`render/tileFace.js`).

### Edges, hovers, motion — `styles/elevate.css`

- Light-mode lines are clearer (`--line` .14, `--line-strong` .24); dark a
  touch too. New `--line-hover` (accent edge) and `--ring` (focus).
- One shared behaviour, in `:where()` so a screen's own styles still win:
  controls take the accent edge and lift a pixel on hover, settle when pressed,
  show a ring on keyboard focus; primary buttons glow in their colour; cards
  lift; card grids deal in; sheets have an edge and a float shadow in light
  mode; each screen fades in (opacity only, so fixed drawers stay anchored).
- `@keyframes fadeUp` was referenced by the share flow but never defined; it is.

### Also fixed

- Moodboards list: the Share pill was cut off — a fixed-height grid squeezed its
  rows; rows are now as tall as their cards.
- Home / iCollection row arrows are white with an edge in light mode.
- Rendered Mockups with nothing in it was a black screen in light mode; its
  empty state is now light (with pictures it stays a dark photo stage).

### Verified

197/197 backend tests; frontend `tsc` and build clean. Live at 1180×820 in
light and dark: the deck (start, a wheel notch → next card, a mid-scroll
frame), the Moodboards list, the share QR step and steps view, the client
page, Home, iCollection, Try IVA Custom, Rendered Mockups. A throwaway user and
the one share it made were removed afterwards.

## §99 — TT Moodboards builder: darker edges, scrolling tile panels, dropdowns

- **Header:** every TT Moodboards screen (list, builders for Moodboard / Free
  Style / Try IVA Custom, a missing board) uses `ModuleHeader plain` — no
  Favourites, Share or Present.
- **Darker edges** in light mode: `--line` .20, `--line-strong` .34. The tile
  picker's faces, the filter pills, a panel's face, its buttons and its spec
  table all take the stronger edge; the spec table alternates rows.
- **Tile panels scroll vertically.** A column's pieces were being squeezed to
  fit — the spec list lost its last rows and the search box shrank to a strip.
  `.bb__col > * { flex-shrink: 0 }`; only the tile grid gives way
  (`flex: 1 1 0`), and a panel now scrolls to show every spec, the whole
  description and Full details.
- **Filter dropdowns:** options were `background: var(--charcoal)` with ink
  text — charcoal on charcoal in light mode, so the list looked empty. Options
  are now `--ground-raised` / `--ink` in both themes.
- **Create mockup** no longer sits silently grey: signed out it says AI mockups
  need an account (with Sign in); with no tiles it says to tap some first.

Verified at 1180×820 (light): Free Style with three tiles (picker, board, three
panels scrolled, actions), a moodboard opened read-only, and as a throwaway
admin the new-moodboard builder and the Add mockup dialog — nothing saved; the
admin was removed. Frontend `tsc` and build clean.

## §100 — moving along the builder row; dark, bold edges everywhere

- **The row could not be left from a tile panel.** `overscroll-behavior:
  contain` on the panels (§99) stopped a sideways swipe from reaching the row.
  Removed. And for a mouse or trackpad, the builder track now takes a
  vertical wheel: a panel scrolls while it still has somewhere to go, and at
  its end — or over anything that does not scroll — the wheel moves the row
  sideways. A sideways swipe always moves the row.
- **Section bar** in the header's right side (empty on TT Moodboards screens):
  ‹ Tiles · Board · Details · n · Save & mockups (or Mockups / Share) · Results ·
  Share ›, lit for the column in view; tapping one scrolls straight to it.
  Columns carry `data-nav`; the bar lives in `BoardBuilder`.
- **Dark, bold edges** (light mode): `--line` #3A3C3F and `--line-strong`
  #2B2D2F — the palette's Soft Charcoal — at 1.5px on containers and controls
  (`styles/elevate.css`; width only, so dashed edges stay dashed). Row
  dividers inside lists and tables moved to a new `--line-divider` (charcoal
  30%) so a list does not become a spreadsheet; the builder's scrollbars use it
  too. Portfolio boards are outlined; the header switches have a visible track
  and knob.

Verified at 1180×820 (light): in Free Style with three tiles — the bar jumps to
Mockups and Details and lights the right item; a wheel over a panel scrolls the
panel first (row unmoved), then carries on sideways; a sideways wheel over a
panel moves the row; a wheel over the board moves the row. Home, Portfolio, the
deck, the Moodboards list and iCollection checked for the new edges. Build clean.

## §101 — the Moodboard builder as a samples table; Favourites, Present and the tray removed

### The builder (`components/tt/BoardBuilder.tsx`, `.css` — rewritten)

Replicates the owner's drawing (`Images/Moodboard design.png`): one screen,
three columns, nothing scrolls sideways.

- **Tiles on golden shelves** — grouped by colour (Whites, Beiges, Greys…),
  three to a shelf with "View all n" to open the family; the ledge is
  `Images/wooden shelf.png` (cleaned of edge specks → `assets/tt/shelf.webp`),
  positioned under the tiles' feet with container-query units. Search, the four
  filters and a clear-filters button stay. Only the shelves scroll, with no bar.
- **The tray** — `Images/moodboard.png` → `assets/tt/tray.webp`. Samples lie on
  it with real shadows and a bevel, labelled "1 Floor · 2 × 2 ft" etc. (sizes
  from the tile's format, to the nearest half foot). Layouts for 1–8 samples;
  four is the drawing. **Tap or drag** a tile from the shelf onto the tray;
  drag a sample onto another to reorder; drag it back to the shelf to take it
  off. Pointer-driven: a finger holds briefly on the shelf (so a swipe still
  scrolls it), drags at once on the tray. Undo / Redo / Clear under the tray.
- **Selected Tile** — picture, name, code, role (with move earlier / later /
  take off), Finish · Size · Thickness · Surface · Application · Collection ·
  Price, description, and **More details** (the full product panel).
- **Actions in the header**, title centred: Moodboard (admin) — Add mockup ·
  AI mockup · Share (once saved) · delete (icon, saved and not seeded) · Save.
  Free Style / IVA — Room photo (IVA) · Mockups n · Share · Create mockup.
  Read-only — Share. A button that cannot act says why in a toast (sign in, AI
  not connected, no tiles, no room photo). Mockups made or sent open in a
  "Mockups from this board" sheet with the share ticks.
- The vertical-wheel-to-sideways handling and the section bar from §100 are
  gone with the sideways row.

### Removed across the app (the owner's request)

- **Favourites**: the header button, the star in the Home bar, hearts on the
  product panel, collection cards and product cards, the Account figure; the
  `/favourites` route now lands on Home. The screen is kept in
  `.archive/favourites-2026-09-20/` (it was deleted first and recovered from the
  session transcript — see memory "archive before delete").
- **Present**: the header button and Home's "Showroom mode". (Present mode's
  exit stays, harmlessly, for anyone already in it.)
- **The download / share-tray button** in the Home bar.
- **Variants** in the product panel.

Verified at 1180×820: tap three tiles, drag a fourth onto the tray, drag a
sample onto the first (order 1–4 rewritten), drag one back to the shelf
(removed), Undo; read-only moodboard; the admin header fits (no overflow);
dark mode. Home bar = theme + account; Portfolio header = Share; product panel
has no Variants and no heart; `/favourites` → Home. Build clean.

## §102 — samples arranged, cropped and sized; the tray on every Moodboard card

### On the tray (`components/tt/BoardBuilder.tsx`, `data/trayLayout.ts`)

- **Arrange by hand.** A sample is dragged anywhere on the tray; it is kept
  inside the rim, and the one being worked on sits above the rest. Dropped on
  the shelf it still comes off. **Arrange** (new, beside Undo / Redo / Clear)
  lays everything back in the standard arrangement, and while a board is still
  standard, adding or removing a tile re-lays it as before.
- **Crop.** "Crop" in Selected Tile puts eight handles on the sample — four
  corners, four edges — that resize it from that edge. The face fills the
  sample, so cropping shows more or less of the tile.
- **Tile size.** Selected Tile takes a size: the tile's own formats as chips,
  or width × height typed in ft, cm or mm. The sample takes that size's
  proportions and its label reads it ("4 × 8 ft").
- Undo and Redo cover every move, crop and size, as well as adding and removing.
- `data/trayLayout.ts` holds the arrangement in one place: rects in per cent of
  the tray floor, the standard layouts for 1–8 samples, and the conversions.

### Saved with the board, and shown everywhere

- A saved Moodboard keeps its layout: items store the rect as fractions with
  `tray: true` and the sample's `size`. Reopening a board restores it exactly.
  A board saved before this is laid out in the standard arrangement.
- **The Moodboards list** shows each board on its own small tray
  (`components/tt/MiniTray.tsx`), samples where they were placed.
- Sharing carries the layout, so the PDF matches the tray.

### Fixed

- **Moodboard PDFs drew an empty board.** The PDF reads item geometry as
  fractions (0–1) but boards were saved in per cent (0–100), so every sample
  landed outside the box. `drawComposition` now detects per cent and scales it,
  a tray board is drawn square on wood with the samples on its floor, and new
  boards save fractions.
- **An admin opening `/deco/moodboards/new` directly was bounced to the list**
  — the check ran before the session had been restored. It now waits until the
  session is known.

Verified at 1180×820: three tiles on, one dragged across the tray, cropped by
its corner handle (44% → 33% wide), sized to 4 × 8 ft (label and shape follow),
Undo stepped back; as an admin, a board saved with a moved sample, the list
card showing it on its tray, and reopening it restoring the placement; its
share PDF drawing the wooden tray with the samples on it. The test admin,
board and share were removed. 197/197 backend tests; build clean.


## §103 — the showroom's own colours, and the rooms behind the screens

The owner sent eight design sheets, all of one place: a lime-plaster wall in
afternoon sun, leaf shadows across it, oak and travertine below, and every
button cut from walnut. The app now lives in that room.

### The palette

The LIGHT theme was rebuilt in `styles/tokens.css`. It was Alabaster,
Studio White and Terracotta Clay; it is now taken out of the photographs:

    Sunlit Plaster #E9DCC5  the canvas
    Warm Cream     #FBF5EA  panels, cards, sheets
    Oat            #F1E7D5  wells and fields
    Walnut Amber   #9C6326  THE accent — every primary button, active tab,
                            selected filter (4.7:1 on its ivory text)
    Olive Leaf     #74875E  positive: In stock, AI ready
    Bark           #2E2720  text and borders
    Driftwood      #8D8175  muted meta

Shadows are cast by the same sun: warm brown, never grey. The dark theme is
untouched — it is what gets cast to a display, and a lit wall behind the
interface would be the brightest thing in the room.

The palette it replaced is kept whole in
`.archive/light-palette-2026-09-20/`, with a note on how to put it back.

### The rooms

`styles/scenes.css` (new) hangs the owner's photographs behind five screens,
in light mode only:

| screen | picture |
| --- | --- |
| TT Moodboards deck | the wall with its stone ledge |
| Moodboards, and all three builders | the plain sunlit wall |
| TTMockup and Rendered Mockups | the wall above a low oak table |
| Product Portfolio | the wall, a plant and a side table |
| iShelf | the wall and a travertine step |

The module header goes transparent on those screens, so the wall runs behind
it rather than a flat band being cut across the photograph. Everything that
carries words stays opaque cream: nothing is read against a moving shadow.

The pictures are in `assets/scene/` as WebP — 10–50 KB each, from the PNGs
in `Images/`.

### The mockup is hung, not projected

TTMockup and Rendered Mockups shared one dark full-bleed stage. In light mode
the picture now hangs on the wall in the oak frame from the sheets
(`assets/scene/frame.webp`, the PNG cropped to the wood):

- the frame is 2.0734 : 1 and its opening sits 6.53% in from the sides and
  11.77% from top and bottom; the picture is laid about 1% larger so its edges
  tuck UNDER the wood and no line of wall shows between them. The opening's
  rounded corners come free — they are cut into the frame's transparency.
- `.mkpic__window` (new) is what the picture is seen through: the whole slide
  on the dark stage, the opening in daylight, and it clips the blurred fill an
  upright picture sits on.
- the slide reserves the glass bar above, the title and pager below and the
  studio rail down the left, and the frame takes whatever is left.
- a 360° view keeps the whole slide: it is walked into, not looked at.
- the gallery's smoked glass — bar, rail, Details card, categories, pager —
  becomes warm cream with Bark words, by redefining the six local variables
  `.mkg` already carried (`--glass`, `--paper`, `--gold`…) plus the pieces
  that were hard-coded. Dark mode is exactly as it was.

### Cards and covers

- **The TT Moodboards deck**: its four papers were a blue, a green, a pink and
  a yellow. They are now olive leaf, walnut, clay and sun — the wall's own
  colours — and the middle card's pill is FILLED in its tone, as in the sheet,
  so the one card you can act on says so.
- **iShelf**: a catalogue cover is its tile under a veil that darkens to the
  foot to carry the title. That veil was nearly opaque, which on a sunlit wall
  turned every catalogue into a black slab. It now lifts: the top of the cover
  is the tile, the foot keeps enough shade for the words, and a brass hairline
  sets each one off from the wall.
- The share flow's frosted ground was pinned to the old Alabaster; it follows
  the token again.

### Fixed in passing

- **The admin's "delete" button in a drawer was unreadable**: charcoal words on
  a deep red. `.adrw__danger` takes ivory.

Verified at 1180×820 in light and dark: the deck on its ledge, the Moodboards
list, the Free Style builder, a saved board, both galleries (framed picture,
and the empty state), the Product Portfolio with a tile panel open, iShelf, the
share flow, and Home. Dark mode unchanged — full-bleed picture, no frame, gold.
Build and typecheck clean.


## §104 — the sample boards hang on a stand, and the catalogues on a rail

Two more design sheets: the Product Portfolio as a walnut stand with the
sample boards hung from brass hooks, and iShelf with its catalogues hung from
a dowel. Both are built from the owner's own artwork rather than drawn in CSS.

### Cutting the artwork

The two sheets — `Images/product portfolio pannel hanging frame.png` and
`Images/ttshelf hanging frame.png` — were exported with a transparency
CHECKERBOARD painted into them as real pixels, so the pieces that needed a
see-through background are keyed: inside the crop, anything neutral and light
becomes transparent and the wood and brass, both strongly coloured, stay.

Every horizontal piece is mirrored into a double-width tile. Both joins of a
mirrored tile are reflections of the same pixel column, so it repeats across a
screen of any width with no seam. In `assets/scene/`:

| piece | what it is |
| --- | --- |
| `rail-hooks` | the Portfolio's rail, its hooks and the light under it |
| `rail-foot` | the plinth the stand rests on |
| `rail-post-left/right` | the plain middle of each post |
| `shelf-bar` | a length of iShelf's dowel |
| `shelf-hook` | one brass hook with its own dowel |

### The Product Portfolio

`.wall__rail` was two thin gold bars. It is now the stand: posts down each
side, the hooked rail across the top, the plinth below. The boards hang
between them and slide BEHIND all four, so a board leaving the row passes
under the post rather than stopping short of it — while the first and last
rest inside the posts, which `scroll-padding` keeps true when the row settles.

The stand no longer fills the screen: it stands ON the floor, with a stretch
of the background photograph visible below the plinth, which is what makes the
boards read as objects in a room. The boards are a little narrower so six hang
at iPad width, and their fixings are brass now rather than steel — they were
drawn for the dark wall this board first lived on.

### iShelf

The catalogues used to stand on a plank. They hang now, from the same fitting:

- the DOWEL is drawn on the container as a repeating gradient at the row
  pitch, exactly as the plank was and for the same reason — it has to cross
  the column gaps and reach the end of the row even when the last row is half
  full. A round bar is a vertical gradient, and its tones are read straight
  off the sheet.
- the HOOK is the photograph, one centred over each cover.
- each cover takes a brass frame and swings a little when you reach for it.
- the format tag was grey type on black glass, invisible on a light cover in
  daylight; it is a copper chip now, green for a film.
- the two lines printed on a cover took their colour from the canvas, so in
  light mode charcoal words sat on the dark foot of the veil and vanished.
  They are ivory and brass, with a shadow.

Verified at 1180×820 in both themes: the Portfolio at rest and scrolled along
(boards passing behind both posts), iShelf's catalogues and films, and a
half-full row still getting a full rail. Build and typecheck clean.
