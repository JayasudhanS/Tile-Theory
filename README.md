# Tile Theory

Tile Theory is a digital tile experience platform that brings products,
collections, moodboards, mockups, catalogues, and virtual showroom experiences
into one place. Explore materials, visualize spaces, create designs, and present
ideas through an intuitive, client-friendly interface.

Premium iPad showroom presentation system. The owner drives an iPad cast to a
large display; the client watches, and leaves by scanning a QR code that gives
them an accurate PDF of everything they were shown.

Functional source of truth: `Tile Theory-app-flow.md` and the app-flow diagram.
Implementation notes and assumptions: [`ARCHITECTURE.md`](ARCHITECTURE.md).

```
Tile Theory/
├── frontend/     React 18 + TypeScript + Vite  (the iPad app, PWA)
├── backend/      Node + Express                (catalogue API · share · QR · PDF)
├── ARCHITECTURE.md
└── README.md
```

## Running it

Two terminals. **Start the backend first** — the frontend boots without it, but
catalogues, QR codes and PDFs need it.

```bash
# 1. backend  →  http://<your-lan-ip>:4000
cd backend
npm install
npm run db:push     # create tables (first run)
# add real tiles, collections and films in the admin portal (no sample data is loaded)
npm run dev

# 2. frontend →  http://localhost:5173
cd frontend
npm install
npm run dev
```

Backend details and API reference: [`backend/README.md`](backend/README.md).
Putting it on a server: [`DEPLOYMENT.md`](DEPLOYMENT.md).

### Tests

```bash
cd backend  && npm test        # API, auth, uploads, PDFs, migrations — on a throwaway database
cd frontend && npm test        # room queues, navigation data, components, accessibility behaviour
cd backend  && npm run typecheck
cd frontend && npm run typecheck
```

The backend suite builds its own database and upload folder and never touches
the development ones. Nothing in either suite calls a paid service (image
generation and email are stubbed), so a green run says nothing about those live
connections — see `DEPLOYMENT.md` → *After deploying: what to test*.

### Logins

Nobody uses the app without a login, and only an Admin makes them — there is
no sign-up and no "carry on without signing in". There are two roles: **Admin**
(everything, including the admin portal) and **Sales person**. Make the first
Admin from the command line, then make everyone else in **Admin → Users**
(name, username, password, role); a forgotten password is set again there.

```bash
cd backend && npm run auth:create-admin -- yourname
```

Open `http://localhost:5173`. For the real thing, open the **Network** URL Vite
prints on the iPad, and add it to the home screen to run it fullscreen.

### Why the LAN address matters

The QR code is scanned by the **client's own phone**, so the URL inside it must
be reachable from another device. The backend detects your LAN address and mints
QR codes against it automatically. Both devices must be on the same Wi-Fi. For a
real deployment set the public origin explicitly:

```bash
PUBLIC_URL=https://share.yourcompany.com npm start
```

A **production** server (`NODE_ENV=production`) refuses to start without a valid
public `https://` `PUBLIC_URL`, rather than print a QR code nobody's phone can
open.

## Dependencies and development servers

`npm run dev` (Vite) listens on every network interface so an iPad can reach it;
the dev servers carry known advisories that never reach a production build (see
`DEPLOYMENT.md`). Run them on a network you trust, never on the public internet.
Production dependencies of both packages audit clean.

## The catalogue is written down once

The **database** is authoritative (`backend/.data/hybrid.db`). The files in
`backend/src/data/` are now seed data only — they populate a fresh environment
and are not read at runtime.

The frontend does not keep its own copy either. It boots from a generated
snapshot so the app opens instantly and keeps working on weak showroom Wi-Fi,
then refreshes from the API when reachable:

```bash
cd backend && npm run sync:catalogue
```

`frontend/src/data/catalogue.snapshot.json` is a build artifact — never edit it
by hand.

## What works today

**Stage 1** — Home · iPanel (search, stacked filters, live counts) · Product
Information Panel · iCollection · Present Mode.

**Stage 2** — iShelf (in-app PDF viewer and video player) · Favourites ·
the Share → What to Include → Preview → Generate QR flow · the client's phone
page · PDF download.

**TT Virtual Showroom** (`/virtual-showroom`) — a Tile Theory flagship
showroom (reception rotunda, Tiles Collection gallery, and Living & Dining,
Kitchen & Bath and Bedroom Suites wings of room collections) and four finished rooms (living
room, kitchen, bedroom, bathroom) as connected 360° panoramas, walked like
Street View: drag to look, follow the floor arrows through doorways, room bar,
zoom and fullscreen. Viewing only — nothing in a room can be picked or edited.
The panoramas ship in `frontend/src/assets/showroom/` and were made with the
app's own image integration; to remake them (OpenAI gpt-image-2.x required):

```bash
cd backend
npx tsx scripts/generate-showroom.ts              # every room and viewpoint
npx tsx scripts/generate-showroom.ts kitchen      # one of them
npx tsx scripts/generate-showroom.ts --reprocess  # redo seam/pole finishing only
```

Each panorama also ships a sharp 2x version (`<id>-hd.webp`, made with
[Real-ESRGAN ncnn-vulkan](https://github.com/xinntao/Real-ESRGAN/releases)),
which the viewer swaps in where you stand on tablets and desktops. To remake
them, add `--hd`:

```bash
npx tsx scripts/generate-showroom.ts --reprocess --hd
```

**Real-ESRGAN** enhances every AI picture the app makes, too — mockups, and the
rooms added to the showroom. Download `realesrgan-ncnn-vulkan` (v0.2.5.0) for
your platform from the release page above and unzip it into
`backend/.data/tools/realesrgan/` (or set `REALESRGAN_BIN` to the executable).
Without it, pictures are still enhanced the plain way — 2× Lanczos with an
unsharp mask — and the app says "Enhanced 2× (sharpened)" instead of naming
Real-ESRGAN.

**Rooms from the studio.** When a mockup made from a Moodboard or Free Style
is approved, the person approving it is asked whether to add it to the
showroom, and under which category. Yes makes a matching 360° panorama of the
same room in the background and shows it under *Rooms from the studio*, sorted
by category. Its first reference is the room's tile layout drawn exactly in the
360° projection (every tile at its true size, every joint on its curve), the
approved picture the second — so the panorama keeps the tiles accurate. Any
room can be remade from inside it (*Remake 360°*).

After remaking one, check the arrows in `frontend/src/data/showroom.ts` still
sit on its doorways. The older walk-through of TTMockup's own mockups is the
Mockup Hall at `/meta`.

Still to come: iMockup (Stage 4), DECO COVER and iMerchandise (Stage 3),
AI Search and IVA (Stage 5). Doors to those modules appear in the Product
Information Panel labelled with the stage they arrive in, rather than silently
doing nothing.

## Assets still needed

The app is built so real assets drop in without redesigning screens, but it will
not look its best until they do (spec §29):

| Asset | Where it goes |
|---|---|
| Product photography + surface close-ups | replaces `frontend/src/components/TileImage.tsx` output |
| Catalogue videos | `backend/assets/videos/` (filenames recorded per film in the database) |
| 360° room photographs + surface masks | Stage 4, iMockup |
| Panel composition images | Stage 3, iMerchandise |

Tile faces are currently generated procedurally from fractal noise so the
showroom never looks empty. Catalogue PDFs are generated from catalogue data, so
every brochure is accurate by construction.
