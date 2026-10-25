import { describe, it, expect, afterEach } from 'vitest'
import {
  ALL_SPACES, VIEWPOINTS, SHOWROOM_ROOMS, WINGS, STUDIO_PREFIX, categoryKey, wingFor, wingById,
  registerStudioRoom, forgetStudioRoom, viewpoint, showroomRoom, viewpointsIn, arrivalFacing, hotspotLabel,
} from './showroom'

/*
  The showroom's navigation data. These are the rules that keep a visitor from
  being sent to a place that does not exist — a dangling arrow is a dead click
  in front of a client.
*/

describe('the built-in showroom is internally consistent', () => {
  const ids = VIEWPOINTS.map((v) => v.id)

  it('has no two viewpoints with the same id', () => {
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('every arrow leads to a viewpoint that exists', () => {
    for (const v of VIEWPOINTS) {
      for (const h of v.hotspots) {
        expect(ids, `${v.id} → ${h.to}`).toContain(h.to)
      }
    }
  })

  it('every arrow sits on the floor of the picture, inside it', () => {
    for (const v of VIEWPOINTS) {
      for (const h of v.hotspots) {
        expect(h.u).toBeGreaterThanOrEqual(0)
        expect(h.u).toBeLessThanOrEqual(1)
        expect(h.v).toBeGreaterThan(0.5)
        expect(h.v).toBeLessThan(0.8)
      }
    }
  })

  it('every room has an entry viewpoint that belongs to it, and every viewpoint belongs to a room', () => {
    for (const room of ALL_SPACES) {
      const entry = viewpoint(room.entry)
      expect(entry, `${room.id} entry ${room.entry}`).toBeDefined()
      expect(entry!.room).toBe(room.id)
    }
    const roomIds = ALL_SPACES.map((r) => r.id)
    for (const v of VIEWPOINTS) expect(roomIds).toContain(v.room)
  })

  it('has no "more rooms" shortcut arrows on the showroom floor — the wings are entered by their doorways', () => {
    for (const v of VIEWPOINTS) {
      for (const h of v.hotspots) expect(h.to.startsWith('collection:')).toBe(false)
    }
  })

  it('lets you leave every wing, and reach every wing from reception', () => {
    const lobby = viewpoint('showroom-lobby')!
    for (const wing of WINGS) {
      expect(lobby.hotspots.map((h) => h.to)).toContain(wing.id)
      expect(viewpoint(wing.id)!.hotspots.map((h) => h.to)).toContain('showroom-lobby')
    }
  })
})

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

  it('never disturbs the built-in rooms', () => {
    const before = SHOWROOM_ROOMS.length
    registerStudioRoom({ id, name: 'x', line: '', card: '', entry: id }, { id, room: id, name: 'x', src: 'x', facing: 0.5, hotspots: [] })
    forgetStudioRoom(id)
    expect(SHOWROOM_ROOMS).toHaveLength(before)
    expect(viewpoint('kitchen')).toBeDefined()
  })
})

describe('arriving and labelling', () => {
  it('faces onward through a doorway: away from the way you came in', () => {
    const lobby = viewpoint('showroom-lobby')!
    const wing = viewpoint('showroom-living-wing')!
    const back = wing.hotspots.find((h) => h.to === lobby.id)!
    expect(arrivalFacing(lobby, wing, 0.1)).toBeCloseTo((back.u + 0.5) % 1)
  })

  it('keeps your direction between places drawn on one compass', () => {
    const a = viewpoint('living')!
    const b = viewpoint('living-tv')!
    expect(a.compass).toBe(b.compass)
    expect(arrivalFacing(a, b, 0.73)).toBe(0.73)
  })

  it('uses the entry facing when arriving from nowhere', () => {
    const k = viewpoint('kitchen')!
    expect(arrivalFacing(undefined, k, 0.2)).toBe(k.facing)
  })

  it('names a doorway by its room, and a place within a room by the place', () => {
    /* Same room (the showroom floor): the place. Different room: the room. */
    expect(hotspotLabel(viewpoint('showroom-lobby')!, viewpoint('showroom-living-wing')!)).toBe('Living & Dining')
    expect(hotspotLabel(viewpoint('showroom-living-wing')!, viewpoint('living')!)).toBe('Living Room')
    expect(hotspotLabel(viewpoint('living')!, viewpoint('living-tv')!)).toBe('TV wall')
    expect(hotspotLabel(viewpoint('living')!, viewpoint('kitchen')!)).toBe('Kitchen')
  })
})
