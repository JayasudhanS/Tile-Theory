import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { drawTileFace } from '../render/tileFace.js'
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
    Title: bundle.title, Author: 'HYBRID', Creator: 'HYBRID Showroom',
  } })

  const chunks = []
  doc.on('data', (c) => chunks.push(c))
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))))

  const qrDataUrl = await QRCode.toDataURL(shareUrl, { margin: 1, width: 600, color: { dark: INK, light: '#ffffff' } })
  const qrBuf = Buffer.from(qrDataUrl.split(',')[1], 'base64')

  cover(doc, bundle)

  for (const section of bundle.sections) {
    if (section.kind === 'product') productPages(doc, section)
    else if (section.kind === 'collection') collectionPages(doc, section)
    else if (section.kind === 'catalogue') cataloguePages(doc, section)
    else if (section.kind === 'room') roomPages(doc, section)
    else if (section.kind === 'design') designPages(doc, section)
    else if (section.kind === 'render') renderPages(doc, section)
  }

  backPage(doc, bundle, qrBuf, shareUrl)
  doc.end()
  return done
}

/* ---------- shared furniture ---------- */

function cover(doc, bundle) {
  doc.addPage()
  doc.rect(0, 0, W, H).fill(GROUND)

  doc.fillColor(INK).fontSize(11).font('Helvetica-Bold')
     .text('H Y B R I D', 54, 64, { characterSpacing: 3 })

  // The first rendered mockup when there is one; else a feature tile face.
  const shot = bundle.sections.find((s) => s.kind === 'render' && s.renderImage)
  const hero = shot ? null : firstProduct(bundle)
  if (shot) doc.image(shot.renderImage, 54, 150, { fit: [CONTENT_W, 300], align: 'center', valign: 'center' })
  else if (hero) drawTileFace(doc, hero, 54, 150, CONTENT_W, 300)

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(34)
     .text(bundle.title, 54, 486, { width: CONTENT_W, lineGap: 2 })

  if (bundle.subtitle) {
    doc.font('Helvetica').fontSize(13).fillColor(SOFT)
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
    doc.font('Helvetica-Bold').fontSize(8).fillColor(FAINT)
       .text(k.toUpperCase(), x, y, { characterSpacing: 1.2 })
    doc.font('Helvetica').fontSize(12).fillColor(INK).text(v, x, y + 13)
  })
}

function sectionHeader(doc, kicker, title) {
  doc.addPage()
  doc.fillColor(FAINT).font('Helvetica-Bold').fontSize(8)
     .text(kicker.toUpperCase(), 54, 54, { characterSpacing: 1.4 })
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(24)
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
  let y = sectionHeader(doc, collection?.name ?? 'Product', p.name)

  // Large product image + surface close-up (spec §19 product row)
  const imgH = 250
  const closeW = 150
  drawTileFace(doc, p, 54, y, CONTENT_W - closeW - 12, imgH)
  drawTileFace(doc, p, 54 + CONTENT_W - closeW, y, closeW, imgH)
  doc.font('Helvetica-Bold').fontSize(7).fillColor('#ffffff')
     .text('SURFACE CLOSE-UP', 54 + CONTENT_W - closeW + 8, y + imgH - 16, { characterSpacing: 1 })

  y += imgH + 24
  doc.font('Helvetica').fontSize(11).fillColor(SOFT)
     .text(p.description, 54, y, { width: CONTENT_W, lineGap: 3 })
  y = doc.y + 20

  y = specTable(doc, p, y)

  if (collection) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor(FAINT)
       .text('COLLECTION', 54, y + 10, { characterSpacing: 1.4 })
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text(collection.name, 54, y + 24)
    doc.font('Helvetica').fontSize(10).fillColor(SOFT)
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
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(FAINT)
       .text(k.toUpperCase(), x, ry, { characterSpacing: 1.1, width: colW - 12 })
    doc.font('Helvetica').fontSize(11.5).fillColor(INK)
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

  doc.font('Helvetica').fontSize(11).fillColor(SOFT)
     .text(c.story, 54, y, { width: CONTENT_W, lineGap: 3 })
  y = doc.y + 18

  doc.font('Helvetica-Bold').fontSize(8).fillColor(FAINT)
     .text('AVAILABLE SIZES', 54, y, { characterSpacing: 1.4 })
  doc.font('Helvetica').fontSize(11.5).fillColor(INK)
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
      doc.fillColor(FAINT).font('Helvetica-Bold').fontSize(8)
         .text(title.toUpperCase(), 54, 54, { characterSpacing: 1.4 })
      doc.fillColor(SOFT).font('Helvetica').fontSize(8)
         .text(`${items.length} products`, 54, 54, { width: CONTENT_W, align: 'right' })
    }
    const col = idxOnPage % perRow
    const row = Math.floor(idxOnPage / perRow)
    const x = 54 + col * (cardW + gap)
    const y = 84 + row * (cardH + 24)
    const p = items[i]

    drawTileFace(doc, p, x, y, cardW, cardW * 0.62)
    const ty = y + cardW * 0.62 + 8
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK)
       .text(p.name, x, ty, { width: cardW, ellipsis: true })
    doc.font('Helvetica').fontSize(8).fillColor(FAINT)
       .text(p.code, x, ty + 12, { width: cardW })
    doc.font('Helvetica').fontSize(8).fillColor(SOFT)
       .text(p.finish, x, ty + 23, { width: cardW, ellipsis: true })
    doc.text(`${p.size.replace('x', ' × ')} mm · ${p.thickness}`, x, ty + 34, { width: cardW, ellipsis: true })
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

  doc.font('Helvetica').fontSize(10.5).fillColor(SOFT)
     .text(room.description || 'No description was written for this mockup.', 54, y, { width: CONTENT_W, lineGap: 2 })
}

/* ---------- TT Moodboards: a rendered mockup ---------- */

/*
  The picture the client approved, as large as the page allows, then what it
  was asked for and which tile went where, then the tiles' specifications.
  A render whose picture could not be read still prints its tiles.
*/
const SOURCE_LABEL = { freestyle: 'Free Style mockup', iva: 'Try IVA Custom mockup', moodboard: 'Moodboard mockup' }

function renderPages(doc, section) {
  const r = section.render
  if (!r) return
  let y = sectionHeader(doc, SOURCE_LABEL[r.source] ?? 'Rendered mockup', r.name || 'Mockup')

  if (section.renderImage) {
    const boxH = 330
    doc.image(section.renderImage, 54, y, { fit: [CONTENT_W, boxH], align: 'center', valign: 'center' })
    y += boxH + 18
  }

  if (r.description) {
    doc.font('Helvetica').fontSize(10.5).fillColor(SOFT)
       .text(r.description, 54, y, { width: CONTENT_W, lineGap: 2 })
    y = doc.y + 14
  }

  const placed = (r.placements ?? [])
    .map((pl) => ({ surface: pl.surface, product: getProduct(pl.productId) }))
    .filter((x) => x.product)
  if (placed.length) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor(FAINT)
       .text('WHICH TILE WENT WHERE', 54, y, { characterSpacing: 1.3 })
    y += 16
    for (const { surface, product } of placed) {
      if (y > H - 80) { doc.addPage(); y = 54 }
      drawTileFace(doc, product, 54, y, 26, 26)
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK)
         .text(product.name, 90, y + 2, { width: CONTENT_W - 36 })
      doc.font('Helvetica').fontSize(9).fillColor(SOFT)
         .text(`${surface} · ${product.code} · ${product.size.replace('x', ' × ')} mm · ${product.finish}`, 90, y + 15, { width: CONTENT_W - 36 })
      y += 36
    }
  }

  const used = (r.productIds ?? []).map(getProduct).filter(Boolean)
  if (used.length) productGridPages(doc, used, `${r.name || 'Mockup'} — tiles used`)
}

/* ---------- moodboard / free style ---------- */

function designPages(doc, section) {
  const design = section.design
  if (!design) return
  const kindLabel = design.kind === 'moodboard' ? 'Moodboard' : 'Free Style design'
  const y = sectionHeader(doc, kindLabel, design.name)

  /* A moodboard laid on the wooden tray is square, as it is on the iPad;
     an older board is portrait, and a Free Style layout landscape. */
  const onTray = design.items.some((it) => it && it.tray)
  const boxW = design.kind === 'moodboard' ? CONTENT_W * 0.72 : CONTENT_W
  const boxH = design.kind === 'moodboard' ? (onTray ? boxW : boxW * 1.25) : boxW * (2 / 3)
  const boxX = 54 + (CONTENT_W - boxW) / 2

  drawComposition(doc, design.items, boxX, y, boxW, boxH, onTray)

  const used = productIdsOfItems(design.items).map(getProduct).filter(Boolean)
  productGridPages(doc, used, `${design.name} — products used`)

  // The colour palette, when the board carries one (spec §19 moodboard row).
  const swatches = design.items.filter((i) => i.kind === 'swatch' && i.colour)
  if (swatches.length > 0) {
    const py = sectionHeader(doc, 'Colour palette', design.name)
    const sw = (CONTENT_W - 12 * (swatches.length - 1)) / swatches.length
    swatches.forEach((s, i) => {
      const x = 54 + i * (sw + 12)
      doc.rect(x, py, sw, 90).fill(s.colour)
      doc.font('Helvetica').fontSize(8).fillColor(SOFT)
         .text(String(s.colour).toUpperCase(), x, py + 98, { width: sw, align: 'center' })
    })
  }
}

/*
  Draw a composition the way the canvas draws it: fractional geometry scaled into
  the box, painted back to front. The same items object that rendered on the iPad
  renders here, which is what keeps the document faithful to what was shown.
*/
function drawComposition(doc, items, x, y, w, h, onTray = false) {
  doc.save()
  if (onTray) {
    /* The tray: warm wood with its rim, and the samples on the floor inside. */
    doc.roundedRect(x, y, w, h, 14).fill('#A9754A')
    doc.roundedRect(x + w * 0.055, y + h * 0.055, w * 0.89, h * 0.89, 8).fill('#B9855A')
  } else {
    doc.rect(x, y, w, h).fill('#ffffff')
  }
  doc.rect(x, y, w, h).clip()

  /*
    Bundles created before section validation existed may carry incomplete
    items. A PDF that renders an empty board is a poor document; a PDF that
    throws is a failure in front of a client. Degrade, never crash.
  */
  const safeItems = Array.isArray(items) ? items.filter((it) => it && typeof it === 'object') : []

  /*
    Geometry is FRACTIONS of the box (0–1). Boards saved by an older build
    wrote per cent, which drew every piece far outside the box and left the
    document with an empty board — so anything over 1.5 is read as per cent.
  */
  const big = safeItems.some((it) => num(it.x, 0) > 1.5 || num(it.y, 0) > 1.5 || num(it.w, 0) > 1.5)
  const f = big ? 0.01 : 1
  /* On the tray the samples sit on the floor, inside the rim. */
  const fx = onTray ? x + w * 0.074 : x
  const fy = onTray ? y + h * 0.074 : y
  const fw = onTray ? w * 0.852 : w
  const fh = onTray ? h * 0.852 : h

  for (const item of [...safeItems].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) {
    const ix = fx + num(item.x, 0) * f * fw
    const iy = fy + num(item.y, 0) * f * fh
    const iw = Math.max(2, num(item.w, 0.2) * f * fw)
    const ih = Math.max(2, num(item.h, 0.2) * f * fh)

    if (item.kind === 'swatch') {
      doc.rect(ix, iy, iw, ih).fill(item.colour ?? '#cccccc')
      continue
    }
    if (item.kind === 'text') {
      doc.font('Helvetica-Bold').fontSize(Math.max(8, ih * 0.5)).fillColor(INK)
         .text(String(item.text ?? ''), ix, iy + ih * 0.2, { width: iw, characterSpacing: 1.6 })
      continue
    }
    const product = getProduct(item.productId)
    if (product) drawTileFace(doc, product, ix, iy, iw, ih)
  }

  doc.restore()
  doc.rect(x, y, w, h).lineWidth(1).stroke(LINE)
}

function productIdsOfItems(items) {
  const seen = []
  const safe = Array.isArray(items) ? items.filter((it) => it && typeof it === 'object') : []
  for (const i of [...safe].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) {
    if (i.kind === 'material' && i.productId && !seen.includes(i.productId)) seen.push(i.productId)
  }
  return seen
}

/** Coerces a possibly-missing numeric field to something drawable. */
function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback
}

/* ---------- back page: the QR again ---------- */

function backPage(doc, bundle, qrBuf, shareUrl) {
  doc.addPage()
  doc.rect(0, 0, W, H).fill(GROUND)
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11)
     .text('H Y B R I D', 54, 64, { characterSpacing: 3 })

  const qrSize = 210
  const qx = (W - qrSize) / 2
  doc.image(qrBuf, qx, 250, { width: qrSize })

  doc.font('Helvetica-Bold').fontSize(17).fillColor(INK)
     .text('Return to the live version', 54, 250 + qrSize + 34, { width: CONTENT_W, align: 'center' })
  doc.font('Helvetica').fontSize(10.5).fillColor(SOFT)
     .text('Scan this code to reopen everything shown in your visit, with full specifications.',
           54, doc.y + 8, { width: CONTENT_W, align: 'center' })
  doc.font('Helvetica').fontSize(8).fillColor(FAINT)
     .text(shareUrl, 54, doc.y + 14, { width: CONTENT_W, align: 'center' })

  doc.font('Helvetica').fontSize(8.5).fillColor(FAINT)
     .text(`Prepared ${formatDate(bundle.createdAt)}${bundle.clientName ? ` for ${bundle.clientName}` : ''}`,
           54, H - 80, { width: CONTENT_W, align: 'center' })
  doc.fontSize(7.5).fillColor(FAINT)
     .text('Specifications are drawn live from the HYBRID catalogue. Colour reproduction in print is indicative.',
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
