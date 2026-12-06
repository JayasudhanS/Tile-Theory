# The image-to-360° pipeline

How TT Virtual Showroom turns an approved mockup into a 360° room, why it was
changed in October 2026, and how its quality is measured.

## 1. What happens, end to end

```
TT Moodboards / Free Style
  └─ POST /api/renders/generate ── GPT Image 2.5 Sunburst ── Real-ESRGAN ──► mockup (draft)
       (unchanged: ai/mockupPicture.ts, shared with the evaluation suite)
  └─ POST /api/renders/:id/approve { showroom: { category } }
       └─ showroom/studioRooms.ts createRoom  ──► room, status 'generating', stage 'pending'
            └─ background job (one at a time), stages shown on the room card:
               1-2 analysing      ai/roomAnalysis.ts     vision model reads the approved picture
               3   reconstructing ai/tileStage.ts        360° tile layout, in a box sized from the analysis
                                  ai/panoramaPrompt.ts   brief written for this room (versioned)
                                  ai/imageGen.ts         GPT Image 2.5 Sunburst, 2:1, references:
                                                         layout · approved photo · each tile's swatch
               4   (seam)         ai/panorama.ts         optional model seam repair; seam + pole finishing
               5   validating     ai/panoramaValidate.ts measured checks; hard failure → retrying
                   finishing      ai/enhance.ts          Real-ESRGAN 2x, wrap-aware → assets/images.ts
            └─ every attempt logged: showroom/panoramaRuns.ts (panorama_runs table)
  TT Virtual Showroom viewer (Three.js sphere) loads full (4096) then hd (up to 7680)
```

The 360° is made when a mockup is **added to the showroom** — the owner's
choice (31 Oct 2026), so a discarded mockup never costs a 360°. The original
picture is kept whatever happens to its 360°: a failed or rejected 360° marks
the room failed (or keeps the previous 360° on a remake) and never shows the
flat picture in its place.

## 2. Audit of the pipeline as it was

| Question | Finding |
|---|---|
| Is the original image passed? | Yes — the approved picture went to the model as reference image 2 (1536 px JPEG). |
| Is it real image-to-image? | Yes — `/v1/images/edits` with the references; nothing was stretched, mirrored or wrapped. |
| Does the model take references? | Yes — GPT Image 2.5 Sunburst takes several reference images, `input_fidelity`, and any size divisible by 16 up to 2:1 (`ai/imageGen.ts`). It has no native 360° mode and no negative-prompt field. |
| Is the output equirectangular? | Asked for in words and given a 2:1 canvas plus a 360° tile layout drawn in true equirectangular projection; checked only for 2:1 by resizing. |
| Is the design preserved? | Partly. One generic brief for every room; nothing told the model what the photo contained. |
| Dimensions | Default 2.36 MP → **2160 × 1080**, the main reason 360°s look soft. |
| Enhancement | Real-ESRGAN was **not installed** since 24 Oct; every 360° fell back to resize-and-sharpen. |
| Viewer | Correct: loads the 4096 `full` then the `hd` variant into a Three.js sphere. |

### Root causes of poor 360°s

1. **Too few pixels**: 2160 px round the whole room is ~6 px per degree. *Kept on
   purpose — the owner chose the current price (~$0.07); `IMAGE_AI_MEGAPIXELS_SHOWROOM=7.37`
   raises it to 3840 × 1920 at a higher price.*
2. **Real-ESRGAN missing** — fixed (installed; existing rooms re-enhanced with
   `npm run showroom:reenhance`).
3. **Imported tile photos misread** — a photo of laid tiles was laid again as
   one tile; now detected (`findRepeat`) and laid as the surface it is.
4. **A generic brief** — the same words for a bathroom and a parking bay.
5. **A fixed box** — every 360° tile layout was a 6.4 × 7.2 m room.
6. **No validation** — only a colour-seam score; nothing was ever rejected.
7. **No record** — no prompt version, model, cost, timing or scores per 360°.

## 3. What changed

| Stage | Module | What it does |
|---|---|---|
| 1-2 Analysis | `ai/roomAnalysis.ts` | A vision model (OpenAI Responses API, strict JSON schema; `VISION_AI_MODEL`, default `gpt-5-mini` then `gpt-4.1-mini`) returns room type, style, each surface's finish, furniture and positions, windows/doors by wall, light direction and warmth, an estimate of width/depth/height, camera height and field of view, and what plausibly continues on each unseen side. Without a key, with the mock, or if the call fails: a local reading (palette by k-means, light side by brightness, the room type's usual proportions), and the run says why. |
| 2 Geometry | `ai/tileStage.ts panoRoomFrom` | The 360° tile layout is drawn in a box of the estimated proportions, clamped to rooms a camera can stand in (2.4–9 m wide, 2.4–10 m deep, 2.4–4.5 m high). An estimate from one picture is a guide the model finishes, not a survey. |
| 3 Brief | `ai/panoramaPrompt.ts` (`PROMPT_VERSION`) | Separate parts — references, projection, preserve (from the analysis), reconstruct (per side), category guidance, tiles, and an AVOID section standing in for a negative prompt. Different for every room. |
| 4 Seam | `ai/panorama.ts` | Unchanged: optional masked seam redraw by the model (`SHOWROOM_SEAM_REPAIR=1`, a second paid request), then colour seam closing and pole easing. The raw seam is now measured *before* finishing so blending cannot hide a broken seam. |
| 5 Validation | `ai/panoramaValidate.ts` | See §4. A hard failure is rejected and retried (`SHOWROOM_360_RETRIES`, default 1). |
| Jobs | `showroom/studioRooms.ts` | Stages `pending → analysing → reconstructing → validating` (`retrying` after a rejection), on the room and in the app; failure categories `setup`, `provider`, `projection`, `blank`, `duplicate`, `seam`, `consistency`, `internal`. |
| Run log | `showroom/panoramaRuns.ts`, table `panorama_runs` | Per attempt: model, provider, prompt version and full prompt, parameters (size, quality, room box, references, analysis and validation versions), the analysis, validation metrics, timings per stage, provider token usage and cost estimate, the picture kept, and a person's rating. |
| Feedback | `POST /api/showroom/rooms/:id/rating`, "How is this 360° view?" in About this room | Looks right / Needs work + what is wrong, stored on the run that made the view. `GET /api/showroom/rooms/:id/runs` (Admin) shows the history. |
| Evaluation | `npm run eval:360` | `--existing` scores every room in the showroom for free; `--generate N --confirm-cost` makes N benchmark rooms through the real pipeline. Reports in `docs/eval/`. |

Normal mockup generation is unchanged: its code moved, word for word, into
`ai/mockupPicture.ts` so the evaluation suite makes rooms exactly as the app
does; `POST /api/renders/generate` keeps its contract (its tests pass).

## 4. Validation

| Check | Measure | Rule | Why |
|---|---|---|---|
| projection | width ÷ height, width | 2:1 ± 1 %, ≥ 2048 px | the viewer maps 360° × 180° |
| blank | share of black pixels / flat 16 px blocks | ≤ 1 % | gaps and unfinished areas |
| duplicate | correlation of left vs right half, and vs its mirror (wall band) | ≤ 0.92 | the photo pasted or mirrored round the sphere |
| seam | colour step across the wrap, raw model output, ÷ an ordinary column step | > 25 rejects, > 8 warns | a broken join, measured before blending |
| consistency | straight-ahead view reprojected at the analysed field of view vs the approved picture: 0.6 × colour-histogram similarity + 0.4 × structure correlation | ≥ 0.40 | it must be the same room |
| tiles | CIE76 ΔE of the floor all round the camera vs the floor tile | > 30 warns | tile colour drift (lighting moves it, so a warning) |
| poles | spread of the top and bottom rows | > 40 warns | pinwheels at the zenith/nadir |

Calibration (31 Oct 2026, the eight rooms then in the showroom, `docs/eval/360-existing-*.md`):
every one passes; consistency 0.56–0.72; halves/mirror correlation up to 0.79
(a symmetric living room with a sofa at each end — inspected, not a copy);
blank ≤ 0.008; floor-vs-tile ΔE 2.5–29.7. The seam limit is deliberately loose
until logged runs give real raw-seam numbers.

These are pixel measures. They catch broken pictures; they cannot judge taste —
which is why each run also takes a person's rating.

## 5. Models

| Role | Model | Verified here | Notes |
|---|---|---|---|
| Mockup and 360° reconstruction | GPT Image 2.5 Sunburst (`gpt-image-2.5-sunburst`), fallback Flare | Yes — in production use in this app: multiple reference images, edits with a mask, 2:1 output, `input_fidelity` | No native panorama mode; no negative prompt; no fine-tuning for image models. |
| Room analysis | OpenAI vision via Responses API (`VISION_AI_MODEL`) | Exercised by the evaluation run (see §6) | Strict JSON schema; falls back to local analysis. |
| Upscaling | Real-ESRGAN x4plus (ncnn-vulkan, BSD-3), 4x then Lanczos to 2x, wrap-padded | Yes — installed and measured | Free, local, GPU. |

Dedicated image-to-360° services (panorama-specific diffusion models and hosted
"skybox" generators) were **not integrated**: none of them takes the room's
tile swatches as references the way the edits endpoint does, and tile fidelity
is the point of this app. Their APIs, prices and commercial terms were not
verified for this change, so no claim is made about them here; a comparison
would need a trial account and the same benchmark (`npm run eval:360`).

## 6. Cost and latency

Measured on 31 Oct 2026 (`docs/eval/360-generate-2026-10-31T12-35-41.md`), two
benchmark rooms through the real pipeline, at the owner's chosen size and quality:

| Room | Mockup | 360° job | 360° cost (provider tokens) | Size kept | Score | Result |
|---|---:|---:|---:|---|---:|---|
| Modern living room | 52 s | 71 s | $0.065 | 4320 × 2160 (Real-ESRGAN) | 72 | passed; warnings: consistency (the approved view drawn right of centre), floor colour vs tile ΔE 39 |
| Luxury bedroom | 49 s | 60 s | $0.063 | 4320 × 2160 (Real-ESRGAN) | 72 | passed; warning: floor colour vs tile ΔE 39 |

The vision analysis adds a few seconds and a fraction of a cent (its price is
logged only when `VISION_AI_PRICE_*` is set). It ran on the first room; on
the second the OpenAI account had **run out of credit**, so the job used the
local analysis, said so in the run, and still finished. A rejected attempt
costs one more 360° (~$0.065) per retry.

Looked at by eye: both 360°s are recognisably the room they came from —
furniture, the dark wall tiles, the cream floor, warm light, the window — with
unseen walls that continue it (a hallway, a door, a wardrobe). Both floors read
paler and plainer than the floor tile, which the tile check flags. Two rooms
are a smoke test, not a benchmark: the remaining six categories are one
command away once the account has credit (`npm run eval:360 -- --generate 8 --confirm-cost`).

## 7. Remaining limitations

- Unseen walls are generated, not recovered: the analysis guides the model; it
  cannot know what is really behind the camera.
- At the chosen price the model draws 2160 × 1080; Real-ESRGAN makes it 4320 ×
  2160 but cannot add real detail. `IMAGE_AI_MEGAPIXELS_SHOWROOM=7.37` is the
  lever, at a higher price.
- Validation is pixel-based (colour, structure, symmetry). It will not notice a
  sofa that is subtly the wrong style; ratings exist for that.
- The seam limit needs calibrating from logged runs (`panorama_runs.validation.metrics.seamRaw`).
- Nothing trains a model. Prompt versions and ratings make results comparable;
  if fine-tuning ever becomes possible it needs consent for any customer image
  and a held-out benchmark first.

## 8. November 2026: room size, tile counts and the tile detail lock

Owner's review: tiles not at the right count for the room, 360° tile textures
"hallucinated", enhancement slow. What changed (prompt `pano-prompt-3`):

| What | Module | How |
|---|---|---|
| Room size from the brief | `ai/roomSpec.ts` | "10 x 10 ft", "12' x 15'", "3.5 by 4 m", "120 sq ft", or bare "10 x 10 room" (feet). Unstated: the usual size of that kind of room. A tile size said in words ("1 x 1 ft tiles") goes on the floor (or wall) tile. |
| Layout drawn in that room | `ai/tileStage.ts` | `renderStage(…, room)`; the brief states the exact count ("exactly 10 across × 10 deep"). The app shows it under the preview. |
| The 360° is the same room | `showroom_rooms.layout_room`, `panoRoomOf` | The panorama box is the mockup's own room (not a vision estimate), floor laid from the same corner — same tiles, same count. Migration `0003_layout_room.sql`. |
| Tile detail lock | `ai/tileLock.ts` | After the model, each tiled surface's fine detail is replaced by the tile's own photograph, projected at the kept size and lit by the generated picture. Acts only where the picture still shows the layout (grid found within a few pixels, tile colour under smooth light); furniture and re-drawn areas are left as generated. No model, no cost: ~3.5 s per mockup, ~6 s per 360°. Logged as `tile detail on N% of the tiled area`; `validation.tileLock` on the run. `TILE_DETAIL_LOCK=off` disables it. |
| Faster finishing | `ai/enhance.ts` | Mockups were upscaled 2× with Real-ESRGAN (~27 s on the showroom laptop) and then stored at 2400 px. They are now resized straight to 2400 px (<1 s); 360°s still use Real-ESRGAN. `ENHANCE_UPSCALER=realesrgan|fast|auto`. |
| References | `ai/mockups.ts` | Built in parallel; each tile picture fetched from storage once per generation. |

Verified by `tests/roomScale.test.ts` against simulated model output (soft,
relit, shifted, furnished). **Not yet measured against live model pictures**:
the lock's coverage on real generations is the number to watch in the log —
near 0% means the model is redrawing the grid rather than keeping it.

## 9. November 2026 (2): sharing, moodboards and printed-pattern tiles

| What | Where | Rule |
|---|---|---|
| Share selected tiles | `frontend/src/components/SelectionShare.tsx`, `backend/src/share/selection.ts`, `pdf/generate.js` | Tiles are ticked in the Product Portfolio and shared alone as `details` (specifications and rate) or `estimate` (rate per sq ft × area, with a total). Codes only, never names. `shares.format`. |
| Salesperson on every PDF | `users.phone`, `shares.sales_name` / `sales_phone` | Name and phone are frozen on the share when it is made. A person sets their own number in Account; an admin can set it in Admin → Users. |
| Size filter | Product Portfolio, TT Collections (list and detail), TT Moodboards tile shelf | The sizes offered are the ones tiles really come in. |
| Every generated picture is kept | `routes/renders.ts` | A picture goes to Rendered Mockups the moment it is made; Regenerate and Swap add another. TTMockup is optional (a copy), Moodboards only. |
| 360° rooms | `routes/renders.ts` | Moodboards (admins) only. Free Style never makes one. |
| Moodboard numbers | `repo/designs.ts` | `TT-MB-001`; a moodboard saved without a name is called by its number. |
| One tile, or tiles laid | `products.face_shows`, `ai/mockups.ts laidTile` | Default `single`: the photograph is one tile at its stated size, and a lattice printed on it is a pattern, not joints (the brief says so). `laid`: each repeat in the photograph is one tile. Set in Admin → Tiles ("The photo shows"). |

Migrations: `0004_share_formats_phone_face.sql`, `0005_render_sent_to.sql`.
