# Tile Theory — How the App Flows

A plain description of what happens on screen, in what order, and why. No technology, no code — just the journey.

---

## 1. Who is actually using this

One person operates Tile Theory: **the owner (or a sales person)**.

The client never touches it. The screen is **cast to a large display** — a TV or projector in the showroom — and the client watches while the owner drives.

This single fact shapes the whole design:

- Everything on screen must be readable **from across a room**, not from arm's length.
- Controls, filters and menus live at the **edges**; the product, the room, the board sits **big in the middle**.
- There is a **Present Mode** — one tap hides every filter, button and panel, leaving only the visual on the cast screen. The owner taps once more to bring the controls back.
- The client leaves with something. That "something" is a **QR code on screen** that they scan with their own phone, which opens a page and gives them a **PDF to download**.

So the app has one arc, repeated in every module:

> **Show something beautiful → explain it → build on it → hand it over as a PDF.**

---

## 2. The story of the app in one line

The owner opens Tile Theory, finds a product, shows the client what it looks like, arranges it with other products into a design, and ends by putting a QR code on the big screen that gives the client a PDF of everything they just saw.

---

## 3. Home screen

The app opens on a **dashboard of six large picture cards**. No text-heavy dashboard, no statistics, no login clutter — it should look like the cover of a catalogue.

```
                        Tile Theory

    ┌────────────┐  ┌────────────┐  ┌────────────┐
    │  iPANEL    │  │ iCOLLECTION│  │  iMOCKUP   │
    │ Find a     │  │ Explore a  │  │ See it in  │
    │ product    │  │ collection │  │ a room     │
    └────────────┘  └────────────┘  └────────────┘

    ┌────────────┐  ┌────────────┐  ┌────────────┐
    │  iSHELF    │  │iMERCHANDISE│  │ DECO COVER │
    │ Catalogues │  │ Panel      │  │ Design &   │
    │ & videos   │  │ concepts   │  │ moodboards │
    └────────────┘  └────────────┘  └────────────┘
```

Each card: a name, one short line saying what it does, and a strong image. The owner should be able to tap the right one without thinking, mid-conversation, while a client is talking.

From any module, a **Home button** always returns here. The owner will jump between modules constantly during one conversation — the app must never trap them somewhere.

---

## 4. iPanel — finding a single product

**When it's used:** the client says "show me something in grey" or "what do you have in a large format?"

```
Home  →  iPanel
            │
            ▼
    Wall of product images
            │
    ┌───────┴────────┬──────────────┐
    │                │              │
  Search box     Filter rail     AI Search
  (name/code)    Collection      "dark grey
                 Type            stone tiles
                 Colour          600×1200"
                 Surface              │
                 Finish               │
                 Size                 │
    └───────┬────────┴──────────────┘
            ▼
    Grid narrows down live
            │
     Owner taps a product
            │
            ▼
    PRODUCT INFORMATION PANEL slides in
```

**What the owner sees:** a full-screen wall of tile images. Big pictures, small text. The name, code, collection, surface and size sit quietly under each image.

**Filters** live in a rail down one side and can be stacked — Grey + Matt + 600×1200 — with each active filter showing as a chip that can be flicked off individually. As filters change, the wall re-flows immediately. The client is watching this happen, so it needs to feel like sweeping products off a table, not like submitting a form.

**AI Search** is for when the client describes something rather than specifies it. The owner types or speaks the sentence, and the app shows what it understood as editable chips — "colour: grey · type: stone · size: 600×1200" — then shows matching products. If the app got it slightly wrong, the owner corrects a chip on screen instead of retyping. It only ever shows products that genuinely exist in the catalogue.

**New Tile** is a form only the owner/admin sees, for adding a product. Once added, it appears everywhere in the app automatically.

---

## 5. Product Information Panel — the piece that connects everything

This is not a module. It is a **drawer that slides in from the side**, over whatever the owner is already looking at. Tapping outside closes it and the owner is exactly where they were.

It opens from **every** module — iPanel, iCollection, iMockup, iShelf, iMerchandise, DECO COVER. Always the same layout, so the owner and the client both learn it once.

**Top half — the product**
Large image, and a close-up of the actual surface texture.

**Bottom half — the facts**
Name · Code · Collection · Type · Surface · Finish · Colour · Size · Thickness · Description · other available variants.

**Along the bottom — where to go next**

```
        PRODUCT INFORMATION PANEL
                    │
   ┌──────┬─────────┼─────────┬──────────┐
   │      │         │         │          │
  See    See      Add to    Add to    Share
  in a   its      Moodboard Free      (QR +
  room   collection         Style      PDF)
   │      │         │         │          │
   ▼      ▼         ▼         ▼          ▼
iMockup iCollection  DECO COVER      Share screen
```

This is the heart of the flow. A conversation never dead-ends on a product — from here the owner can always take the next step the client is asking for.

---

## 6. iCollection — exploring a family of products

**When it's used:** the client likes one tile and asks "what else comes with this?"

```
Home  →  iCollection
            │
            ▼
    Collection cards
    (big image, name, how many products, sizes available)
            │
    Owner taps one
            │
            ▼
    COLLECTION PAGE
      • full-width hero image
      • the story of the collection
      • gallery
      • available sizes and panel sizes
      • every product in the collection, as a grid
            │
    Owner taps a product
            ▼
    Product Information Panel
```

Same products as iPanel — just grouped by family instead of shown as one long wall. Useful when the pitch is about a look rather than a single item.

---

## 7. iMockup — seeing it in a real room

**When it's used:** the client can't picture it. "How would that actually look on a floor?"

```
Home  →  iMockup
            │
            ▼
    Room categories
    Living Room · Bedroom · Kitchen · Restaurant · Commercial …
            │
    Owner picks a room
            │
            ▼
    ROOM VIEW — a full 360° photograph of the interior
            │
    Owner drags to look around, pinches to zoom
            │
    ┌───────┴────────────────────┐
    │                            │
 Taps a surface            Taps a marker
 (floor / wall /           on a product
  feature wall)            in the room
    │                            │
    ▼                            ▼
 Material picker opens    Product Information
 → owner chooses a tile        Panel opens
 → the room updates
   with that tile on
   that surface
    │
    ▼
 Owner keeps swapping materials live
 while the client watches
    │
    ▼
 [ Save this room ]  →  Share screen (QR + PDF)
```

The room is a **photograph you can look around inside** — think of Google Maps Street View: you stand in one spot and turn to look in any direction, but you don't walk anywhere. The owner drags across the cast screen and the whole showroom rotates around them. Look up, look down, look behind — all fine. Take a step forward — that's not what this is.

Each room has a small number of surfaces prepared in advance to accept different materials — typically the floor, one or two walls, and a counter. The owner taps the floor, picks a tile, and the floor changes while the client is looking at it. That moment is the single most persuasive thing this app does, so the room list should start small and be genuinely good rather than large and mediocre.

A **Reset** returns the room to how it started, and **Present Mode** removes every control so only the room fills the cast screen.

---

## 8. iShelf — catalogues and videos

**When it's used:** "Do you have a brochure on that?" — and the answer needs to be on screen in three seconds, not emailed later.

```
Home  →  iShelf
            │
      ┌─────┴─────┐
      │           │
    PDFs        Videos
      │           │
      ▼           ▼
 Document      Video cards
 cards         (thumbnail,
 (cover,        title,
  title,        length)
  pages)          │
      │           ▼
      ▼      Plays inside
 Opens inside  the app
 the app        │
  • page turn   • play / pause
  • zoom        • timeline
  • jump to     • fullscreen
    a page      │
  • search      │
    inside      │
  • download    │
      │         │
      └────┬────┘
           ▼
   "Products in this catalogue / video"
           │
           ▼
   Product Information Panel
```

Everything opens **inside** Tile Theory. The app must never bounce out into a browser or a file viewer in front of a client — that breaks the illusion that this is one polished system.

Documents and videos are linked to the products they feature, so the conversation can go from a brochure page straight to the product, and from there into a moodboard.

---

## 9. iMerchandise — ready-made panel concepts

**When it's used:** the client wants inspiration, or the owner wants to open with something impressive rather than a filter screen.

```
Home  →  iMerchandise
            │
            ▼
    Gallery of finished panel designs
    (large images of arranged material compositions)
            │
    Owner taps one
            │
            ▼
    PANEL PAGE
      • the panel, full screen
      • its name and the idea behind it
      • thumbnails of every product used in it
            │
    ┌───────┴────────────┐
    │                    │
 Taps a product     [ Open in Free Style ]
    │                    │
    ▼                    ▼
 Product            DECO COVER opens with
 Information        this panel already loaded,
 Panel              ready to be modified
```

That last arrow matters. A panel isn't just a picture to admire — it's a **starting point**. The owner shows a concept, the client says "I like it but not the dark one", and the owner opens it in Free Style and changes that one piece live.

---

## 10. DECO COVER — where designs are made

The biggest module. It has one shared **Material Library** and two working areas.

```
Home  →  DECO COVER
            │
      ┌─────┴──────┐
      │            │
  MOODBOARD    FREE STYLE
  (curated     (build your
   boards)      own layout)
      │            │
      └─────┬──────┘
            │
     Shared Material Library
     Search · Type · Colour ·
     Collection · Surface · Size
```

### 10a. The Material Library

Down one side of both working areas sits the material library — the same products from iPanel, shown as sample cards as if they were sitting on a shelf. Search across the top, filters underneath: type, colour, collection, surface, size. Colour filters read as simple swatches — All, Black, Beige, White, Grey, Green — because the client is watching and colour words are faster than dropdowns.

Tapping and holding a material opens the Product Information Panel. Dragging it, or tapping "add", puts it into the design.

### 10b. Moodboard

**When it's used:** presenting a curated look — "this is the palette we'd propose for your lobby."

```
DECO COVER → Moodboard
            │
      ┌─────┴─────┐
      │           │
   BROWSE       CREATE
```

**Browse — three boards on screen at once, side by side**

```
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│  MOODBOARD    │  │  MOODBOARD    │  │  MOODBOARD    │
│     001       │  │     002       │  │     003       │
│               │  │               │  │               │
│ ┌───┐ ┌─┐┌──┐ │  │ ┌───┐ ┌─┐┌──┐ │  │ ┌───┐ ┌─┐┌──┐ │
│ │main│ │s││d │ │  │ │main│ │s││d │ │  │ │main│ │s││d │ │
│ │mat.│ │w││e │ │  │ │mat.│ │w││e │ │  │ │mat.│ │w││e │ │
│ │    │ │a││c │ │  │ │    │ │a││c │ │  │ │    │ │a││c │ │
│ └───┘ └─┘└──┘ │  │ └───┘ └─┘└──┘ │  │ └───┘ └─┘└──┘ │
│ ┌────┐┌─────┐ │  │ ┌────┐┌─────┐ │  │ ┌────┐┌─────┐ │
│ │clr │|clr  │ │  │ │clr │|clr  │ │  │ │clr │|clr  │ │
│ │swtch│swtch│ │  │ │swtch│swtch│ │  │ │swtch│swtch│ │
│ └────┘└─────┘ │  │ └────┘└─────┘ │  │ └────┘└─────┘ │
└──────────────┘  └──────────────┘  └──────────────┘

  more boards scroll sideways if there are more than three
```

Rather than swiping one board at a time, the client sees **three concepts side by side** and compares them directly — "I like the middle one more than the left one" is a much easier thing to say when they're looking at both at once. If there are more than three saved boards, the row scrolls sideways to reveal the rest.

Tapping any board opens it full screen, showing every product used in it — from there, tapping a material opens the Product Information Panel.

**Create**

```
Empty board + material library
            │
Owner adds:
  • a main material
  • a secondary material
  • a decorative piece
  • colour swatches
  • a text label
            │
Arrange: move, resize, rotate, layer, delete
            │
        [ Save ]
```

Both Browse and Create end the same way:

```
      Share screen (QR + PDF)
```

A moodboard is a **presentation**: a big material, a supporting material, a decorative tile, a few colour accents. It answers "what does this look like together?"

### 10c. Free Style

**When it's used:** the client wants to see a specific arrangement — a pattern, a feature wall, a mixed layout.

```
DECO COVER → Free Style
            │
            ▼
 ┌───────────┬─────────────────────┬───────────┐
 │ MATERIAL  │   DESIGN CANVAS     │ SELECTED  │
 │ LIBRARY   │                     │  ITEM     │
 │           │   (large, centred,  │           │
 │ search    │    fills the cast   │ size      │
 │ type      │    screen)          │ rotation  │
 │ colour    │                     │ grout     │
 │ …         │                     │ pattern   │
 └───────────┴─────────────────────┴───────────┘
        top bar: undo · redo · grid · reset
```

The flow:

```
Browse materials  →  filter / search  →  tap a material
        ↓
It lands on the canvas
        ↓
Move it · resize it · rotate it · duplicate it ·
send it behind another · snap it to the grid
        ↓
Add another material · and another
        ↓
Set the pattern (straight, brick, herringbone …)
and the grout line
        ↓
Step back and look at it on the cast screen
        ↓
[ Reset ]   [ Cancel ]   [ Save ]   [ Submit ]
                                        ↓
                            Share screen (QR + PDF)
```

**Submit** is the end of the pitch. It freezes the design, puts a QR code on the cast screen, and produces the PDF.

### 10d. IVA — describe a room, see the tile in it

**When it's used:** the client has picked a tile and asks "what would this look like in an actual room?" — but there's no prepared 360° photo for the space they're imagining (a client's own kitchen, a specific style of hotel lobby, anything not already in iMockup).

```
Product selected (from iPanel, Moodboard, or Free Style)
            │
            ▼
   [ IVA ]  ← button appears next to the chosen material
            │
            ▼
   Owner describes the room out loud or by typing
   "a modern hotel lobby with warm lighting and a
    reception desk, this tile on the floor"
            │
            ▼
   IVA generates an image of that room
   with the selected tile applied to the described surface
            │
            ▼
   Image appears full screen on the cast display
            │
      ┌─────┴─────┐
      │           │
  Try another   Save it into
  description   the moodboard /
  (regenerate)  Free Style board
      │           │
      ▼           ▼
                Share screen (QR + PDF)
```

This is different from iMockup in one important way, worth being clear-eyed about: **iMockup shows a real, prepared photograph** of a specific room with the tile mapped onto a real surface — accurate, but limited to the rooms that have been prepped in advance. **IVA generates an image on the spot** from whatever the owner describes, so it can answer "what about *my* kitchen" in the moment — but the room itself is AI-imagined, not a real space, and the tile's scale, grout lines and lighting in the result are an approximation rather than a precise render.

In practice the two complement each other: iMockup for the small set of showroom-quality rooms worth preparing properly, IVA for everything else the client asks about on the spot. Worth setting client expectations accordingly — the IVA image is a mood-setting impression, and the PDF/description for it should probably say so, so nobody mistakes it for the tile's true colour or scale.

---

## 11. The ending — QR and PDF

Every module ends in the same place. This is the app's closing move, and it should look identical everywhere so it becomes a familiar ritual.

```
Owner taps Share / Submit
            │
            ▼
    ┌──────────────────────────────┐
    │      SHARE SCREEN            │
    │                              │
    │   [ the design, large ]      │
    │                              │
    │        ▓▓▓▓▓▓▓▓              │
    │        ▓ QR   ▓   ← client   │
    │        ▓ CODE ▓     scans    │
    │        ▓▓▓▓▓▓▓▓     this     │
    │                              │
    │   Scan to view and download  │
    └──────────────────────────────┘
            │
   Client scans with their own phone
            │
            ▼
    A page opens on their phone:
      • the design they just saw
      • every product in it, with full specs
      • [ Download PDF ]
            │
            ▼
    THE PDF
```

**What's in the PDF** — it changes slightly depending on what was shared, but always follows the same shape:

| Shared item | The PDF contains |
|---|---|
| A product | Cover · large product image · surface close-up · full specifications · its collection |
| A collection | Cover · hero image · the story · every product with specs · sizes available |
| A moodboard | The board, full page · every material used, with specs · the colour palette |
| A Free Style design | The composition at print quality · the layout · every product used, with specs |
| A room from iMockup | The room views · which material went on which surface · specs for each |
| A merchandise panel | The panel image · every product used, with specs |

Every PDF also carries: the company branding, the date, optionally the client's name and project name, and the QR code again on the back page so the client can return to the live version later.

The important part: the client walks away with **an accurate document**, not a photo of a screen. Every product in it is a real item from the catalogue with correct specifications.

---

## 12. A real client visit, start to finish

This is the flow that matters most — the modules exist to serve it.

```
1.  Client arrives. Owner casts Tile Theory to the showroom screen.
    Opens iMERCHANDISE, swipes through finished panel concepts
    while they settle in.
             ↓
2.  Client points at one. "Something like that, but lighter."
             ↓
3.  Owner opens iPANEL, filters Colour = Beige, Surface = Matt.
    The wall of products narrows on screen.
             ↓
4.  Client points at one. Owner taps it —
    PRODUCT INFORMATION PANEL opens.
    Name, size, finish, collection, all readable from the sofa.
             ↓
5.  Client: "What else is in that range?"
    Owner taps "View Collection" → iCOLLECTION opens on that family.
             ↓
6.  Client: "How does it look on a floor?"
    Owner taps "See in a room" → iMOCKUP opens.
    Picks Living Room. Taps the floor. Applies the tile.
    Drags across the screen to look around the room.
             ↓
7.  Client: "Try the darker one on the wall."
    Owner taps the wall, picks it, done. Live.
             ↓
8.  Client: "Do you have a brochure?"
    Owner opens iSHELF, finds the collection catalogue,
    flips through it on the big screen.
             ↓
9.  Owner: "Let me put a concept together for you."
    Opens DECO COVER → Free Style.
    Pulls in the floor tile, the wall tile, a decorative strip,
    arranges them, sets the pattern.
             ↓
10. Saves it as a moodboard for the client's project.
             ↓
11. Taps SUBMIT.
    A QR code fills the cast screen.
             ↓
12. Client scans it with their phone,
    downloads the PDF, and leaves with the
    entire conversation in their pocket.
```

---

## 13. How the modules connect

No module is an island. These are the doors between them:

```
   iPANEL ──────► Product Info ──────► iMOCKUP
      │                 │                  │
      │                 ├──────────► iCOLLECTION
      │                 │
      │                 ├──────────► DECO COVER (Moodboard)
      │                 │
      │                 ├──────────► DECO COVER (Free Style)
      │                 │
      │                 └──────────► SHARE (QR + PDF)
      │
 iCOLLECTION ────► Product Info ────► (same doors)
 iSHELF ─────────► Product Info ────► (same doors)
 iMERCHANDISE ───► Product Info ────► (same doors)
 iMERCHANDISE ───────────────────────► Free Style (as a template)
 iMOCKUP ────────► Product Info ────► (same doors)
 DECO COVER ─────► Product Info ────► (same doors)
```

Read it simply: **every product, anywhere in the app, opens the same panel — and that panel can take you to any other module.**

---

## 13a. Counts on screen

Every screen that shows a set of things displays **how many there are**, top-right, in the header. On a cast screen this does two jobs at once: it tells the client how deep the range is, and it shows them their own taste narrowing as filters are applied.

**The rule:** the count always describes what is on screen right now.

| Screen | Count shown |
|---|---|
| iPanel | `312 products` — with a filter on, `48 of 312 products` |
| iCollection (list) | `18 collections` |
| Each collection card | `24 products · 5 sizes` |
| Collection detail | `24 products` |
| iMockup (room list) | `12 rooms` |
| Inside a room, surface selected | `86 materials available for this floor` |
| iShelf | `34 catalogues` / `12 videos`, shown on the tabs themselves |
| iMerchandise | `26 panel concepts` |
| Panel detail | `7 products used` |
| DECO COVER material library | `312 materials`, dropping live as filters narrow |
| Moodboard gallery | `41 moodboards` |
| Free Style canvas | `9 pieces · 4 products used` |
| Product Information Panel | `4 variants available` |
| Any search result | `17 results for "beige matt"` |

**How it behaves**

1. **Filtered counts show both numbers.** `48 of 312` says the range is deep *and* that the filter is working. A bare `48` loses half the message.
2. **It updates live**, with the number counting rather than snapping — the client is watching the catalogue narrow on a large screen, and that motion is part of the effect.
3. **Zero is a designed state.** `0 of 312 — no matches`, with a one-tap "clear last filter". Never a blank screen in front of a client.
4. **Drafts never count.** The client-facing number includes published products only. In the admin area the count reads differently on purpose — `312 published · 18 drafts · 6 missing textures` — because there it is a to-do list.

---

## 14. The rules the app should never break

1. **One catalogue.** A product's name, size and surface are written down once. Every module shows the same thing. If a tile is renamed, it changes everywhere at once.
2. **Nothing dead-ends.** From any product you can always reach a room, a collection, a moodboard, or a QR code.
3. **Nothing leaves the app.** PDFs, videos and documents open inside Tile Theory, never in a separate viewer, never in a browser tab.
4. **Big and quiet.** The product fills the screen; the controls sit at the edges; Present Mode hides them entirely.
5. **Every session can end in a PDF.** Whatever the owner is showing, the client can take it home accurately.
6. **The owner drives, always.** No feature assumes the client is holding the device.

---

## 15. What this app does not do

No shopping cart. No prices or checkout. No online payment. No client logins. No bathware or sanitaryware section. No social features. No walkthrough environments — rooms are looked around from a fixed point, not walked through.

---

## 16. Build order

Each stage should be genuinely usable on its own, because the owner will want to start showing it to clients before it's finished.

| Stage | What becomes possible |
|---|---|
| **1** | Home screen · iPanel · Product Information Panel · iCollection — *the owner can find and explain any product* |
| **2** | iShelf · Share screen · QR · PDF for products and collections — *the client can leave with something* |
| **3** | DECO COVER Moodboard and Free Style · iMerchandise — *the owner can design in front of the client* |
| **4** | iMockup rooms · live material swapping — *the owner can show it in a space* |
| **5** | AI Search · pairing suggestions · offline mode for weak showroom Wi-Fi |

One note that isn't technical but will decide the schedule: the rooms in iMockup and the material images throughout have to be **prepared as assets** before those screens can look good. That work should start on day one and run alongside everything else — the most common way a project like this stalls is a finished app with only a handful of usable materials in it.
