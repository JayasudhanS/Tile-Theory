import type { StageLayers } from './tileStage.js'

/*
  THE TILE DETAIL LOCK — the real tile put back into the generated picture.

  An image model cannot be trained on a showroom's tiles, and however firmly
  it is told to "keep the layout exactly" it redraws every surface from its
  own idea of one: the veining goes soft, the spots move, the grain becomes a
  generic stone. An AI upscaler then sharpens that invention rather than the
  tile. Owners said so in their own words — "the tile textures are not
  preserved, it's hallucinating".

  But the app already KNOWS what every tiled pixel should be: it drew the room
  itself, from the tile's own photograph, at the exact size, before the model
  started (ai/tileStage.ts). So after the model has added the furniture and
  the light, the fine detail of each tiled surface is taken from that drawing
  instead of from the model:

      finished = real tile detail × the generated picture's light and colour

  — the model's shading, shadows and reflections are kept (everything broader
  than a few pixels), and inside them the joints, spots, grain and veins are
  the catalogue photograph's, at the full size of the finished picture.

  IT ONLY ACTS WHERE THE PICTURE AGREES WITH THE LAYOUT. A sofa stands on the
  floor; a cabinet hangs on the wall; a model sometimes moves a wall. So, block
  by block, the generated picture is compared with the layout:

    structure   the layout's joints and pattern must be found in the picture,
                within a few pixels (the small shift is measured and followed);
                a block the model covered with furniture, or re-gridded, fails
                and is left exactly as generated;
    colour      a pixel must be the tile's colour under smooth light; a chair
                leg, a rug edge or a hard shadow is left alone;
    distance    far enough away that a pixel covers centimetres of tile, there
                is no detail to put back.

  Where nothing agrees, nothing is changed: the lock can leave a picture as
  it was, never make one wrong. It is arithmetic on pixels — no model, no
  request, no cost — and takes about a second.
*/

export interface LockResult {
  /** RGB, the size of the picture given. */
  data: Buffer
  width: number
  height: number
  /** Share of the layout's tiled area whose detail was replaced, 0–1. */
  coverage: number
  /** Share of the picture the layout tiles at all, 0–1. */
  tiled: number
  /** How far, in pixels, the picture's tiles sat from the layout's on average. */
  shift: number
  /** The blend actually applied per pixel, 0–255 — for tests and for looking at. */
  mask: Uint8Array
  /** Share of the layout's patterned blocks the picture agrees with, 0–1. Under a third, nothing is changed. */
  agreement: number
}

const smooth = (lo: number, hi: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/*
  A box blur, twice — a soft triangle, close enough to a Gaussian for light.
  `wrap` joins the left and right edges: a 360° panorama has no sides.
*/
function blur(src: Float32Array, W: number, H: number, r: number, wrap = false): Float32Array {
  if (r < 1) return Float32Array.from(src)
  let a = src
  let b = new Float32Array(W * H)
  const n = 2 * r + 1
  for (let pass = 0; pass < 2; pass++) {
    /* across */
    for (let y = 0; y < H; y++) {
      const row = y * W
      let sum = 0
      for (let k = -r; k <= r; k++) sum += a[row + (wrap ? ((k % W) + W) % W : Math.min(W - 1, Math.max(0, k)))]!
      for (let x = 0; x < W; x++) {
        b[row + x] = sum / n
        const add = x + r + 1, sub = x - r
        sum += a[row + (wrap ? add % W : Math.min(W - 1, add))]! - a[row + (wrap ? ((sub % W) + W) % W : Math.max(0, sub))]!
      }
    }
    /* down */
    const out = pass === 0 ? new Float32Array(W * H) : (a === src ? new Float32Array(W * H) : a)
    const col = new Float32Array(W)
    for (let x = 0; x < W; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += b[Math.min(H - 1, Math.max(0, k)) * W + x]!
      col[x] = s
    }
    for (let y = 0; y < H; y++) {
      const row = y * W
      const add = Math.min(H - 1, y + r + 1) * W, sub = Math.max(0, y - r) * W
      for (let x = 0; x < W; x++) {
        out[row + x] = col[x]! / n
        col[x] = col[x]! + b[add + x]! - b[sub + x]!
      }
    }
    a = out
  }
  return a
}

export function lockTiles(
  picture: { data: Buffer; width: number; height: number },
  layers: StageLayers,
  opts: { wrap?: boolean; /** Radius, in pixels, below which detail is the tile's own. */ detail?: number } = {},
): LockResult {
  const W = picture.width, H = picture.height, N = W * H
  const U = picture.data
  const wrap = opts.wrap ?? false
  const asIs = (tiled: number): LockResult =>
    ({ data: U, width: W, height: H, coverage: 0, tiled, shift: 0, mask: new Uint8Array(N), agreement: 0 })
  if (layers.width !== W || layers.height !== H || U.length < N * 3) return asIs(0)

  let tiledCount = 0
  for (let i = 0; i < N; i++) if (layers.surface[i]) tiledCount++
  const tiled = tiledCount / N
  if (tiled < 0.02) return asIs(tiled)

  /* ------------------------------------------------ 1. where do they agree */

  /* Compared a little smaller than the picture: joints are still lines there, and it is quick. */
  const a = Math.max(1, Math.round(W / 1280))
  const aw = Math.floor(W / a), ah = Math.floor(H / a)
  const lumU = new Float32Array(aw * ah), lumA = new Float32Array(aw * ah), full = new Float32Array(aw * ah)
  const A = layers.albedo
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      let u = 0, s = 0, t = 0
      for (let j = 0; j < a; j++) {
        for (let i = 0; i < a; i++) {
          const p = (y * a + j) * W + x * a + i
          u += 0.299 * U[p * 3]! + 0.587 * U[p * 3 + 1]! + 0.114 * U[p * 3 + 2]!
          if (layers.surface[p]) { t++; s += 0.299 * A[p * 3]! + 0.587 * A[p * 3 + 1]! + 0.114 * A[p * 3 + 2]! }
        }
      }
      const o = y * aw + x
      lumU[o] = u / (a * a)
      full[o] = t === a * a ? 1 : 0
      lumA[o] = t ? s / t : 0
    }
  }
  /*
    The band both pictures can hold: finer than a tile, coarser than the grain
    a model never reproduces. Joints, courses and the larger marks live here.
  */
  const band = (lum: Float32Array, weight?: Float32Array) => {
    if (!weight) {
      const fine = blur(lum, aw, ah, 1, wrap), wide = blur(lum, aw, ah, 5, wrap)
      for (let i = 0; i < fine.length; i++) fine[i] = fine[i]! - wide[i]!
      return fine
    }
    const m = new Float32Array(aw * ah)
    for (let i = 0; i < m.length; i++) m[i] = lum[i]! * weight[i]!
    const fn = blur(m, aw, ah, 1, wrap), fd = blur(weight, aw, ah, 1, wrap)
    const wn = blur(m, aw, ah, 5, wrap), wd = blur(weight, aw, ah, 5, wrap)
    const out = new Float32Array(aw * ah)
    for (let i = 0; i < out.length; i++) out[i] = weight[i] && fd[i]! > 0.5 && wd[i]! > 0.3 ? fn[i]! / fd[i]! - wn[i]! / wd[i]! : 0
    return out
  }
  const hpU = band(lumU)
  const hpA = band(lumA, full)

  const B = 24, STEP = 12, R = 5, SIDE = 2 * R + 1
  const nbx = Math.max(1, Math.floor((aw - B) / STEP) + 1)
  const nby = Math.max(1, Math.floor((ah - B) / STEP) + 1)
  const bdx = new Float32Array(nbx * nby), bdy = new Float32Array(nbx * nby)
  const bconf = new Float32Array(nbx * nby), bgate = new Float32Array(nbx * nby)
  const usable = new Uint8Array(nbx * nby)
  /* Blocks whose layout has a joint or a mark to find — the ones that can agree or not. */
  const patterned = new Uint8Array(nbx * nby)
  const resp = new Float32Array(SIDE * SIDE), sorted = new Float32Array(SIDE * SIDE)

  for (let by = 0; by < nby; by++) {
    for (let bx = 0; bx < nbx; bx++) {
      const x0 = bx * STEP, y0 = by * STEP
      let tiledIn = 0, eA = 0, eU0 = 0
      for (let y = 0; y < B; y++) {
        const row = (y0 + y) * aw + x0
        for (let x = 0; x < B; x++) {
          tiledIn += full[row + x]!
          eA += hpA[row + x]! * hpA[row + x]!
          eU0 += hpU[row + x]! * hpU[row + x]!
        }
      }
      const o = by * nbx + bx
      if (tiledIn < 0.85 * B * B) continue
      usable[o] = 1
      if (eA / (B * B) < 0.25) {
        /*
          Plain tile, no joint in this block: there is nothing to line up, and
          almost nothing to put back. It is taken only if the picture is plain
          here too — anything else is furniture, or a pattern the model added.
        */
        bgate[o] = 1 - smooth(1, 4, eU0 / (B * B))
        continue
      }
      /*
        The layout's pattern, slid over the picture a few pixels each way. Where
        the picture really has it, one position answers far above the rest;
        over furniture, or a grid the model redrew, none does.
      */
      patterned[o] = 1
      let n = 0
      let best = -Infinity, bestDx = 0, bestDy = 0, bestS = 0
      for (let dy = -R; dy <= R; dy++) {
        if (y0 + dy < 0 || y0 + dy + B > ah) continue
        for (let dx = -R; dx <= R; dx++) {
          if (x0 + dx < 0 || x0 + dx + B > aw) continue
          let s = 0
          for (let y = 0; y < B; y++) {
            const ra = (y0 + y) * aw + x0, ru = (y0 + y + dy) * aw + x0 + dx
            for (let x = 0; x < B; x++) s += hpU[ru + x]! * hpA[ra + x]!
          }
          resp[n++] = s
          /* Of two equal answers a tile apart, the nearer is the true one. */
          const score = s - 0.004 * eA * Math.hypot(dx, dy)
          if (score > best) { best = score; bestDx = dx; bestDy = dy; bestS = s }
        }
      }
      if (n < 40) continue
      sorted.set(resp.subarray(0, n)); const part = sorted.subarray(0, n).sort()
      const med = part[n >> 1]!
      for (let i = 0; i < n; i++) resp[i] = Math.abs(resp[i]! - med)
      const mad = resp.subarray(0, n).sort()[n >> 1]! * 1.4826 + 1e-6
      const z = (bestS - med) / mad
      /* …and it must be the pattern at something like its own strength, not a faint echo of it. */
      const strength = bestS / eA
      const gate = smooth(2, 3.5, z) * smooth(0.1, 0.22, strength)
      bdx[o] = bestDx; bdy[o] = bestDy; bconf[o] = gate
      bgate[o] = gate
    }
  }

  /*
    The shift each block should have: the middle answer of its neighbours. A
    camera moves a little and smoothly, never block by block — so a block that
    "found" the pattern somewhere its neighbours did not has found a chair
    leg, not a joint, and is left alone.
  */
  const fdx = new Float32Array(nbx * nby), fdy = new Float32Array(nbx * nby)
  const xs: number[] = [], ys: number[] = []
  const middle = (v: number[]) => { v.sort((p, q) => p - q); return v[v.length >> 1]! }
  let shiftSum = 0, shiftW = 0
  for (let by = 0; by < nby; by++) {
    for (let bx = 0; bx < nbx; bx++) {
      xs.length = 0; ys.length = 0
      for (let j = -3; j <= 3; j++) {
        const yy = by + j
        if (yy < 0 || yy >= nby) continue
        for (let i = -3; i <= 3; i++) {
          const xx = wrap ? (((bx + i) % nbx) + nbx) % nbx : bx + i
          if (xx < 0 || xx >= nbx) continue
          if (bconf[yy * nbx + xx]! > 0.5) { xs.push(bdx[yy * nbx + xx]!); ys.push(bdy[yy * nbx + xx]!) }
        }
      }
      const o = by * nbx + bx
      if (xs.length >= 3) { fdx[o] = middle(xs); fdy[o] = middle(ys) }
      else if (bconf[o]! > 0) bgate[o] = 0          // nobody nearby to agree with
    }
  }
  for (let o = 0; o < nbx * nby; o++) {
    if (bconf[o]! > 0) {
      bgate[o] = bgate[o]! * (1 - smooth(1.2, 2.6, Math.hypot(bdx[o]! - fdx[o]!, bdy[o]! - fdy[o]!)))
      shiftSum += bgate[o]! * Math.hypot(fdx[o]!, fdy[o]!) * a; shiftW += bgate[o]!
    }
  }
  /*
    One unsure block in the middle of a floor that agrees all round it is the
    same floor (a soft patch, a reflection): it goes with its neighbours, so
    the result is not patchy. Anything that really stands there is still
    caught pixel by pixel, by colour, below.
  */
  const filled = Float32Array.from(bgate)
  for (let by = 1; by < nby - 1; by++) {
    for (let bx = 1; bx < nbx - 1; bx++) {
      const o = by * nbx + bx
      if (bgate[o]! > 0.5 || !usable[o]) continue
      let sure = 0, sum = 0
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        if (!i && !j) continue
        const g = bgate[(by + j) * nbx + bx + i]!
        if (g > 0.5) { sure++; sum += g }
      }
      if (sure >= 6) filled[o] = Math.max(bgate[o]!, sum / sure)
    }
  }
  bgate.set(filled)

  /*
    THE WHOLE PICTURE MUST AGREE, NOT JUST PATCHES OF IT. When a model keeps
    the layout, most blocks that have a joint or a vein find it. When it has
    moved the camera or re-laid the tiles, a marble still lines up with itself
    here and there by chance — and tile detail put back in scattered patches,
    from a layout the picture no longer follows, is worse than none. Under a
    third agreeing, the picture is left exactly as it was.
  */
  let agreeing = 0
  for (let o = 0; o < nbx * nby; o++) if (patterned[o]) agreeing += bgate[o]!
  let withPattern = 0
  for (let o = 0; o < nbx * nby; o++) if (patterned[o]) withPattern++
  if (withPattern === 0 || agreeing / withPattern < 0.33) {
    return { ...asIs(tiled), shift: shiftW > 0 ? Math.round((shiftSum / shiftW) * 10) / 10 : 0, agreement: withPattern ? agreeing / withPattern : 0 }
  }
  const agreement = agreeing / withPattern

  /* --------------------------------- 2. the layout, moved onto the picture */

  const Aw = new Float32Array(N * 3)   // the tiles' own colour, where the picture has them
  const M = new Float32Array(N)        // how far each pixel may be trusted, 0–1
  const half = B / 2
  for (let y = 0; y < H; y++) {
    const gy = Math.min(nby - 1, Math.max(0, (y / a - half) / STEP))
    const j0 = Math.floor(gy), j1 = Math.min(nby - 1, j0 + 1), wy = gy - j0
    for (let x = 0; x < W; x++) {
      const gx = Math.min(nbx - 1, Math.max(0, (x / a - half) / STEP))
      const i0 = Math.floor(gx), i1 = Math.min(nbx - 1, i0 + 1), wx = gx - i0
      const w00 = (1 - wx) * (1 - wy), w01 = wx * (1 - wy), w10 = (1 - wx) * wy, w11 = wx * wy
      const o00 = j0 * nbx + i0, o01 = j0 * nbx + i1, o10 = j1 * nbx + i0, o11 = j1 * nbx + i1
      const gate = bgate[o00]! * w00 + bgate[o01]! * w01 + bgate[o10]! * w10 + bgate[o11]! * w11
      if (gate < 0.02) continue
      const dx = (fdx[o00]! * w00 + fdx[o01]! * w01 + fdx[o10]! * w10 + fdx[o11]! * w11) * a
      const dy = (fdy[o00]! * w00 + fdy[o01]! * w01 + fdy[o10]! * w10 + fdy[o11]! * w11) * a
      /* The picture at (x, y) shows what the layout has at (x − dx, y − dy). */
      const sx = x - dx, sy = y - dy
      const x0 = Math.floor(sx), y0 = Math.floor(sy)
      if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) continue
      const p00 = y0 * W + x0, p01 = p00 + 1, p10 = p00 + W, p11 = p10 + 1
      const id = layers.surface[p00]!
      if (!id || layers.surface[p01] !== id || layers.surface[p10] !== id || layers.surface[p11] !== id) continue
      const ax = sx - x0, ay = sy - y0
      const b00 = (1 - ax) * (1 - ay), b01 = ax * (1 - ay), b10 = (1 - ax) * ay, b11 = ax * ay
      const o = (y * W + x) * 3
      for (let c = 0; c < 3; c++) {
        Aw[o + c] = A[p00 * 3 + c]! * b00 + A[p01 * 3 + c]! * b01 + A[p10 * 3 + c]! * b10 + A[p11 * 3 + c]! * b11
      }
      M[y * W + x] = gate * (1 - smooth(10, 20, layers.foot[p00]!))
    }
  }

  /* ------------------------------ 3. is it the tile's colour, under light? */

  const rL = Math.max(4, Math.round(W * 0.008))
  const mBlur = blur(M, W, H, rL, wrap)
  const worst = new Float32Array(N)
  const plane = new Float32Array(N), planeA = new Float32Array(N)
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) { plane[i] = U[i * 3 + c]! * M[i]!; planeA[i] = Aw[i * 3 + c]! * M[i]! }
    const num = blur(plane, W, H, rL, wrap), den = blur(planeA, W, H, rL, wrap)
    for (let i = 0; i < N; i++) { plane[i] = U[i * 3 + c]!; planeA[i] = Aw[i * 3 + c]! }
    const us = blur(plane, W, H, 2, wrap), as = blur(planeA, W, H, 2, wrap)
    for (let i = 0; i < N; i++) {
      if (!M[i]) continue
      if (mBlur[i]! < 0.08 || den[i]! < 0.5) { worst[i] = 1; continue }
      const want = (num[i]! / den[i]!) * as[i]!
      const e = Math.abs(us[i]! - want) / (want + 12)
      if (e > worst[i]!) worst[i] = e
    }
  }
  for (let i = 0; i < N; i++) if (M[i]) M[i] = M[i]! * (1 - smooth(0.14, 0.3, worst[i]!))

  /* Pulled in a pixel from anything it stopped at, then feathered — never past where it was allowed. */
  const eroded = new Float32Array(N)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      let m = M[i]!
      if (m > 0) {
        if (x > 0) m = Math.min(m, M[i - 1]!)
        if (x + 1 < W) m = Math.min(m, M[i + 1]!)
        if (y > 0) m = Math.min(m, M[i - W]!)
        if (y + 1 < H) m = Math.min(m, M[i + W]!)
      }
      eroded[i] = m
    }
  }
  const feather = blur(eroded, W, H, 3, wrap)
  for (let i = 0; i < N; i++) feather[i] = Math.min(feather[i]!, M[i]!)

  /* ------------------------------------------- 4. the tile's detail, lit */

  const rD = Math.max(3, Math.round(opts.detail ?? W * 0.003))
  const wD = blur(eroded, W, H, rD, wrap)
  const out = Buffer.from(U.subarray(0, N * 3))
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) { plane[i] = U[i * 3 + c]! * eroded[i]!; planeA[i] = Aw[i * 3 + c]! * eroded[i]! }
    const ub = blur(plane, W, H, rD, wrap), ab = blur(planeA, W, H, rD, wrap)
    for (let i = 0; i < N; i++) {
      const m = feather[i]!
      if (m < 0.004 || wD[i]! < 0.05) continue
      /* Light and colour from the picture; everything finer from the tile. */
      const lit = Aw[i * 3 + c]! * ((ub[i]! + wD[i]!) / (ab[i]! + wD[i]!))
      const v = U[i * 3 + c]! + m * (lit - U[i * 3 + c]!)
      out[i * 3 + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
    }
  }

  let locked = 0
  const mask = new Uint8Array(N)
  for (let i = 0; i < N; i++) { locked += feather[i]!; mask[i] = Math.round(feather[i]! * 255) }
  return {
    data: out, width: W, height: H,
    coverage: Math.min(1, locked / tiledCount), tiled,
    shift: shiftW > 0 ? Math.round((shiftSum / shiftW) * 10) / 10 : 0,
    mask, agreement,
  }
}
