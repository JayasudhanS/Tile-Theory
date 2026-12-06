import { logoDataUri } from '../brand.js'
import { sizeLabel } from '../ai/tileRules.js'
import { tileFaceSvg } from '../render/tileFace.js'
import { foldBoards, tileFacts } from '../share/boards.js'
import { selectionOf, rupees, tidyNumber } from '../share/selection.js'
/* Catalogue data now comes from the database, via the in-memory cache. Same
   lookup names, still synchronous — the page markup below is unchanged. */
import {
  getProduct, getCollection, getCatalogue, productsInCollection, getRoom,
} from '../repo/cache.js'

/*
  The page the CLIENT's phone opens after scanning the QR (diagram §12 steps 5–7).

  This is the only part of Tile Theory the client actually touches, so it is built for
  a phone held in one hand, not for the iPad: single column, large type, the
  download as the primary action. It resolves product references against the live
  catalogue at request time, so specs are always current.
*/

const STOCK = { 'in-stock': 'In stock', 'low-stock': 'Low stock', 'out-of-stock': 'Out of stock', 'made-to-order': 'Made to order' }

/* A tile selection from the Product Portfolio: details, or an estimate. Codes only. */
function renderSelection(sel) {
  const face = (p) => p.imageKey
    ? `<img src="/assets/${esc(p.imageKey)}/card.webp" alt="${esc(p.code)}" loading="lazy">`
    : tileFaceSvg(p, 300)
  if (sel.format === 'estimate') {
    return `<section>
  <div class="skicker">Amount per square foot</div>
  <h2>Estimate</h2>
  <div class="est">
    ${sel.rows.map((r) => `<div class="est-row">
      <div class="est-face">${face(r.product)}</div>
      <div class="est-what"><b>${esc(r.product.code)}</b><span>${esc(sizeLabel(r.product.size))} · ${esc(r.product.finish)}</span></div>
      <div class="est-num"><span>Rate / sq ft</span><b>${r.rate == null ? 'On request' : esc(rupees(r.rate))}</b></div>
      <div class="est-num"><span>Area</span><b>${r.area == null ? '—' : `${esc(tidyNumber(r.area))} sq ft`}</b></div>
      <div class="est-num est-amt"><span>Amount</span><b>${r.amount == null ? '—' : esc(rupees(r.amount))}</b></div>
    </div>`).join('')}
    <div class="est-total"><span>${sel.partial ? 'Total of the amounts shown' : 'Total'} · ${esc(tidyNumber(sel.totalArea))} sq ft</span><b>${esc(rupees(sel.total))}</b></div>
  </div>
  <p class="story">Indicative estimate, not a quotation. Taxes, transport and laying are extra.</p>
</section>`
  }
  return `<section>
  <div class="skicker">Product details</div>
  <h2>${sel.rows.length} tile${sel.rows.length === 1 ? '' : 's'} selected for you</h2>
  <div class="grid">
    ${sel.rows.map((r) => { const p = r.product; return `<div class="card">
      <div class="face">${face(p)}</div>
      <div class="body">
        <div class="nm">${esc(p.code)}</div>
        <div class="sp">${esc(p.type)} · ${esc(p.finish)} · ${esc(p.colour)}<br>${esc(sizeLabel(p.size))} · ${esc(p.thickness)}${r.collection ? `<br>${esc(r.collection)}` : ''}${STOCK[p.availability] ? `<br>${esc(STOCK[p.availability])}` : ''}</div>
        <div class="rate">${esc(r.listed)}</div>
      </div></div>` }).join('')}
  </div>
</section>`
}

export function renderLandingPage(bundle, { pdfUrl, shareUrl }) {
  const selection = selectionOf(bundle)
  /* A board and the mockups made from it are one unit, as in the reference
     document; everything else keeps its own section. */
  let boardNo = 0
  const groups = selection ? [] : foldBoards(bundle.sections).map((s) => {
    if (s.kind === 'board') return { ...s, board: true, no: boardNo++, facts: tileFacts(s.productIds, { codeOnly: true }) }
    return resolveSection(s)
  }).filter(Boolean)
  const productCount = selection ? selection.rows.length : groups.reduce(
    (n, g) => n + (g.board ? g.facts.length : g.products.length), 0)

  const LOGO = logoDataUri()
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(bundle.title)} — Tile Theory</title>
<link rel="icon" href="data:,">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;800&display=swap" rel="stylesheet">
<meta name="theme-color" content="#F9F8F6">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{color-scheme:light;--ground:#F9F8F6;--raised:#FFFFFF;--ink:#2B2D2F;--soft:#5F6164;--faint:#8C8E90;--line:rgba(43,45,47,.14);--accent:#D97452;--accent-deep:#C2603F;--sage:#7A8F75}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:var(--ground);color:var(--ink);-webkit-font-smoothing:antialiased;padding-bottom:96px}
  header{position:sticky;top:0;z-index:2;padding:22px 20px 16px;border-bottom:1px solid var(--line);background:rgba(249,248,246,.72);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3)}
  .logo{display:block;height:52px;width:auto}
  .brand{font-size:12px;font-weight:700;letter-spacing:.28em;color:var(--accent)}
  h1{font-size:28px;letter-spacing:-.02em;margin-top:14px;line-height:1.15}
  .sub{color:var(--soft);font-size:15px;margin-top:8px}
  .meta{display:flex;gap:18px;flex-wrap:wrap;margin-top:16px;font-size:13px;color:var(--faint)}
  .meta b{display:block;color:var(--ink);font-weight:600;font-size:14px;margin-top:2px}
  section{padding:24px 20px 8px}
  .skicker{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
  h2{font-size:21px;margin-top:6px;letter-spacing:-.01em}
  .story{color:var(--soft);font-size:15px;line-height:1.55;margin-top:10px}
  .shot{display:block;width:100%;border-radius:14px;margin-top:16px;background:var(--raised)}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
  .card{background:var(--raised);border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(43,45,47,.06),0 8px 22px -14px rgba(43,45,47,.25);animation:rise .5s cubic-bezier(.16,1,.3,1) both}
  .card:nth-child(2){animation-delay:.05s}.card:nth-child(3){animation-delay:.1s}.card:nth-child(4){animation-delay:.15s}.card:nth-child(n+5){animation-delay:.2s}
  @keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  @media (prefers-reduced-motion:reduce){.card{animation:none}}
  .card .face{aspect-ratio:1;background:#ddd}
  .card .face svg{width:100%;height:100%;display:block}
  .card .body{padding:11px 12px 13px}
  .nm{font-size:14px;font-weight:600;line-height:1.25}
  .cd{font-size:11px;color:var(--faint);margin-top:2px}
  .sp{font-size:12px;color:var(--soft);margin-top:6px;line-height:1.5}
  .count{font-size:13px;color:var(--faint);margin-top:4px}
  .dl{position:fixed;left:0;right:0;bottom:0;padding:14px 20px calc(14px + env(safe-area-inset-bottom));background:rgba(249,248,246,.7);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);border-top:1px solid var(--line);display:flex;gap:10px}
  .dl a{flex:1;display:flex;align-items:center;justify-content:center;gap:10px;height:58px;border-radius:999px;background:var(--accent);color:#fff;text-decoration:none;font-size:17px;font-weight:600;box-shadow:0 10px 24px -12px rgba(217,116,82,.8);transition:background .16s,transform .16s}
  .dl a:hover{background:var(--accent-deep);transform:translateY(-1px)}
  .dl a+a{background:transparent;color:var(--accent);border:1.5px solid var(--accent);box-shadow:none}
  .dl a:active{transform:scale(.98)}
  .bd{padding:24px 20px 8px;font-family:"Montserrat",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
  .bd *{font-family:inherit}
  .bd-sheet{display:grid;grid-template-columns:1fr;gap:30px;margin-top:14px;background:#fff;padding:20px;box-shadow:0 0 10px rgba(0,0,0,.1)}
  .bd-img{display:block;width:100%;height:auto}
  .bd-tiles{display:flex;flex-direction:column;gap:10px}
  .bd-tile{display:grid;grid-template-columns:1fr;gap:20px;align-items:center;text-align:center;border:1px solid #ddd;border-radius:5px;padding:15px;background:#fff}
  .bd-thumb{width:100%;max-height:180px;margin:0 auto;display:flex;justify-content:center;background:#fff}
  .bd-thumb img,.bd-thumb svg{max-height:180px;max-width:100%;width:auto;height:auto;object-fit:contain;display:block}
  .bd-title{font-size:20px;font-weight:800;margin:0 0 10px;color:#000;text-transform:uppercase}
  .bd-meta{font-size:11px;font-weight:600;color:#555;text-transform:uppercase;margin-bottom:2px}
  .bd-val{font-size:14px;font-weight:800;color:#000;text-transform:uppercase;margin-bottom:12px}
  .bd-3d{grid-column:1/-1;border-top:2px solid #eaeaea;padding-top:30px;display:grid;gap:20px}
  .bd-3d figure{border:1px solid #ddd;border-radius:5px;padding:15px;background:#fff}
  .bd-3d img{width:100%;height:auto;display:block;border-radius:3px}
  .bd-3d figcaption{font-size:12px;font-weight:500;color:#555;margin-top:12px;line-height:1.55}
  @media (min-width:900px){
    .bd-sheet{grid-template-columns:1fr 1fr;max-width:1100px;margin-left:auto;margin-right:auto}
    .bd-tile{grid-template-columns:1fr 2fr;text-align:left}
    .bd-thumb{margin:0}
  }
  .card .face img{width:100%;height:100%;object-fit:cover;display:block}
  .rate{margin-top:6px;font-weight:700;color:var(--ink)}
  .meta .tel{display:block;color:inherit;font-weight:400;text-decoration:underline}
  .est{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#fff}
  .est-row{display:grid;grid-template-columns:52px 1.4fr 1fr 1fr 1fr;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line)}
  .est-face{width:52px;height:52px;border-radius:6px;overflow:hidden}
  .est-face img,.est-face svg{width:100%;height:100%;object-fit:cover;display:block}
  .est-what b{display:block;font-size:15px}.est-what span,.est-num span{display:block;font-size:11px;color:var(--faint)}
  .est-num{text-align:right}.est-num b{font-size:14px}
  .est-total{display:flex;justify-content:space-between;align-items:baseline;padding:14px 12px;background:var(--ground,#f4f1ec)}
  .est-total b{font-size:20px}
  @media (max-width:560px){.est-row{grid-template-columns:44px 1fr 1fr}.est-face{width:44px;height:44px}.est-num{text-align:left}.est-amt{grid-column:2 / -1}}
  footer{padding:26px 20px 10px;color:var(--faint);font-size:12px;line-height:1.6;text-align:center}
</style></head>
<body>
<header>
  ${LOGO ? `<img class="logo" src="${LOGO}" alt="Tile Theory">` : '<div class="brand">T I L E &nbsp; T H E O R Y</div>'}
  <h1>${esc(bundle.title)}</h1>
  ${bundle.subtitle ? `<p class="sub">${esc(bundle.subtitle)}</p>` : ''}
  <div class="meta">
    ${bundle.clientName ? `<div>Client<b>${esc(bundle.clientName)}</b></div>` : ''}
    ${bundle.clientPhone ? `<div>Client phone<b>${esc(bundle.clientPhone)}</b></div>` : ''}
    ${bundle.clientAddress ? `<div>Address<b>${esc(bundle.clientAddress)}</b></div>` : ''}
    ${bundle.projectName ? `<div>Project<b>${esc(bundle.projectName)}</b></div>` : ''}
    <div>Date<b>${new Date(bundle.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</b></div>
    <div>Products<b>${productCount}</b></div>
    ${bundle.salesName ? `<div>Your contact<b>${esc(bundle.salesName)}</b>${bundle.salesPhone ? `<a class="tel" href="tel:${esc(bundle.salesPhone.replace(/[^+\d]/g, ''))}">${esc(bundle.salesPhone)}</a>` : ''}</div>` : ''}
  </div>
</header>

${selection ? renderSelection(selection) : groups.map((g) => renderGroup(g, shareUrl)).join('')}

<footer>
  Specifications are drawn live from the Tile Theory catalogue.<br>
  Colour reproduction on screen is indicative.<br><br>
  <span style="font-size:11px">${esc(shareUrl)}</span>
</footer>

<div class="dl"><a href="${pdfUrl}" target="_blank" rel="noopener">View PDF</a> <a href="${pdfUrl}?download=1" download>Download PDF</a></div>
</body></html>`
}

function renderBoard(g, shareUrl) {
  const tiles = g.facts.map((f) => {
    const p = f.product
    const thumb = p.imageKey
      ? `<img src="/assets/${esc(p.imageKey)}/card.webp" alt="${esc(p.code)}" loading="lazy">`
      : tileFaceSvg(p, 300)
    return `<div class="bd-tile">
      <div class="bd-thumb">${thumb}</div>
      <div>
        <h3 class="bd-title">${esc(f.title)}</h3>
        <div class="bd-meta">Available Size</div>
        <div class="bd-val">${esc(f.sizes.join(' | '))}</div>
        <div class="bd-meta">Available Surface</div>
        <div class="bd-val">${esc(f.surface || '-')}</div>
        <div class="bd-meta">Collection Name</div>
        <div class="bd-val">${esc(f.collection || '-')}</div>
      </div>
    </div>`
  }).join('')

  const mockups = g.renders.map((r) => {
    const placed = (r.render.placements ?? [])
      .map((pl) => { const p = getProduct(pl.productId); return p ? `${esc(pl.surface)} — ${esc(p.code)}${pl.size ? ` (${esc(sizeLabel(pl.size))})` : ''}` : null })
      .filter(Boolean)
      .join(' &nbsp;·&nbsp; ')
    const caption = [placed, r.render.description ? esc(r.render.description) : ''].filter(Boolean).join('<br>')
    return `<figure>
      <img src="/assets/${esc(r.render.imageKey)}/full.webp" alt="${esc(r.render.name || 'Mockup')}" loading="lazy">
      ${caption ? `<figcaption>${caption}</figcaption>` : ''}
    </figure>`
  }).join('')

  return `<section class="bd">
  <div class="skicker">${esc(g.label)}</div>
  <h2>${esc(g.title)}</h2>
  <div class="bd-sheet">
    ${g.facts.length ? `<div><img class="bd-img" src="${esc(shareUrl)}/board/${g.no}.jpg" alt="${esc(g.title)}"></div>` : '<div></div>'}
    <div class="bd-tiles">${tiles}</div>
    ${mockups ? `<div class="bd-3d">${mockups}</div>` : ''}
  </div>
</section>`
}

function renderGroup(g, shareUrl) {
  if (g.board) return renderBoard(g, shareUrl)
  return `<section>
  <div class="skicker">${esc(g.kicker)}</div>
  <h2>${esc(g.title)}</h2>
  ${g.image ? `<img class="shot" src="${esc(g.image)}" alt="${esc(g.title)}" loading="lazy">` : ''}
  ${g.story ? `<p class="story">${esc(g.story)}</p>` : ''}
  ${g.products.length === 0 && g.image ? '' : `<div class="count">${g.products.length} product${g.products.length === 1 ? '' : 's'}${g.sizes ? ` · ${g.sizes.length} sizes` : ''}</div>
  <div class="grid">
    ${g.products.map((p) => `<div class="card">
      <div class="face">${tileFaceSvg(p, 300)}</div>
      <div class="body">
        <div class="nm">${esc(p.code)}</div>
        <div class="cd">${esc(p.code)}</div>
        <div class="sp">${esc(p.type)} · ${esc(p.finish)}<br>${esc(sizeLabel(p.size))} · ${esc(p.thickness)}</div>
      </div></div>`).join('')}
  </div>`}
</section>`
}

function resolveSection(s) {
  if (s.kind === 'product') {
    const p = getProduct(s.productId)
    if (!p) return null
    const c = getCollection(p.collectionId)
    return { kicker: c?.name ?? 'Product', title: p.code, story: p.description, products: [p] }
  }
  if (s.kind === 'collection') {
    const c = getCollection(s.collectionId)
    if (!c) return null
    return { kicker: 'Collection', title: c.name, story: c.story, sizes: c.sizes, products: productsInCollection(c.id) }
  }
  if (s.kind === 'catalogue') {
    const cat = getCatalogue(s.catalogueId)
    if (!cat) return null
    return { kicker: 'Catalogue', title: cat.title, products: cat.productIds.map(getProduct).filter(Boolean) }
  }
  if (s.kind === 'room') {
    /* A TTMockup mockup: the picture the client saw, and what was said about it. */
    const room = getRoom(s.roomId)
    if (!room) return null
    return {
      kicker: `Mockup · ${room.category}`,
      title: room.name,
      story: room.description,
      image: room.renderKey ? `/assets/${room.renderKey}/full.webp` : null,
      products: [],
    }
  }
  return null
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}
