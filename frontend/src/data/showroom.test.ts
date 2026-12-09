import { describe, it, expect, afterEach } from 'vitest'
import {
  WINGS,STUDIO_PREFIX, categoryKey, wingFor, wingById,
  registerStudioRoom, forgetStudioRoom, viewpoint, showroomRoom, viewpointsIn,
} from './showroom'

/*
  The showroom's navigation data. These are the rules that keep a visitor from
  being sent to a place that does not exist — a dangling arrow is a dead click
  in front of a client.
*/

describe('which wing a category belongs in', () => {
  it('normalises case and spacing', () => {
    expect(categoryKey('  Living   Room ')).toBe('living room')
  })

  it.each([
    ['Living room', 'showroom-living-wing'], ['living', 'showroom-living-wing'], ['Dining', 'showroom-living-wing'],
    ['Kitchen', 'showroom-kitchen-wing'], ['Bathroom', 'showroom-kitchen-wing'],
    ['Bedroom', 'showroom-bedroom-wing'],
  ])('%s → %s', (category, wing) => {
    expect(wingFor(category)?.id).toBe(wing)
  })

  it('has no wing for a category nobody claimed — it is reached by search', () => {
    expect(wingFor('Parking')).toBeUndefined()
    expect(wingFor('Commercial')).toBeUndefined()
    expect(wingById('nowhere')).toBeUndefined()
  })

  it('claims no category twice', () => {
    const all = WINGS.flatMap((w) => w.categories)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('rooms made in the studio', () => {
  const id = `${STUDIO_PREFIX}test-room`
  afterEach(() => forgetStudioRoom(id))

  it('are found by the viewer once registered, and gone once forgotten', () => {
    expect(viewpoint(id)).toBeUndefined()
    registerStudioRoom(
      { id, name: 'Test room', line: 'Kitchen', card: 'c.webp', entry: id },
      { id, room: id, name: 'Kitchen', src: 's.webp', facing: 0.5, hotspots: [] },
    )
    expect(viewpoint(id)?.src).toBe('s.webp')
    expect(showroomRoom(id)?.name).toBe('Test room')
    expect(viewpointsIn(id).map((v) => v.id)).toEqual([id])
    forgetStudioRoom(id)
    expect(viewpoint(id)).toBeUndefined()
    expect(showroomRoom(id)).toBeUndefined()
  })

  it('registering the same room again replaces it instead of duplicating it', () => {
    const reg = (src: string) => registerStudioRoom(
      { id, name: 'Test room', line: '', card: '', entry: id },
      { id, room: id, name: 'Kitchen', src, facing: 0.5, hotspots: [] },
    )
    reg('one.webp'); reg('two.webp')
    expect(viewpointsIn(id)).toHaveLength(1)
    expect(viewpoint(id)?.src).toBe('two.webp')
  })

})
