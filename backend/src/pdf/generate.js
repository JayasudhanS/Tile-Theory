import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { drawTileFace } from '../render/tileFace.js'
import { logoPng } from '../brand.js'
import { brandFontPath } from '../render/fonts.js'
import { foldBoards, tileFacts, boardImageFor } from '../share/boards.js'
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

function cover(doc, bundle) {
  doc.addPage()
  doc.rect(0, 0, W, H).fill(GROUND)

  drawLogo(doc)

  // The first rendered mockup when there is one; else a feature tile face.
  const shot = bundle.sections.find((s) => s.kind === 'render' && s.renderImage)
  const hero = shot ? null : firstProduct(bundle)
  if (shot) doc.image(shot.renderImage, 54, 150, { fit: [CONTENT_W, 300], align: 'center', valign: 'center' })
  else if (hero) drawTileFace(doc, hero, 54, 150, CONTENT_W, 300)

  doc.fillColor(INK).font(F.bold).fontSize(34)
     .text(bundle.title, 54, 486, { width: CONTENT_W, lineGap: 2 })

  if (bundle.subtitle) {
    doc.font(F.regular).fontSize(13).fillColor(SOFT)
       .text(bundle.subtitle, 54, doc.y + 8, { width: CONTENT_W })
  }

  // Client / project / date block (spec §19)
  let y = 690
  doc.moveTo(54, y).lineTo(W - 54, y).lineWidth(1).stroke(LINE)
  y += 16
  const meta = []
  if (bundle.clientName) meta.push(['Client', bundle.clientName])
  if (bundle.projectName) meta.push(['Project', bundle.projectName])
  meta.push(['Date', formatDate(bundle.createdAt)])
  meta.forEach(([k, v], i) => {
    const x = 54 + i * (CONTENT_W / meta.length)
    doc.font(F.bold).fontSize(8).fillColor(FAINT)
       .text(k.toUpperCase(), x, y, { characterSpacing: 1.2 })
    doc.font(F.regular).fontSize(12).fillColor(INK).text(v, x, y + 13)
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
    ['Size', `${p.size.replace('x', ' × ')} mm`], ['Thickness', p.thickness],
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

function drawCard(doc, facts, x, y, width, m) {
  doc.roundedRect(x, y, width, m.height, 2.5).lineWidth(0.6).stroke(HAIR)

  /* The tile, contained in its box — never cropped, the way the web card holds
     it — and drawn as the app draws it when it has no photograph. */
  const tx = x + CARD_PAD
  const inner = m.height - CARD_PAD * 2
  const [tw, th] = thumbSize(facts.product)
  drawTileFace(doc, facts.product, tx + (THUMB_W - tw) / 2, y + CARD_PAD + (inner - th) / 2, tw, th)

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
    drawCard(doc, facts[i], regions[at].x, regions[at].y, COL_W, m)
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
      drawCard(doc, f, PM + col * (COL_W + GAP), gy, COL_W, m)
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
