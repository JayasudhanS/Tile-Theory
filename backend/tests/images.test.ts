import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { processImage } from '../src/assets/images.js'

/*
  Panorama SHAPE.

  Everything else in the upload path fails loudly — an unreadable file, an
  unsupported format, a file over the limit. A panorama of the wrong shape does
  not. It uploads, it stores, it attaches, and it renders; it simply renders a
  flat photograph wrapped round the client's head with the room bending as they
  turn. Nothing downstream can detect that, so it has to be caught here or not
  at all.
*/

/** A solid image of exactly these pixel dimensions. */
async function image(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 130, b: 125 } },
  }).jpeg().toBuffer()
}

describe('panorama shape', () => {
  it('accepts a real equirectangular panorama', async () => {
    const out = await processImage(await image(4096, 2048), 'pano', 'room.jpg')
    expect(out.width).toBe(4096)
    expect(out.height).toBe(2048)
    /* Both variants, so the admin list has a thumbnail and iMockup has the
       full-resolution sphere. */
    expect(out.variants).toEqual(['full', 'preview', 'hd'])
  })

  it('rejects an ordinary wide photograph', async () => {
    /* 16:9 — what a phone camera or a screenshot gives you, and the single most
       likely thing to be uploaded by mistake. */
    await expect(processImage(await image(4096, 2304), 'pano', 'photo.jpg'))
      .rejects.toThrow(/equirectangular/i)
    /* The message has to name the shape that was actually supplied, or whoever
       uploaded it has no idea what to fix. */
    await expect(processImage(await image(4096, 2304), 'pano', 'photo.jpg'))
      .rejects.toThrow(/4096×2304/)
  })

  it('rejects a panorama too small to zoom into', async () => {
    await expect(processImage(await image(2000, 1000), 'pano', 'small.jpg'))
      .rejects.toThrow(/at least 4096/i)
  })

  it('tolerates a stitcher that rounds an odd pixel', async () => {
    /* 4097×2048 is 2.0005:1 — correct in every way that matters, and rejecting
       it would fail a genuine 360 camera's output over rounding. */
    const out = await processImage(await image(4097, 2048), 'pano', 'stitched.jpg')
    expect(out.variants).toContain('full')
  })
})

describe('mockup picture — the TTMockup upload', () => {
  it('accepts an ordinary landscape interior shot', async () => {
    /* 16:10 — exactly what the pano kind rejects. This upload used to be
       impossible. */
    const out = await processImage(await image(2400, 1500), 'room', 'kitchen.jpg')
    expect(out.width).toBe(2400)
    expect(out.height).toBe(1500)
    expect(out.variants).toEqual(['full', 'card', 'preview'])
  })

  it('accepts a 4:3 and a 16:9 shot alike — no fixed shape', async () => {
    expect((await processImage(await image(2000, 1500), 'room', 'a.jpg')).variants).toContain('full')
    expect((await processImage(await image(3840, 2160), 'room', 'b.jpg')).variants).toContain('full')
  })

  it('accepts a portrait shot — a bathroom wall is often shot upright', async () => {
    const out = await processImage(await image(1500, 2400), 'room', 'tall.jpg')
    expect([out.width, out.height]).toEqual([1500, 2400])
  })

  it('judges a phone photo by how it is seen, not how it is stored', async () => {
    /* Stored 1500×2400 with EXIF orientation 6 (a quarter turn) — it DISPLAYS
       as a 2400×1500 landscape room, and is stored upright at that size. */
    const sideways = await sharp({
      create: { width: 1500, height: 2400, channels: 3, background: { r: 120, g: 130, b: 125 } },
    }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const out = await processImage(sideways, 'room', 'phone.jpg')
    expect([out.width, out.height]).toEqual([2400, 1500])

    /* And the reverse: stored landscape, shown portrait — kept upright. */
    const turnedPortrait = await sharp({
      create: { width: 2400, height: 1500, channels: 3, background: { r: 120, g: 130, b: 125 } },
    }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const upright = await processImage(turnedPortrait, 'room', 'tall-phone.jpg')
    expect([upright.width, upright.height]).toEqual([1500, 2400])
  })

  it('rejects a picture too small for an iPad, whichever way up', async () => {
    await expect(processImage(await image(1200, 800), 'room', 'small.jpg'))
      .rejects.toThrow(/at least 1600px/i)
    await expect(processImage(await image(900, 1400), 'room', 'small-tall.jpg'))
      .rejects.toThrow(/900×1400/)
  })
})

describe('other kinds are unaffected', () => {
  it('leaves product photography alone', async () => {
    /* Only panoramas are projected onto a sphere. A product shot is
       whatever shape the photographer framed, and constraining it here would
       break every existing upload. */
    const out = await processImage(await image(1200, 1200), 'product', 'tile.jpg')
    expect(out.variants).toEqual(['full', 'card', 'thumb'])
  })
})
