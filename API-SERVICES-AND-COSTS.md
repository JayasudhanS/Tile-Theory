# Tile Theory — API Services & Cost Breakdown

**Scope:** every paid external service Tile Theory uses or will use, with real
pay-as-you-go rates and per-unit costs. Nothing here is estimated from memory —
all rates verified August 2026 (sources at the end).

**Companion documents:** `HANDOFF.md` (full project status), `ARCHITECTURE.md`
(implementation), `Tile Theory-app-flow.md` (the spec).

> **⚠️ This document CORRECTS an earlier estimate.**
> My previous figure of **$36.60** for 3,000 images counted only the image
> *output* tokens. OpenAI also bills the **text prompt** and the **reference tile
> image** you send in. Including those, the real figure is **$43–52**.
> The numbers in this document are the correct ones.

---

## 1. Current status — what you are paying today

**Nothing. $0.00.**

There are zero outbound API calls in the codebase today. Every capability runs
locally: PDFs via PDFKit, QR codes via the `qrcode` package, image processing via
`sharp`, AI Search via rule-based matching in the browser, IVA via a procedural
scene composer on the iPad.

Everything below is **planned**, not active.

---

## 2. The complete service list

### Paid services — four in total

| # | Service | Purpose | Billing model |
|---|---|---|---|
| 1 | **OpenAI — GPT Image 2** | IVA room generation | Pay-as-you-go, per token |
| 2 | **Google — Gemini 3.6 Flash** | AI Search + vision (image→text) | Pay-as-you-go, per token |
| 3 | **Cloudflare R2** | Image / video / PDF storage | Pay-as-you-go, per GB + ops |
| 4 | **VPS + domain** | Hosting | Fixed monthly / annual |

### Services deliberately NOT used — and why

This list matters as much as the one above. Each is a recurring cost avoided by
a deliberate architectural choice.

| Not used | Avoided because | Saved |
|---|---|---|
| Email service (SendGrid/Postmark) | Spec has no email. Client gets a QR code, not an inbox. | ~$15/mo |
| SMS gateway (Twilio) | Same reason. | ~$20/mo |
| Payment gateway (Stripe) | Spec §15: "No online payment." | fees |
| Auth provider (Auth0/Clerk) | Self-hosted scrypt + session table. | ~$25/mo+ |
| Headless-browser PDF service | **PDFKit draws PDFs directly.** No Chrome, no 400MB image, no ~1GB RAM per render — this also allows a smaller VPS. | ~$30/mo + bigger VPS |
| QR code API | `qrcode` npm package, runs locally. | ~$10/mo |
| Image CDN (Cloudinary/imgix) | R2 + Cloudflare already serves this. | ~$90/mo |
| Analytics SaaS | Planned self-hosted. | ~$15/mo |
| Managed database | SQLite file; Turso free tier if ever needed. | ~$15/mo |
| Push notifications | No notifications in spec. | ~$10/mo |
| **Apple Developer Program** | **PWA, not a native app.** No App Store review, no annual fee, no rebuild to ship a fix. | **$99/yr** |
| Error tracking (Sentry) | Optional later; free tier covers this scale. | $0–26/mo |

**Roughly $250/month in SaaS avoided by design.**

---

## 3. Service 1 — OpenAI GPT Image 2 (IVA)

### Official rates — token-based, not per-image

| Token type | Rate per 1M |
|---|---:|
| Text input (your prompt) | **$5.00** |
| Image input (the reference tile) | **$8.00** |
| Image input — **cached** | **$2.00** |
| Image output (the generated room) | **$30.00** |

### Derived cost per image, 1024×1024

OpenAI publishes tokens, not per-image prices. These are the practical figures:

| Quality tier | Output tokens (approx) | Output cost |
|---|---:|---:|
| **Low** | ~170 | **$0.005** |
| **Medium** | ~1,370 | **$0.041** |
| High *(not used — see §7)* | ~5,500 | $0.165 |

### The full per-call cost — what you actually pay

IVA does not send text alone. It sends **the real tile image as a reference**, so
the generated room shows *your* product. That reference is billed as image input.

| Component | Tokens | Uncached | Cached |
|---|---:|---:|---:|
| Text prompt | ~200 | $0.001 | $0.001 |
| Reference tile image | ~500 | $0.004 | $0.001 |
| Image output — **Low** | ~170 | $0.005 | $0.005 |
| **TOTAL — Low tier** | | **$0.010** | **$0.007** |
| Image output — **Medium** | ~1,370 | $0.041 | $0.041 |
| **TOTAL — Medium tier** | | **$0.046** | **$0.043** |

**Two things to notice:**

1. **The reference image roughly doubles the cost of a Low generation** ($0.005 →
   $0.010). It barely affects Medium. This is why the earlier estimate was wrong.
2. **Cached input costs 4× less** ($8/M → $2/M). During one client conversation
   the same tile is sent repeatedly, so most references hit the cache.

### Engineering note that saves real money

**Send the small image variant as the reference, not the full one.** The asset
pipeline already produces `thumb` (220px) and `card` (640px) alongside `full`
(1600px). Sending `full` would multiply the input tokens for no visual benefit —
the model needs to see the tile's colour and texture, not print resolution.

*Free tier: none. GPT Image 2 is pay-as-you-go from the first image.*

---

## 4. Service 2 — Google Gemini 3.6 Flash (AI Search + Vision)

### Official rates

| Token type | Rate per 1M |
|---|---:|
| Input | **$0.50** |
| Output | **$3.00** |

*Flash, not Pro. Gemini 3 Pro is $2.00/$12.00 — 4× more for a task this narrow.
Sentence-to-filters does not need a reasoning model.*

### Cost per call

**AI Search** — owner speaks or types a sentence, model returns filters:

| Component | Tokens | Cost |
|---|---:|---:|
| Input (sentence + facet list) | ~600 | $0.0003 |
| Output (filter JSON) | ~100 | $0.0003 |
| **Per search** | | **$0.0006** |

**Vision (image → text)** — client photographs a tile or their room:

| Component | Tokens | Cost |
|---|---:|---:|
| Input (image ~800 + instruction ~200) | ~1,000 | $0.0005 |
| Output (description + filters) | ~200 | $0.0006 |
| **Per image analysed** | | **$0.0011** |

### Three uses for vision

1. Client photographs a tile seen elsewhere → filters → **your real products**
2. Client photographs their room → seeds the IVA prompt automatically
3. Bulk import: photograph a tile → auto-suggest colour/finish/material facets

### Monthly cost at realistic volume

| Use | Volume | Cost |
|---|---:|---:|
| AI Search | 3,000 | $1.80 |
| Vision | 1,000 | $1.10 |
| **Total** | | **~$3/month** |

*Gemini offers a free tier on Flash models, so early usage may cost $0.
Budget $3 and be pleasantly surprised.*

---

## 5. Service 3 — Cloudflare R2 (storage)

### Official rates

| Item | Rate |
|---|---:|
| Standard storage | **$0.015 / GB / month** |
| Class A operations (writes, lists) | **$4.50 / million** |
| Class B operations (reads) | **$0.36 / million** |
| **Egress (downloads)** | **$0.00 — free, any volume** |

**Free tier:** 10 GB storage · 1M Class A · 10M Class B · free egress.

### Why R2 and not S3

**Egress is the only cost in this system that grows with success.** Every client
who scans a QR code downloads a PDF; every video played is pure egress. On S3
(~$0.09/GB) a busy showroom becomes an expensive one. On R2 it is free.

### Storage projection

| Asset type | Estimate | Size |
|---|---|---:|
| Product images (500 products × 3 variants) | | 375 MB |
| Textures | | 150 MB |
| Panoramas (20 rooms) | | 66 MB |
| **Masks — lossless PNG, never compressed** | 20 rooms × 4 surfaces | 120 MB |
| Panel images | | 24 MB |
| Videos (10) | | 600 MB |
| Catalogue PDFs (8) | | 200 MB |
| Generated PDFs (cached) | | ~1 GB |
| **Static subtotal** | | **~2.5 GB** |
| **IVA generated images** | 3,000/mo × ~1 MB | **+3 GB/month** |

### Cost over year 1

| Point | Stored | Monthly cost |
|---|---:|---:|
| Month 1 | 5.5 GB | **$0.00** (free tier) |
| Month 3 | 11.5 GB | $0.02 |
| Month 6 | 20.5 GB | $0.16 |
| Month 12 | 38.5 GB | $0.43 |
| **Year 1 average** | | **~$0.20/month** |

Operations are negligible — roughly 5,000 writes and 15,000 reads per month sit
far inside the free tier.

### Recommended: a retention policy

IVA images accumulate at 3 GB/month forever. **Delete generated images after 90
days, except any referenced by a share link that is still live.** Storage then
stays flat at ~11 GB instead of growing to 38 GB+, and cost stays near zero.

---

## 6. Service 4 — Hosting

### VPS

| Provider | Spec | Monthly | Note |
|---|---|---:|---|
| **Hetzner CX22** | 2 vCPU / 4 GB / 40 GB | **€4.50 ≈ $4.90** | Cheapest. EU + 1 US region only. |
| DigitalOcean (comparable) | 2 vCPU / 4 GB | ~$18–24 | 15 global regions inc. **Bangalore** |

⚠️ **Hetzner raised cloud prices substantially in June 2026** — verify current
rates before committing.

### ⚠️ Region question you need to answer

**Where is the showroom?** Hetzner has EU + one US region. If the showroom is in
India, a European VPS means ~150 ms round trips, and the client's phone page
after scanning a QR will feel sluggish — which is the one moment the app must
feel instant.

Options if the showroom is not in EU/US:
- **DigitalOcean Bangalore** (~$18/mo) — simplest, correct latency
- Hetzner + Cloudflare caching in front — cheaper, more moving parts
- The API is small; **R2 assets are already served globally by Cloudflare**, so
  only API calls are affected, not images

### Domain

~$10–15/year ≈ **$1/month**. Keep it short — it is embedded in every QR code.

### Optional: Turso (hosted SQLite)

**Free tier is more than sufficient** at this scale. Only needed if you outgrow a
single box or want managed backups. Two env vars, no code change. **Budget $0.**

---

## 7. The chosen plan — Config A2

**Decision (21 Aug 2026): GPT Image 2 only. Low and Medium tiers only.**
Nano Banana Pro rejected as too expensive. High tier rejected.

**Tiering:** ~80% of generations are throwaway drafts (owner rewording
mid-conversation); ~20% are keepers that reach a moodboard or PDF.
**Low for drafts, Medium for keepers.**

### Cost for 3,000 images — corrected, including input tokens

2,400 drafts (Low) + 600 keepers (Medium):

| Scenario | Drafts | Keepers | **Total** |
|---|---:|---:|---:|
| Uncached references | 2,400 × $0.010 = $24.00 | 600 × $0.046 = $27.60 | **$51.60** |
| **Cached references (realistic)** | 2,400 × $0.007 = $16.80 | 600 × $0.043 = $25.80 | **$42.60** |
| **+ 50% response cache** | $8.40 | $12.90 | **$21.30** |

### Cost per image — the headline numbers

| Measure | Cost |
|---|---:|
| Blended cost per image **generated** | **$0.0142** (~1.4¢) |
| Effective cost per image **requested** (50% cache) | **$0.0071** (~0.7¢) |
| Cost of 1,000 images generated | $14.20 |
| Cost of 10,000 images generated | $142.00 |

### Alternative configs, for reference

| Config | Drafts | Keepers | Raw | 50% cache |
|---|---|---|---:|---:|
| A1 — All Low | Low | Low | $21.00 | $10.50 |
| **A2 — Low + Mid ✅ CHOSEN** | Low | Medium | **$42.60** | **$21.30** |
| A3 — All Mid | Medium | Medium | $129.00 | $64.50 |
| *(rejected)* All High | High | High | $513.00 | $256.50 |

---

## 8. TOTAL COST — all services, 3,000 images/month

| Service | Billing | Low | **Expected** | High |
|---|---|---:|---:|---:|
| OpenAI GPT Image 2 | PAYG | $16.80 | **$21.30** | $51.60 |
| Google Gemini Flash | PAYG | $0.00 | **$3.00** | $5.00 |
| Cloudflare R2 | PAYG | $0.00 | **$0.20** | $1.00 |
| VPS | Fixed | $4.90 | **$4.90** | $24.00 |
| Domain | Fixed | $1.00 | **$1.00** | $1.25 |
| **TOTAL / month** | | **$22.70** | **$30.40** | **$82.85** |
| **TOTAL / year** | | **$272** | **$365** | **$994** |

**Expected: ~$30/month, ~$365/year.**

The High column assumes no caching at all, a Bangalore-region VPS, and heavier
Gemini use — a genuine worst case, not a scare number.

### Cost at other volumes (expected column, scaled)

| Images/month | AI | Everything else | **Total/month** |
|---:|---:|---:|---:|
| 500 | $3.55 | $9.10 | **$12.65** |
| 1,000 | $7.10 | $9.10 | **$16.20** |
| **3,000** | **$21.30** | **$9.10** | **$30.40** |
| 5,000 | $35.50 | $9.60 | **$45.10** |
| 10,000 | $71.00 | $10.60 | **$81.60** |

**Infrastructure costs more than AI below ~1,300 images/month.** That is a
healthy place to be: the variable cost is small enough that it will not
influence how freely your staff use the feature.

---

## 9. Billing setup — what you do

**Never paste a key into a chat.** Put them in `backend/.env` (gitignored).

| # | Step | Where |
|---|---|---|
| 1 | Create OpenAI account, add payment method | platform.openai.com |
| 2 | **Set a hard monthly usage limit** — start at $50 | OpenAI billing settings |
| 3 | Create API key → `OPENAI_API_KEY` in `backend/.env` | |
| 4 | Create Google AI Studio account, enable billing | aistudio.google.com |
| 5 | Create API key → `GEMINI_API_KEY` in `backend/.env` | |
| 6 | Create Cloudflare account + R2 bucket | dash.cloudflare.com |
| 7 | R2 token → `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | |
| 8 | Buy domain, point DNS at the VPS | |

All four are true pay-as-you-go: **no minimum, no monthly commitment, no
contract.** You can stop at any time and the app falls back to its local
procedural composer.

---

## 10. Spend controls to be built

| Control | Behaviour |
|---|---|
| **Hard monthly cap in code** | On breach, stop calling the API and **fall back to the local procedural composer** — degrade, never fail in front of a client |
| Per-session rate limit | Caps the spend of any one conversation |
| Response cache | Keyed on (tileId + normalised prompt + tier). The single biggest saving. |
| Small reference variants | Send `card` (640px), never `full` (1600px) |
| Provider-side cap | OpenAI dashboard limit as a second net |
| Tier as config, not constant | `AI_IMAGE_TIER_DRAFT` / `AI_IMAGE_TIER_KEEPER` — re-tune without a deploy |

---

## 11. Open decisions

| # | Question | Impact |
|---|---|---|
| 1 | **Where is the showroom?** | Decides VPS region — $4.90 vs ~$18/month, and QR page latency |
| 2 | Expected IVA generations per month? | 3,000 is a busy assumption; 500–1,000 is likelier at launch |
| 3 | IVA image retention — 90 days? | Keeps storage flat instead of growing 3 GB/month |
| 4 | Starting spend cap? | Recommend **$50/month** |

---

## Sources

Rates verified August 2026:
[OpenAI image pricing calculator](https://costgoat.com/pricing/openai-images) ·
[GPT Image 2 (OpenRouter)](https://openrouter.ai/openai/gpt-image-2) ·
[Gemini API pricing (BenchLM)](https://benchlm.ai/google/api-pricing) ·
[Cloudflare R2 pricing (official)](https://developers.cloudflare.com/r2/pricing) ·
[R2 pricing analysis (EgressCost)](https://egresscost.com/cloudflare/) ·
[Hetzner pricing (BestUSAVPS)](https://bestusavps.com/reviews/hetzner/) ·
[Hetzner vs DigitalOcean (APICalculators)](https://apicalculators.com/compare/hetzner-vs-digitalocean)

**Token-count estimates** (reference image ~500 tokens, prompt ~200 tokens) are
engineering estimates, not published figures. Verify against the first real
invoice — they are the least certain numbers in this document.
