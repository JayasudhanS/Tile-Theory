import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { TileImage, assetUrl, corsSafeAssetUrl, productImageUrl, tileFaceUri } from './TileImage'
import type { Product } from '../data/types'

afterEach(cleanup)

const product = (o: Partial<Product> = {}): Product => ({
  id: 'p-1', name: 'Bathroom tile', code: 'TE-289', collectionId: 'c-1', brand: 'Varmora', category: 'Floor only',
  pattern: '', type: 'Stone', finish: 'Matt', colour: 'Green', size: '600x600', thickness: '9mm',
  description: '', ...o,
} as Product)

describe('a tile with a photograph', () => {
  it('shows that photograph, from the asset store, at the card size', () => {
    render(<TileImage product={product({ imageKey: 'product/2026-10/abc' })} />)
    const img = screen.getByRole('img', { name: /Bathroom tile/ }) as HTMLImageElement
    expect(img.getAttribute('src')).toMatch(/\/assets\/product\/2026-10\/abc\/card$/)
  })

  it('uses the larger picture for the close-up', () => {
    render(<TileImage product={product({ imageKey: 'product/2026-10/abc' })} detail />)
    expect((screen.getByRole('img') as HTMLImageElement).getAttribute('src')).toMatch(/\/abc\/full$/)
  })

  /*
    The regression this guards: a portrait photograph used to size its own
    frame, stretching a square shelf tile into a tall tower while the generated
    faces beside it stayed square. The photo must sit absolutely inside a frame
    that clips it, and fill that frame.
  */
  it('can never size its own frame: it fills a clipped wrapper from the centre', () => {
    const { container } = render(<TileImage product={product({ imageKey: 'product/2026-10/abc' })} />)
    const wrapper = container.firstElementChild as HTMLElement
    const img = screen.getByRole('img') as HTMLImageElement
    expect(wrapper.style.position).toBe('relative')
    expect(wrapper.style.overflow).toBe('hidden')
    expect(wrapper.style.width).toBe('100%')
    expect(wrapper.style.height).toBe('100%')
    expect(img.style.position).toBe('absolute')
    expect(img.style.objectFit).toBe('cover')
  })

  it('falls back to the generated face if the photograph cannot be loaded — never a broken image', () => {
    render(<TileImage product={product({ imageKey: 'product/2026-10/gone' })} />)
    fireEvent.error(screen.getByRole('img', { name: /Bathroom tile/ }))
    const face = screen.getByRole('img', { name: /Bathroom tile/ })
    expect(face.tagName).toBe('DIV')
    expect(face.style.backgroundImage).toContain('data:image/svg+xml')
  })
})

describe('a tile with no photograph', () => {
  it('draws its generated face, the same one every time', () => {
    const a = render(<TileImage product={product()} />)
    const first = (a.container.firstElementChild as HTMLElement).style.backgroundImage
    cleanup()
    const b = render(<TileImage product={product()} />)
    expect((b.container.firstElementChild as HTMLElement).style.backgroundImage).toBe(first)
    expect(first).toContain('data:image/svg+xml')
  })

  it('draws a different face for a different tile', () => {
    const a = render(<TileImage product={product({ id: 'p-1' })} />)
    const first = (a.container.firstElementChild as HTMLElement).style.backgroundImage
    cleanup()
    const b = render(<TileImage product={product({ id: 'p-2' })} />)
    expect((b.container.firstElementChild as HTMLElement).style.backgroundImage).not.toBe(first)
  })
})

describe('where pictures come from', () => {
  it('serves assets from /assets, outside the sign-in-protected /api', () => {
    expect(assetUrl('product/2026-10/abc', 'card')).toMatch(/\/assets\/product\/2026-10\/abc\/card$/)
    expect(assetUrl('product/2026-10/abc', 'card')).not.toContain('/api/')
  })

  it('asks for the same-origin copy when the pixels will be read (a 360° texture)', () => {
    expect(corsSafeAssetUrl('pano/2026-10/abc', 'full')).toMatch(/\/full\?proxy=1$/)
  })

  it('has no photograph URL when none was uploaded', () => {
    expect(productImageUrl(product())).toBeNull()
    expect(productImageUrl(product({ imageKey: 'product/x/y' }))).toMatch(/\/card$/)
  })

  it('prefers a texture, then the photograph, then the generated face', () => {
    expect(tileFaceUri(product({ textureKey: 'texture/2026-10/t', imageKey: 'product/2026-10/p' }))).toContain('texture/2026-10/t')
    expect(tileFaceUri(product({ imageKey: 'product/2026-10/p' }))).toContain('product/2026-10/p')
    expect(tileFaceUri(product())).toMatch(/^data:image\/svg\+xml/)
  })
})
