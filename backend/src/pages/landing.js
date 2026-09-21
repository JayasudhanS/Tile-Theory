import { tileFaceSvg } from '../render/tileFace.js'
/* Catalogue data now comes from the database, via the in-memory cache. Same
   lookup names, still synchronous — the page markup below is unchanged. */
import {
  getProduct, getCollection, getCatalogue, productsInCollection, getRoom,
} from '../repo/cache.js'

/*
  The page the CLIENT's phone opens after scanning the QR (diagram §12 steps 5–7).

  This is the only part of HYBRID the client actually touches, so it is built for
  a phone held in one hand, not for the iPad: single column, large type, the
  download as the primary action. It resolves product references against the live
  catalogue at request time, so specs are always current.
*/

export function renderLandingPage(bundle, { pdfUrl, shareUrl }) {
  const groups = bundle.sections.map(resolveSection).filter(Boolean)
  const productCount = groups.reduce((n, g) => n + g.products.length, 0)

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(bundle.title)} — HYBRID</title>
<link rel="icon" href="data:,">
<meta name="theme-color" content="#F9F8F6">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{color-scheme:light;--ground:#F9F8F6;--raised:#FFFFFF;--ink:#2B2D2F;--soft:#5F6164;--faint:#8C8E90;--line:rgba(43,45,47,.14);--accent:#D97452;--accent-deep:#C2603F;--sage:#7A8F75}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:var(--ground);color:var(--ink);-webkit-font-smoothing:antialiased;padding-bottom:96px}
  header{position:sticky;top:0;z-index:2;padding:22px 20px 16px;border-bottom:1px solid var(--line);background:rgba(249,248,246,.72);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3)}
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
  .dl{position:fixed;left:0;right:0;bottom:0;padding:14px 20px calc(14px + env(safe-area-inset-bottom));background:rgba(249,248,246,.7);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);border-top:1px solid var(--line)}
  .dl a{display:flex;align-items:center;justify-content:center;gap:10px;height:58px;border-radius:999px;background:var(--accent);color:#fff;text-decoration:none;font-size:17px;font-weight:600;box-shadow:0 10px 24px -12px rgba(217,116,82,.8);transition:background .16s,transform .16s}
  .dl a:hover{background:var(--accent-deep);transform:translateY(-1px)}
  .dl a:active{transform:scale(.98)}
  footer{padding:26px 20px 10px;color:var(--faint);font-size:12px;line-height:1.6;text-align:center}
</style></head>
<body>
<header>
  <div class="brand">H Y B R I D</div>
  <h1>${esc(bundle.title)}</h1>
  ${bundle.subtitle ? `<p class="sub">${esc(bundle.subtitle)}</p>` : ''}
  <div class="meta">
    ${bundle.clientName ? `<div>Client<b>${esc(bundle.clientName)}</b></div>` : ''}
    ${bundle.projectName ? `<div>Project<b>${esc(bundle.projectName)}</b></div>` : ''}
    <div>Date<b>${new Date(bundle.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</b></div>
    <div>Products<b>${productCount}</b></div>
  </div>
</header>

${groups.map(renderGroup).join('')}

<footer>
  Specifications are drawn live from the HYBRID catalogue.<br>
  Colour reproduction on screen is indicative.<br><br>
  <span style="font-size:11px">${esc(shareUrl)}</span>
</footer>

<div class="dl"><a href="${pdfUrl}" download>Download PDF</a></div>
</body></html>`
}

function renderGroup(g) {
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
        <div class="nm">${esc(p.name)}</div>
        <div class="cd">${esc(p.code)}</div>
        <div class="sp">${esc(p.type)} · ${esc(p.finish)}<br>${esc(p.size.replace('x', ' × '))} mm · ${esc(p.thickness)}</div>
      </div></div>`).join('')}
  </div>`}
</section>`
}

function resolveSection(s) {
  if (s.kind === 'product') {
    const p = getProduct(s.productId)
    if (!p) return null
    const c = getCollection(p.collectionId)
    return { kicker: c?.name ?? 'Product', title: p.name, story: p.description, products: [p] }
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
  if (s.kind === 'render') {
    /* A mockup made in TT Moodboards: the picture, what was asked, the tiles. */
    const r = s.render
    if (!r) return null
    const label = r.source === 'iva' ? 'Try IVA Custom' : r.source === 'moodboard' ? 'Moodboard' : 'Free Style'
    const placed = (r.placements ?? [])
      .map((pl) => { const p = getProduct(pl.productId); return p ? `${pl.surface}: ${p.name}` : null })
      .filter(Boolean)
    return {
      kicker: `Mockup · ${label}`,
      title: r.name || 'Mockup',
      story: [r.description, placed.join(' · ')].filter(Boolean).join('\n\n'),
      image: `/assets/${r.imageKey}/full.webp`,
      products: (r.productIds ?? []).map(getProduct).filter(Boolean),
    }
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
  if (s.kind === 'design') {
    const d = s.design
    if (!d) return null
    /* Older bundles may carry incomplete items — degrade rather than throw. */
    const items = Array.isArray(d.items) ? d.items.filter((i) => i && typeof i === 'object') : []
    const seen = []
    for (const i of [...items].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) {
      if (i.kind === 'material' && i.productId && !seen.includes(i.productId)) seen.push(i.productId)
    }
    return {
      kicker: d.kind === 'moodboard' ? 'Moodboard' : 'Free Style design',
      title: d.name,
      products: seen.map(getProduct).filter(Boolean),
    }
  }
  return null
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}
