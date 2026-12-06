import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { drawTileFace } from '../render/tileFace.js'
import { logoPng, companyDetails } from '../brand.js'
import { sizeLabel } from '../ai/tileRules.js'
import { brandFontPath } from '../render/fonts.js'
import sharp from 'sharp'
import { foldBoards, tileFacts, boardImageFor, tileFace } from '../share/boards.js'
import { selectionOf, rupees, tidyNumber } from '../share/selection.js'
/* Catalogue data now comes from the database, via the in-memory cache. The
   lookups keep the same names and stay synchronous, so the layout code below
   is unchanged. */
import {
  getProduct, getCollection, productsInCollection, getCatalogue, getRoom,
} from '../repo/cache.js'

/*
  PDF generation (spec §19, diagram §12 step 7).

  Every PDF is rendered from the live catalogue at request time, so the document
  the client walks away with always carries accurate specifications — never a
  stale copy (spec §19: "The client walks away with an accurate document").

  Shared shape for all kinds: branded cover · the content · full specifications ·
  the QR again on the back page so the client can return to the live version.
*/

/*
  The document typeface. Montserrat when it is installed (the reference is set
  in it), Helvetica — built into every PDF reader — when it is not.
*/
const F = { regular: 'Helvetica', bold: 'Helvetica-Bold' }
function setFonts(doc) {
  const r = brandFontPath('regular')
  const b = brandFontPath('bold')
  if (r && b) {
    doc.registerFont('Brand', r)
    doc.registerFont('Brand-Bold', b)
    F.regular = 'Brand'
    F.bold = 'Brand-Bold'
  } else {
    F.regular = 'Helvetica'
    F.bold = 'Helvetica-Bold'
  }
}

const INK = '#17130f'
const SOFT = '#6d655c'
const FAINT = '#a89f93'
const LINE = '#e0dacf'
const ACCENT = '#b4552b'
const GROUND = '#f4f1ec'

const PAGE = { size: 'A4', margins: { top: 54, bottom: 54, left: 54, right: 54 } }
const W = 595.28
const H = 841.89
const CONTENT_W = W - 108

export async function renderSharePdf(bundle, shareUrl) {
  const doc = new PDFDocument({ ...PAGE, autoFirstPage: false, info: {
    Title: bundle.title, Author: 'Tile Theory', Creator: 'Tile Theory',
  } })

  const chunks = []
  doc.on('data', (c) => chunks.push(c))
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))))

  const qrDataUrl = await QRCode.toDataURL(shareUrl, { margin: 1, width: 600, color: { dark: INK, light: '#ffffff' } })
  const qrBuf = Buffer.from(qrDataUrl.split(',')[1], 'base64')

  setFonts(doc)
  cover(doc, bundle)

  /* A tile selection from the Product Portfolio is its own document. */
  const selection = selectionOf(bundle)
  if (selection) {
    if (selection.format === 'estimate') await estimatePages(doc, bundle, selection)
    else await detailPages(doc, bundle, selection)
    backPage(doc, bundle, qrBuf, shareUrl)
    doc.end()
    return done
  }

  for (const section of foldBoards(bundle.sections)) {
    if (section.kind === 'board') { await boardPages(doc, section); continue }
    if (section.kind === 'product') productPages(doc, section)
    else if (section.kind === 'collection') collectionPages(doc, section)
    else if (section.kind === 'catalogue') cataloguePages(doc, section)
    else if (section.kind === 'room') roomPages(doc, section)
  }

  backPage(doc, bundle, qrBuf, shareUrl)
  doc.end()
  return done
}

/* ---------- shared furniture ---------- */

/* The Tile Theory logo top-left; the name in type if the file is missing. */
function drawLogo(doc) {
  const logo = logoPng()
  if (logo) { doc.image(logo, 54, 44, { height: 62 }); return }
  doc.fillColor(INK).fontSize(11).font(F.bold)
     .text('T I L E   T H E O R Y', 54, 64, { characterSpacing: 3 })
}

const GOLD = '#b8935a'
const NIGHT = '#17130f'

/** What kind of document this is, for the cover's kicker. */
function coverKind(bundle) {
  if (bundle.format === 'estimate') return 'Estimate'
  if (bundle.format === 'details') return 'Product details'
  const boards = (bundle.sections ?? []).filter((x) => x && x.kind === 'design').length
  if (boards) return boards === 1 ? 'Moodboard' : 'Moodboards'
  return 'Selection'
}

/* A small deterministic generator, so a document's cover mosaic is always the same. */
function seededRandom(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/*
  THE COVER — the first thing a customer sees, so it is built like a page of
  stationery rather than a form, and it all fits on this one page:

    · the logo, and what this document is and when it was made;
    · a mosaic of tiles in the house palette (drawn, not a photograph — the
      cover says who the document is from, not what is in it);
    · the title, under a short gold rule;
    · the company's details — address, phone, e-mail, website, Instagram,
      Facebook, GSTIN;
    · under them, side by side: whom it is prepared for (name, phone, address,
      project) and the salesperson to call.

  Light throughout. Everything optional is simply left out, and the mosaic
  takes whatever height the details leave, so the page always balances.
*/
function cover(doc, bundle) {
  doc.addPage()
  doc.rect(0, 0, W, H).fill(GROUND)

  drawLogo(doc)
  doc.font(F.bold).fontSize(8).fillColor(GOLD)
     .text(coverKind(bundle).toUpperCase(), 54, 60, { width: CONTENT_W, align: 'right', characterSpacing: 1.8, lineBreak: false })
  doc.font(F.regular).fontSize(10).fillColor(SOFT)
     .text(formatDate(bundle.createdAt), 54, 75, { width: CONTENT_W, align: 'right', lineBreak: false })

  const PAD = 18
  const BOTTOM = 40

  /* ---- measure the company card ---- */
  const co = companyDetails()
  const innerW = CONTENT_W - PAD * 2
  const colW = innerW / 2
  const pairs = [
    ['Phone', co.phone], ['Email', co.email],
    ['Website', co.website], ['Instagram', co.instagram],
    ['Facebook', co.facebook], ['GSTIN', co.gst],
  ].filter((x) => x[1])
  doc.font(F.regular).fontSize(10.5)
  const addrH = co.address ? doc.heightOfString(co.address, { width: innerW, lineGap: 1 }) : 0
  const PAIR_H = 33
  const coH = PAD + 12 + 25 + (co.address || pairs.length ? 12 : 0)
    + (co.address ? 11 + addrH + 11 : 0) + Math.ceil(pairs.length / 2) * PAIR_H + PAD - 8

  /* ---- measure the two boxes underneath ---- */
  const boxes = []
  const clientLines = [bundle.clientPhone, bundle.clientAddress, bundle.projectName && 'Project: ' + bundle.projectName].filter(Boolean)
  if (bundle.clientName || clientLines.length) boxes.push({ label: 'PREPARED FOR', name: bundle.clientName || '', lines: clientLines })
  if (bundle.salesName) boxes.push({ label: 'YOUR CONTACT AT TILE THEORY', name: bundle.salesName, lines: [bundle.salesPhone].filter(Boolean) })
  const boxW = boxes.length === 2 ? (CONTENT_W - 14) / 2 : CONTENT_W
  for (const b of boxes) {
    doc.font(F.regular).fontSize(10.5)
    b.h = PAD + 12 + (b.name ? 26 : 0) + b.lines.reduce((n, l) => n + doc.heightOfString(l, { width: boxW - PAD * 2, lineGap: 1 }) + 4, 0) + PAD - 8
  }
  const boxesH = boxes.length ? Math.max(...boxes.map((b) => b.h)) : 0

  const boxesY = H - BOTTOM - boxesH
  const coY = boxesY - (boxes.length ? 14 : 0) - coH

  /* ---- the mosaic takes the height the details leave ---- */
  const rand = seededRandom(String(bundle.title) + String(bundle.createdAt))
  const cols = 12
  const gap = 5
  const cell = (CONTENT_W - gap * (cols - 1)) / cols
  const palette = ['#e9e3d7', '#e0d8c8', '#d6cbb6', '#cbbc9f', '#efe9de', '#dcd2bf', '#c4b08c']
  const top = 128
  doc.font(F.bold).fontSize(30)
  const titleH = Math.min(74, doc.heightOfString(String(bundle.title), { width: CONTENT_W, lineGap: 2 }))
  const TITLE_BLOCK = 26 + 3 + 16 + titleH + (bundle.subtitle ? 24 : 0) + 18
  const rows = Math.max(2, Math.min(6, Math.floor((coY - 22 - TITLE_BLOCK - top + gap) / (cell + gap))))
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const roll = rand()
      const tone = roll > 0.965 ? ACCENT : roll > 0.93 ? NIGHT : roll > 0.9 ? GOLD : palette[Math.floor(rand() * palette.length)]
      doc.save()
      doc.fillOpacity(Math.max(0.3, 1 - r * (0.65 / rows)))
         .roundedRect(54 + c * (cell + gap), top + r * (cell + gap), cell, cell, 2).fill(tone)
      doc.restore()
    }
  }
  const mosaicBottom = top + rows * cell + (rows - 1) * gap

  /* ---- the title ---- */
  let y = mosaicBottom + 26
  doc.rect(54, y, 38, 3).fill(GOLD)
  y += 16
  doc.fillColor(INK).font(F.bold).fontSize(30)
     .text(bundle.title, 54, y, { width: CONTENT_W, lineGap: 2, height: 74, ellipsis: true })
  if (bundle.subtitle) {
    doc.font(F.regular).fontSize(12).fillColor(SOFT)
       .text(bundle.subtitle, 54, doc.y + 6, { width: CONTENT_W, height: 30, ellipsis: true })
  }

  /* ---- the company card ---- */
  const card = (x, cy, w, h) => {
    doc.roundedRect(x, cy, w, h, 6).fill('#ffffff')
    doc.roundedRect(x, cy, w, h, 6).lineWidth(0.6).strokeColor(LINE).stroke()
    doc.rect(x, cy + 6, 3, h - 12).fill(GOLD)
  }
  card(54, coY, CONTENT_W, coH)
  let cy = coY + PAD
  doc.font(F.bold).fontSize(7.5).fillColor(FAINT).text('FROM', 54 + PAD, cy, { characterSpacing: 1.6, lineBreak: false })
  cy += 12
  doc.font(F.bold).fontSize(19).fillColor(INK)
     .text(co.name, 54 + PAD, cy, { width: innerW, lineBreak: false, ellipsis: true })
  cy += 25 + (co.address || pairs.length ? 12 : 0)
  const field = (k, v, fx, fy, w, h) => {
    doc.font(F.bold).fontSize(7).fillColor(GOLD)
       .text(k.toUpperCase(), fx, fy, { characterSpacing: 1.2, width: w - 10, lineBreak: false })
    doc.font(F.regular).fontSize(10.5).fillColor(INK)
       .text(v, fx, fy + 11, { width: w - 10, ...(h ? { height: h } : { lineBreak: false, ellipsis: true }), lineGap: 1 })
  }
  if (co.address) { field('Address', co.address, 54 + PAD, cy, innerW, addrH + 2); cy += 11 + addrH + 11 }
  pairs.forEach(([k, v], i) => field(k, v, 54 + PAD + (i % 2) * colW, cy + Math.floor(i / 2) * PAIR_H, colW))

  /* ---- prepared for, and whom to call ---- */
  boxes.forEach((b, i) => {
    const bx = 54 + i * (boxW + 14)
    card(bx, boxesY, boxW, boxesH)
    let by = boxesY + PAD
    doc.font(F.bold).fontSize(7.5).fillColor(FAINT).text(b.label, bx + PAD, by, { characterSpacing: 1.4, width: boxW - PAD * 2, lineBreak: false })
    by += 12
    if (b.name) {
      doc.font(F.bold).fontSize(17).fillColor(INK).text(b.name, bx + PAD, by, { width: boxW - PAD * 2, lineBreak: false, ellipsis: true })
      by += 26
    }
    for (const l of b.lines) {
      doc.font(F.regular).fontSize(10.5).fillColor(SOFT).text(l, bx + PAD, by, { width: boxW - PAD * 2, lineGap: 1 })
      by = doc.y + 4
    }
  })
}

function sectionHeader(doc, kicker, title) {
  doc.addPage()
  doc.fillColor(FAINT).font(F.bold).fontSize(8)
     .text(kicker.toUpperCase(), 54, 54, { characterSpacing: 1.4 })
  doc.fillColor(INK).font(F.bold).fontSize(24)
     .text(title, 54, 70, { width: CONTENT_W })
  const y = doc.y + 12
  doc.moveTo(54, y).lineTo(W - 54, y).lineWidth(1).stroke(LINE)
  return y + 22
}

/* ---------- product ---------- */

function productPages(doc, section) {
  const p = getProduct(section.productId)
  if (!p) return
  const collection = getCollection(p.collectionId)
  /* The PDF names a tile by its code only (see share/boards.ts tileFacts). */
  let y = sectionHeader(doc, collection?.name ?? 'Product', p.code)

  // Large product image + surface close-up (spec §19 product row)
  const imgH = 250
  const closeW = 150
  drawTileFace(doc, p, 54, y, CONTENT_W - closeW - 12, imgH)
  drawTileFace(doc, p, 54 + CONTENT_W - closeW, y, closeW, imgH)
  doc.font(F.bold).fontSize(7).fillColor('#ffffff')
     .text('SURFACE CLOSE-UP', 54 + CONTENT_W - closeW + 8, y + imgH - 16, { characterSpacing: 1 })

  y += imgH + 24
  doc.font(F.regular).fontSize(11).fillColor(SOFT)
     .text(p.description, 54, y, { width: CONTENT_W, lineGap: 3 })
  y = doc.y + 20

  y = specTable(doc, p, y)

  if (collection) {
    doc.font(F.bold).fontSize(8).fillColor(FAINT)
       .text('COLLECTION', 54, y + 10, { characterSpacing: 1.4 })
    doc.font(F.bold).fontSize(14).fillColor(INK).text(collection.name, 54, y + 24)
    doc.font(F.regular).fontSize(10).fillColor(SOFT)
       .text(collection.story, 54, y + 42, { width: CONTENT_W, lineGap: 2 })
  }
}

function specTable(doc, p, y) {
  const collection = getCollection(p.collectionId)
  const rows = [
    ['Code', p.code], ['Collection', collection?.name ?? '—'],
    ['Type', p.type], ['Finish', p.finish],
    ['Colour', p.colour], ['Brand', p.brand ?? '—'],
    ['Size', sizeLabel(p.size)], ['Thickness', p.thickness],
  ]
  const colW = CONTENT_W / 2
  doc.moveTo(54, y).lineTo(W - 54, y).lineWidth(1).stroke(LINE)
  rows.forEach(([k, v], i) => {
    const col = i % 2
    const row = Math.floor(i / 2)
    const x = 54 + col * colW
    const ry = y + 10 + row * 26
    doc.font(F.bold).fontSize(7.5).fillColor(FAINT)
       .text(k.toUpperCase(), x, ry, { characterSpacing: 1.1, width: colW - 12 })
    doc.font(F.regular).fontSize(11.5).fillColor(INK)
       .text(v, x + 92, ry - 2, { width: colW - 104 })
    if (col === 1) {
      const ly = y + 10 + row * 26 + 20
      doc.moveTo(54, ly).lineTo(W - 54, ly).lineWidth(0.5).stroke(LINE)
    }
  })
  return y + 10 + Math.ceil(rows.length / 2) * 26 + 6
}

/* ---------- collection ---------- */

function collectionPages(doc, section) {
  const c = getCollection(section.collectionId)
  if (!c) return
  const items = productsInCollection(c.id)
  let y = sectionHeader(doc, 'Collection', c.name)

  if (items[0]) drawTileFace(doc, items[0], 54, y, CONTENT_W, 210)
  y += 210 + 20

  doc.font(F.regular).fontSize(11).fillColor(SOFT)
     .text(c.story, 54, y, { width: CONTENT_W, lineGap: 3 })
  y = doc.y + 18

  doc.font(F.bold).fontSize(8).fillColor(FAINT)
     .text('AVAILABLE SIZES', 54, y, { characterSpacing: 1.4 })
  doc.font(F.regular).fontSize(11.5).fillColor(INK)
     .text(c.sizes.map((s) => `${s.replace('x', ' × ')} mm`).join('   ·   '), 54, y + 14)

  // Every product with specs
  productGridPages(doc, items, `${c.name} — products`)
}

/* ---------- catalogue (iShelf brochures) ---------- */

function cataloguePages(doc, section) {
  const cat = getCatalogue(section.catalogueId)
  if (!cat) return
  const items = cat.productIds.map(getProduct).filter(Boolean)
  if (cat.collectionId) {
    collectionPages(doc, { collectionId: cat.collectionId })
  } else {
    sectionHeader(doc, 'Catalogue', cat.title)
    productGridPages(doc, items, cat.title)
  }
}

/* Grid of products, 3 per row, paginated, each with its key specs. */
function productGridPages(doc, items, title) {
  const perRow = 3
  const rowsPerPage = 4
  const gap = 14
  const cardW = (CONTENT_W - gap * (perRow - 1)) / perRow
  const cardH = 150

  for (let i = 0; i < items.length; i++) {
    const idxOnPage = i % (perRow * rowsPerPage)
    if (idxOnPage === 0) {
      doc.addPage()
      doc.fillColor(FAINT).font(F.bold).fontSize(8)
         .text(title.toUpperCase(), 54, 54, { characterSpacing: 1.4 })
      doc.fillColor(SOFT).font(F.regular).fontSize(8)
         .text(`${items.length} products`, 54, 54, { width: CONTENT_W, align: 'right' })
    }
    const col = idxOnPage % perRow
    const row = Math.floor(idxOnPage / perRow)
    const x = 54 + col * (cardW + gap)
    const y = 84 + row * (cardH + 24)
    const p = items[i]

    drawTileFace(doc, p, x, y, cardW, cardW * 0.62)
    const ty = y + cardW * 0.62 + 8
    doc.font(F.bold).fontSize(9.5).fillColor(INK)
       .text(p.code, x, ty, { width: cardW, ellipsis: true })
    doc.font(F.regular).fontSize(8).fillColor(SOFT)
       .text(p.finish, x, ty + 13, { width: cardW, ellipsis: true })
    doc.text(`${p.size.replace('x', ' × ')} mm · ${p.thickness}`, x, ty + 24, { width: cardW, ellipsis: true })
  }
}

/* ---------- TTMockup mockup ---------- */

/*
  A mockup page says which picture the client was shown and what was said
  about it. Tiles are no longer laid into mockups, so there is no
  material-per-surface list to print.
*/
function roomPages(doc, section) {
  const room = getRoom(section.roomId)
  if (!room) return
  const y = sectionHeader(doc, `Mockup · ${room.category}`, room.name)

  doc.font(F.regular).fontSize(10.5).fillColor(SOFT)
     .text(room.description || 'No description was written for this mockup.', 54, y, { width: CONTENT_W, lineGap: 2 })
}

/* ---------- shared: a design's tiles, in board order ---------- */

function productIdsOfItems(items) {
  const seen = []
  const safe = Array.isArray(items) ? items.filter((it) => it && typeof it === 'object') : []
  for (const i of [...safe].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) {
    if (i.kind === 'material' && i.productId && !seen.includes(i.productId)) seen.push(i.productId)
  }
  return seen
}

/* ---------- boards: the reference "Smart Share" layout ---------- */

/*
  A BOARD, LAID OUT AS THE REFERENCE DOCUMENT LAYS IT OUT.

  Each board is one unit: its picture on the left, a card for every tile on
  the right (the tile, then Available Size / Available Surface / Collection
  Name), and underneath, full width, the rooms it was visualised in. The web
  version is a two-column grid with a rule above the visualisations; this is
  the same grid at paper size.

  Typeset in the reference's Montserrat when it is installed (render/fonts.ts),
  and in Helvetica when it is not — a document must never fail over a font.
*/
const PM = 28                                   // page margin
const GAP = 18                                  // between the two columns
const COL_W = (W - PM * 2 - GAP) / 2
const CARD_PAD = 9
const THUMB_W = (COL_W - CARD_PAD * 2 - 10) / 3
const THUMB_MAX_H = 96
const HAIR = '#dddddd'
const RULE = '#eaeaea'

function boardPage(doc, title, label) {
  doc.addPage({ size: 'A4', margins: { top: PM, bottom: PM, left: PM, right: PM } })
  doc.font(F.bold).fontSize(7.5).fillColor('#000000')
     .text(title.toUpperCase(), PM, PM, { width: W - PM * 2 - 120, characterSpacing: 0.8, lineBreak: false, ellipsis: true })
  doc.font(F.regular).fontSize(6.5).fillColor('#8a8a8a')
     .text(`${label.toUpperCase()}  ·  TILE THEORY`, PM, PM + 1, { width: W - PM * 2, align: 'right', characterSpacing: 0.8, lineBreak: false })
  const y = PM + 16
  doc.moveTo(PM, y).lineTo(W - PM, y).lineWidth(0.5).stroke(RULE)
  return y + 12
}

/** The card's height, worked out before it is drawn so a page break is a decision. */
function cardMetrics(doc, facts, width) {
  const detailW = width - CARD_PAD * 2 - THUMB_W - 10
  doc.font(F.bold).fontSize(9.5)
  const titleH = doc.heightOfString(facts.title.toUpperCase(), { width: detailW, lineGap: 1 })
  const rows = [
    ['Available Size', facts.sizes.join(' | ')],
    ['Available Surface', facts.surface || '-'],
    ['Collection Name', facts.collection || '-'],
  ]
  let h = titleH + 7
  const measured = rows.map(([label, value]) => {
    doc.font(F.bold).fontSize(7)
    const vh = doc.heightOfString(String(value).toUpperCase(), { width: detailW, lineGap: 0.5 })
    h += 8 + vh + 6
    return { label, value, vh }
  })
  return { detailW, titleH, measured, detailsH: h - 6, height: Math.max(THUMB_MAX_H, h - 6) + CARD_PAD * 2 }
}

/*
  THE CARD'S PHOTOGRAPH — the same picture the web card shows (the tile's own
  photo, else its surface texture), as a JPEG PDFKit can place (it reads no
  WebP). Fetched before the page is laid out, because drawing is synchronous.
  Null when the tile has neither, and the card draws the app's face instead.
  Sized for print: ~600 px across a box about 80 pt wide is well over 300 dpi.
*/
async function cardPhoto(product) {
  if (!product.imageKey && !product.textureKey) return null
  try {
    const buf = await sharp(await tileFace(product))
      .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer()
    const meta = await sharp(buf).metadata()
    return { image: buf, aspect: (meta.width ?? 1) / (meta.height ?? 1) }
  } catch {
    return null
  }
}

async function cardPhotos(facts) {
  const out = new Map()
  for (const f of facts) out.set(f.product.id, await cardPhoto(f.product))
  return out
}

function drawCard(doc, facts, x, y, width, m, photo = null) {
  doc.roundedRect(x, y, width, m.height, 2.5).lineWidth(0.6).stroke(HAIR)

  /* The tile, contained in its box — never cropped, the way the web card holds
     it: its photograph when it has one, else drawn as the app draws it. */
  const tx = x + CARD_PAD
  const inner = m.height - CARD_PAD * 2
  if (photo) {
    let pw = THUMB_W, ph = pw / photo.aspect
    if (ph > Math.min(THUMB_MAX_H, inner)) { ph = Math.min(THUMB_MAX_H, inner); pw = ph * photo.aspect }
    doc.image(photo.image, tx + (THUMB_W - pw) / 2, y + CARD_PAD + (inner - ph) / 2, { width: pw, height: ph })
  } else {
    const [tw, th] = thumbSize(facts.product)
    drawTileFace(doc, facts.product, tx + (THUMB_W - tw) / 2, y + CARD_PAD + (inner - th) / 2, tw, th)
  }

  const dx = tx + THUMB_W + 10
  let dy = y + CARD_PAD + (inner - m.detailsH) / 2
  doc.font(F.bold).fontSize(9.5).fillColor('#000000')
     .text(facts.title.toUpperCase(), dx, dy, { width: m.detailW, lineGap: 1 })
  dy += m.titleH + 7
  for (const row of m.measured) {
    doc.font(F.regular).fontSize(5.6).fillColor('#555555')
       .text(row.label.toUpperCase(), dx, dy, { width: m.detailW, characterSpacing: 0.3, lineBreak: false })
    dy += 8
    doc.font(F.bold).fontSize(7).fillColor('#000000')
       .text(String(row.value).toUpperCase(), dx, dy, { width: m.detailW, lineGap: 0.5 })
    dy += row.vh + 6
  }
}

/** A tile's box inside the thumbnail slot, at its own proportions. */
function thumbSize(product) {
  const m = /(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(product.size ?? '')
  const ratio = m ? Number(m[1]) / Number(m[2]) : 1
  let w = THUMB_W
  let h = w / ratio
  if (h > THUMB_MAX_H) { h = THUMB_MAX_H; w = h * ratio }
  return [Math.max(10, w), Math.max(10, h)]
}

async function boardPages(doc, board) {
  const facts = tileFacts(board.productIds, { codeOnly: true })
  const picture = facts.length ? await boardImageFor(board, { width: 1500, codeOnly: true }) : null
  const photos = await cardPhotos(facts)
  let y = boardPage(doc, board.title, board.label)
  const top = y

  let imageBottom = y
  if (picture) {
    doc.image(picture, PM, y, { width: COL_W })
    imageBottom = y + COL_W * 1.5
  }

  /*
    Cards run down the right of the picture. The web page leaves the space
    under the picture empty because a screen can scroll; a sheet of paper
    cannot afford it, so what outruns the right column continues UNDER the
    picture, and only what outruns that goes to a new page as a grid.
  */
  const limit = H - PM
  const regions = [{ x: PM + COL_W + GAP, y: top }]
  if (picture) regions.push({ x: PM, y: imageBottom + 8 })

  let at = 0
  let rest = []
  for (let i = 0; i < facts.length; i++) {
    const m = cardMetrics(doc, facts[i], COL_W)
    while (at < regions.length && regions[at].y + m.height > limit) at++
    if (at >= regions.length) { rest = facts.slice(i); break }
    drawCard(doc, facts[i], regions[at].x, regions[at].y, COL_W, m, photos.get(facts[i].product.id))
    regions[at].y += m.height + 8
  }
  let bottom = Math.max(imageBottom, ...regions.map((r) => r.y))

  if (rest.length) {
    let gy = boardPage(doc, board.title, `${board.label} — tiles`)
    let col = 0
    let rowH = 0
    for (const f of rest) {
      const m = cardMetrics(doc, f, COL_W)
      if (col === 0 && gy + m.height > limit) { gy = boardPage(doc, board.title, `${board.label} — tiles`) }
      drawCard(doc, f, PM + col * (COL_W + GAP), gy, COL_W, m, photos.get(f.product.id))
      rowH = Math.max(rowH, m.height)
      if (col === 1) { gy += rowH + 8; rowH = 0 }
      col = 1 - col
    }
    bottom = col === 1 ? gy + rowH + 8 : gy
  }

  /* The visualisations: full width, under a rule, the way the web page's
     "3D elements" section sits under the grid. */
  const renders = board.renders.filter((r) => r.image)
  if (renders.length === 0) return

  const innerW = W - PM * 2 - 14
  let ry = bottom + 12
  let first = true
  for (const r of renders) {
    const pic = doc.openImage(r.image)
    const ih = innerW * (pic.height / pic.width)
    const caption = renderCaption(r.render)
    doc.font(F.regular).fontSize(6.8)
    const capH = caption ? doc.heightOfString(caption, { width: innerW, lineGap: 1 }) + 6 : 0
    const need = ih + 14 + capH

    if (ry + need > limit) {
      ry = boardPage(doc, board.title, `${board.label} — mockups`)
      first = false
    } else if (first) {
      doc.moveTo(PM, ry - 6).lineTo(W - PM, ry - 6).lineWidth(1.2).stroke(RULE)
      ry += 6
      first = false
    }

    doc.roundedRect(PM, ry, W - PM * 2, need, 2.5).lineWidth(0.6).stroke(HAIR)
    doc.image(r.image, PM + 7, ry + 7, { width: innerW })
    if (caption) {
      doc.font(F.regular).fontSize(6.8).fillColor('#555555')
         .text(caption, PM + 7, ry + 7 + ih + 6, { width: innerW, lineGap: 1 })
    }
    ry += need + 12
  }
}

/** "Floor — TT-SW-6060  ·  Walls — TT-BB-6012", then what was asked for. */
function renderCaption(render) {
  const placed = (render.placements ?? [])
    .map((pl) => { const p = getProduct(pl.productId); return p ? `${pl.surface} — ${p.code}${pl.size ? ` (${pl.size.replace('x', ' × ')} mm)` : ''}` : null })
    .filter(Boolean)
    .join('   ·   ')
  return [placed, render.description].filter(Boolean).join('\n')
}

/* ---------- a tile selection from the Product Portfolio ---------- */

const STOCK = { 'in-stock': 'In stock', 'low-stock': 'Low stock', 'out-of-stock': 'Out of stock', 'made-to-order': 'Made to order' }

/* A tile's photograph as PDFKit can place it (it reads JPEG, not WebP), at its own proportions. */
async function thumbOf(product, box) {
  const m = /(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(product.size ?? '')
  const ratio = m ? Math.min(3, Math.max(1 / 3, Number(m[1]) / Number(m[2]))) : 1
  const w = ratio >= 1 ? box : box * ratio
  const h = ratio >= 1 ? box / ratio : box
  try {
    const image = await sharp(await tileFace(product)).resize(Math.round(w * 4), Math.round(h * 4), { fit: 'cover' })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer()
    return { image, w, h }
  } catch {
    return { image: null, w, h }
  }
}

function selectionHeader(doc, bundle, kicker, title, note, m = 54) {
  const cw = W - m * 2
  doc.addPage()
  doc.fillColor(FAINT).font(F.bold).fontSize(8)
     .text(kicker.toUpperCase(), m, 54, { characterSpacing: 1.4, width: cw - 180, lineBreak: false })
  /* Whom to call, on every page of the document. */
  if (bundle.salesName) {
    doc.fillColor(SOFT).font(F.regular).fontSize(8)
       .text([bundle.salesName, bundle.salesPhone].filter(Boolean).join('  ·  '), m, 54, { width: cw, align: 'right', lineBreak: false })
  }
  doc.fillColor(INK).font(F.bold).fontSize(20).text(title, m, 70, { width: cw })
  if (note) doc.fillColor(SOFT).font(F.regular).fontSize(9.5).text(note, m, doc.y + 4, { width: cw })
  const y = doc.y + 10
  doc.moveTo(m, y).lineTo(W - m, y).lineWidth(1).stroke(LINE)
  return y + 16
}

/*
  The tile's photograph, large, and three close-ups cut from it — the layout of
  the reference catalogue (a big picture of the surface, three small crops
  under it, then size / thickness / finish). PDFKit reads JPEG, not WebP.
*/
async function tileShots(product, w, h, cropW, cropH) {
  try {
    const face = await tileFace(product)
    const meta = await sharp(face).metadata()
    const iw = meta.width ?? 1
    const ih = meta.height ?? 1
    const main = await sharp(face).resize(Math.round(w * 4), Math.round(h * 4), { fit: 'cover' })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer()
    /* Three windows onto the same surface: top-left, centre, bottom-right. */
    const cropAspect = cropW / cropH
    let rw = Math.max(8, Math.round(Math.min(iw, ih * cropAspect) * 0.42))
    let rh = Math.max(8, Math.round(rw / cropAspect))
    if (rh > ih) { rh = ih; rw = Math.round(rh * cropAspect) }
    const spots = [[0.06, 0.06], [0.5, 0.5], [0.94, 0.94]]
    const crops = []
    for (const [fx, fy] of spots) {
      const left = Math.min(Math.max(0, Math.round(fx * iw - rw / 2)), Math.max(0, iw - rw))
      const top = Math.min(Math.max(0, Math.round(fy * ih - rh / 2)), Math.max(0, ih - rh))
      crops.push(await sharp(face).extract({ left, top, width: Math.min(rw, iw), height: Math.min(rh, ih) })
        .resize(Math.round(cropW * 4), Math.round(cropH * 4), { fit: 'cover' })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer())
    }
    return { main, crops }
  } catch {
    return null
  }
}

/* DETAILS: every chosen tile with its specifications and its rate — by code, never by name. */
async function detailPages(doc, bundle, selection) {
  const n = selection.rows.length
  const title = `${n} tile${n === 1 ? '' : 's'} selected for you`
  /* Narrow margins and tall photographs: the picture is the page, as in the reference catalogue. */
  const M = 32
  let y = selectionHeader(doc, bundle, 'Product details', title, 'Each tile is listed by its product code.', M)
  const GAP_X = 16
  const CELL_W = (W - M * 2 - GAP_X) / 2
  const IMG_H = 190
  const CROP_GAP = 6
  const CROP_W = (CELL_W - CROP_GAP * 2) / 3
  const CROP_H = 44
  const TEXT_Y = IMG_H + CROP_GAP + CROP_H + 12
  const CELL_H = TEXT_Y + 62
  const ROW_GAP = 14
  const bottom = H - 36
  let rowTop = y
  let col = 0
  for (const r of selection.rows) {
    if (col === 0 && rowTop + CELL_H > bottom) rowTop = selectionHeader(doc, bundle, 'Product details', title, null, M)
    const p = r.product
    /* A tile alone in its row — a single tile, or an odd last one — is centred. */
    const alone = col === 0 && r === selection.rows[selection.rows.length - 1]
    const x = alone ? (W - CELL_W) / 2 : M + col * (CELL_W + GAP_X)
    const shots = await tileShots(p, CELL_W, IMG_H, CROP_W, CROP_H)

    if (shots) {
      doc.image(shots.main, x, rowTop, { width: CELL_W, height: IMG_H })
      shots.crops.forEach((c, i) => doc.image(c, x + i * (CROP_W + CROP_GAP), rowTop + IMG_H + CROP_GAP, { width: CROP_W, height: CROP_H }))
    } else {
      drawTileFace(doc, p, x, rowTop, CELL_W, IMG_H)
      for (let i = 0; i < 3; i++) drawTileFace(doc, p, x + i * (CROP_W + CROP_GAP), rowTop + IMG_H + CROP_GAP, CROP_W, CROP_H)
    }

    const ty = rowTop + TEXT_Y
    doc.font(F.bold).fontSize(14).fillColor(INK).text(p.code, x, ty, { width: CELL_W - 110, lineBreak: false, ellipsis: true })
    doc.font(F.bold).fontSize(11).fillColor(r.rate == null ? SOFT : ACCENT)
       .text(r.listed, x, ty + 2, { width: CELL_W, align: 'right', lineBreak: false })
    if (r.rate != null && !r.custom && p.priceUnit !== 'sqft') {
      doc.font(F.regular).fontSize(7.5).fillColor(SOFT)
         .text(`about ${rupees(r.rate)} / sq ft`, x, ty + 16, { width: CELL_W, align: 'right', lineBreak: false })
    }
    const facts = [
      ['Size', `${String(p.size).replace('x', ' × ')} mm`], ['Thickness', p.thickness], ['Finish', p.finish],
      ['Collection', r.collection || '—'], ['Colour', p.colour],
      ['Availability', [STOCK[p.availability], p.availabilityNote].filter(Boolean).join(' — ') || '—'],
    ]
    const fw = CELL_W / 3
    facts.forEach(([k, v], i) => {
      const fx = x + (i % 3) * fw
      const fy = ty + 26 + Math.floor(i / 3) * 22
      doc.font(F.bold).fontSize(6.5).fillColor(FAINT).text(k.toUpperCase(), fx, fy, { characterSpacing: 0.9, width: fw - 6, lineBreak: false })
      doc.font(F.regular).fontSize(9).fillColor(INK).text(String(v), fx, fy + 9, { width: fw - 6, lineBreak: false, ellipsis: true })
    })

    if (col === 1) { rowTop += CELL_H + ROW_GAP; col = 0 } else col = 1
  }
  const noteY = Math.min(col === 1 ? rowTop + CELL_H + ROW_GAP : rowTop, H - 40)
  doc.font(F.regular).fontSize(7.5).fillColor(FAINT)
     .text('Rates are indicative and exclude taxes, transport and laying. Availability is as last recorded by the showroom.', M, noteY, { width: W - M * 2 })
}

/* ESTIMATE: rate per square foot × the area asked for = the amount, tile by tile, and a total. */
async function estimatePages(doc, bundle, selection) {
  const title = 'Estimate'
  const cols = [
    { k: 'TILE', x: 54, w: 72 }, { k: 'CODE', x: 134, w: 96 }, { k: 'SIZE (MM)', x: 234, w: 72 },
    { k: 'RATE / SQ FT', x: 306, w: 76, right: true }, { k: 'AREA (SQ FT)', x: 386, w: 70, right: true },
    { k: 'AMOUNT', x: 460, w: W - 54 - 460, right: true },
  ]
  const head = (first) => {
    let y = selectionHeader(doc, bundle, 'Amount per square foot', title,
      first ? 'Amount = rate per square foot × the area for each tile. Tiles are listed by product code.' : null)
    for (const c of cols) {
      doc.font(F.bold).fontSize(7).fillColor(FAINT)
         .text(c.k, c.x, y, { width: c.w, align: c.right ? 'right' : 'left', characterSpacing: 0.9, lineBreak: false })
    }
    y += 14
    doc.moveTo(54, y).lineTo(W - 54, y).lineWidth(0.8).stroke(LINE)
    return y + 8
  }
  let y = head(true)
  const ROW = 84
  const THUMB = 72
  for (const r of selection.rows) {
    if (y + ROW > H - 150) y = head(false)
    const p = r.product
    const t = await thumbOf(p, THUMB)
    if (t.image) doc.image(t.image, 54 + (THUMB - t.w) / 2, y + (THUMB - t.h) / 2, { width: t.w, height: t.h })
    else drawTileFace(doc, p, 54 + (THUMB - t.w) / 2, y + (THUMB - t.h) / 2, t.w, t.h)
    const cell = (c, text, opts = {}) => doc.font(opts.bold ? F.bold : F.regular).fontSize(opts.size ?? 10.5).fillColor(opts.colour ?? INK)
      .text(text, c.x, y + (opts.dy ?? 12), { width: c.w, align: c.right ? 'right' : 'left', lineBreak: false, ellipsis: true })
    cell(cols[1], p.code, { bold: true, dy: 26 })
    cell(cols[1], [p.finish, p.type].filter(Boolean).join(' · '), { size: 8, colour: SOFT, dy: 42 })
    cell(cols[2], p.size.replace('x', ' × '), { dy: 32 })
    cell(cols[3], r.rate == null ? 'On request' : r.custom ? `Rs. ${tidyNumber(r.rate)}` : rupees(r.rate), r.rate == null ? { colour: SOFT, size: 9, dy: 32 } : { dy: 32 })
    cell(cols[4], r.area == null ? '—' : tidyNumber(r.area), { dy: r.pieces ? 26 : 32 })
    if (r.pieces) cell(cols[4], `about ${r.pieces.toLocaleString('en-IN')} pcs`, { size: 7.5, colour: SOFT, dy: 42 })
    cell(cols[5], r.amount == null ? '—' : rupees(r.amount), { bold: r.amount != null, dy: 32 })
    y += ROW
    doc.moveTo(54, y - 6).lineTo(W - 54, y - 6).lineWidth(0.5).stroke(LINE)
  }

  y += 6
  doc.rect(228, y, W - 54 - 228, 44).fill(GROUND)
  doc.font(F.bold).fontSize(8).fillColor(FAINT)
     .text(selection.partial ? 'TOTAL OF THE AMOUNTS SHOWN' : 'TOTAL', 238, y + 9, { characterSpacing: 1.1, lineBreak: false })
  doc.font(F.regular).fontSize(9).fillColor(SOFT)
     .text(`${tidyNumber(selection.totalArea)} sq ft`, 238, y + 24, { lineBreak: false })
  doc.font(F.bold).fontSize(17).fillColor(INK)
     .text(rupees(selection.total), 410, y + 13, { width: W - 54 - 410 - 10, align: 'right', lineBreak: false })
  y += 60
  const notes = [
    selection.partial ? 'A tile shown as "On request" or without an area is not in the total — ask your contact for its rate.' : null,
    'Rates per piece or per square metre are converted to square feet from the tile\'s size. Piece counts are the area divided by one tile, rounded up, with no allowance for cutting or wastage (usually 5 to 10 % more).',
    'This is an indicative estimate, not a quotation: taxes, transport and laying are extra, and rates can change.',
  ].filter(Boolean)
  doc.font(F.regular).fontSize(8).fillColor(FAINT).text(notes.join('\n'), 54, y, { width: CONTENT_W, lineGap: 2 })
}

/* ---------- back page: the QR again ---------- */

function backPage(doc, bundle, qrBuf, shareUrl) {
  doc.addPage()
  doc.rect(0, 0, W, H).fill(GROUND)
  drawLogo(doc)

  const qrSize = 210
  const qx = (W - qrSize) / 2
  doc.image(qrBuf, qx, 250, { width: qrSize })

  doc.font(F.bold).fontSize(17).fillColor(INK)
     .text('Return to the live version', 54, 250 + qrSize + 34, { width: CONTENT_W, align: 'center' })
  doc.font(F.regular).fontSize(10.5).fillColor(SOFT)
     .text('Scan this code to reopen everything shown in your visit, with full specifications.',
           54, doc.y + 8, { width: CONTENT_W, align: 'center' })
  doc.font(F.regular).fontSize(8).fillColor(FAINT)
     .text(shareUrl, 54, doc.y + 14, { width: CONTENT_W, align: 'center' })

  if (bundle.salesName) {
    doc.font(F.bold).fontSize(8).fillColor(FAINT)
       .text('YOUR CONTACT AT TILE THEORY', 54, H - 132, { width: CONTENT_W, align: 'center', characterSpacing: 1.2 })
    doc.font(F.bold).fontSize(13).fillColor(INK)
       .text(bundle.salesName, 54, H - 118, { width: CONTENT_W, align: 'center' })
    if (bundle.salesPhone) {
      doc.font(F.regular).fontSize(11.5).fillColor(SOFT)
         .text(bundle.salesPhone, 54, doc.y + 2, { width: CONTENT_W, align: 'center' })
    }
  }
  doc.font(F.regular).fontSize(8.5).fillColor(FAINT)
     .text(`Prepared ${formatDate(bundle.createdAt)}${bundle.clientName ? ` for ${bundle.clientName}` : ''}`,
           54, H - 80, { width: CONTENT_W, align: 'center' })
  doc.fontSize(7.5).fillColor(FAINT)
     .text('Specifications are drawn live from the Tile Theory catalogue. Colour reproduction in print is indicative.',
           54, H - 66, { width: CONTENT_W, align: 'center' })
}

function firstProduct(bundle) {
  for (const s of bundle.sections) {
    if (s.kind === 'product') return getProduct(s.productId)
    if (s.kind === 'collection') return productsInCollection(s.collectionId)[0]
    if (s.kind === 'catalogue') {
      const cat = getCatalogue(s.catalogueId)
      if (cat) return getProduct(cat.productIds[0])
    }
    if (s.kind === 'design') {
      const ids = productIdsOfItems(s.design?.items ?? [])
      if (ids.length) return getProduct(ids[0])
    }
    if (s.kind === 'render' && s.render?.productIds?.length) return getProduct(s.render.productIds[0])
  }
  return null
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}
