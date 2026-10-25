import { describe, it, expect } from 'vitest'
import { byShowroomOrder, roomQueue, matches, categoriesOf, type RoomRecord } from './showroomSearch'

/*
  The room queue is what stops "next" from ever leading somewhere unrelated, and
  what makes a newly approved room appear without anyone editing a list. Both
  the arrows in the 360° view and the Rooms list read it, so these are the rules
  that must hold for every category.
*/

const rec = (o: Partial<RoomRecord> & Pick<RoomRecord, 'spaceId' | 'category'>): RoomRecord => ({
  name: o.spaceId, line: '', image: '', status: 'ready', error: null, builtIn: false,
  studio: null, board: null, boardId: null, createdAt: '2026-10-01T00:00:00Z', haystack: '', ...o,
})
const order = (records: RoomRecord[]) => [...records].sort(byShowroomOrder)
const ids = (rs: RoomRecord[] | undefined) => rs?.map((r) => r.spaceId)

describe('byShowroomOrder', () => {
  it('groups by category, puts the built-in room first, then oldest first, then by id', () => {
    const sorted = order([
      rec({ spaceId: 'studio-k2', category: 'Kitchen', createdAt: '2026-10-02T00:00:00Z' }),
      rec({ spaceId: 'studio-b1', category: 'Bedroom', createdAt: '2026-09-01T00:00:00Z' }),
      rec({ spaceId: 'studio-k1', category: 'Kitchen', createdAt: '2026-10-01T00:00:00Z' }),
      rec({ spaceId: 'kitchen', category: 'Kitchen', builtIn: true, createdAt: null }),
      rec({ spaceId: 'studio-ka', category: 'Kitchen', createdAt: '2026-10-02T00:00:00Z' }),
    ])
    expect(ids(sorted)).toEqual(['studio-b1', 'kitchen', 'studio-k1', 'studio-k2', 'studio-ka'])
  })

  it('does not care how the category was capitalised or spaced', () => {
    const sorted = order([
      rec({ spaceId: 'a', category: 'kitchen ', createdAt: '2026-10-03T00:00:00Z' }),
      rec({ spaceId: 'b', category: 'Kitchen', createdAt: '2026-10-01T00:00:00Z' }),
    ])
    expect(ids(sorted)).toEqual(['b', 'a'])
  })
})

describe('roomQueue', () => {
  const kitchens = [
    rec({ spaceId: 'kitchen', category: 'Kitchen', builtIn: true, createdAt: null }),
    rec({ spaceId: 'studio-kA', category: 'Kitchen', createdAt: '2026-10-01T00:00:00Z' }),
    rec({ spaceId: 'studio-kB', category: 'kitchen', createdAt: '2026-10-02T00:00:00Z' }),
    rec({ spaceId: 'studio-kC', category: 'Kitchen ', createdAt: '2026-10-03T00:00:00Z' }),
  ]
  const others = [
    rec({ spaceId: 'bathroom', category: 'Bathroom', builtIn: true, createdAt: null }),
    rec({ spaceId: 'studio-bath', category: 'Bathroom', createdAt: '2026-09-01T00:00:00Z' }),
    rec({ spaceId: 'bedroom', category: 'Bedroom', builtIn: true, createdAt: null }),
  ]
  const all = order([...others, ...kitchens])

  it('walks a category forwards and backwards, one room at a time', () => {
    const a = roomQueue(all, 'studio-kA')!
    expect([a.prev?.spaceId, a.next?.spaceId, a.index, a.rooms.length]).toEqual(['kitchen', 'studio-kB', 1, 4])
    const b = roomQueue(all, 'studio-kB')!
    expect([b.prev?.spaceId, b.next?.spaceId]).toEqual(['studio-kA', 'studio-kC'])
    const c = roomQueue(all, 'studio-kC')!
    expect([c.prev?.spaceId, c.next?.spaceId]).toEqual(['studio-kB', undefined])
  })

  it('has no previous at the start and no next at the end — it never wraps round', () => {
    expect(roomQueue(all, 'kitchen')!.prev).toBeNull()
    expect(roomQueue(all, 'studio-kC')!.next).toBeNull()
  })

  it('never leads into another category, from any room of any category', () => {
    for (const r of all) {
      const q = roomQueue(all, r.spaceId)!
      for (const other of q.rooms) expect(other.category.trim().toLowerCase()).toBe(r.category.trim().toLowerCase())
    }
    expect(ids(roomQueue(all, 'bathroom')!.rooms)).toEqual(['bathroom', 'studio-bath'])
    expect(roomQueue(all, 'bedroom')!.next).toBeNull()
  })

  it('goes by the stored category, never by words in a room\'s name', () => {
    const tricky = order([
      ...kitchens,
      rec({ spaceId: 'studio-trick', category: 'Bathroom', name: 'Kitchen-style bathroom', createdAt: '2026-10-09T00:00:00Z' }),
    ])
    expect(ids(roomQueue(tricky, 'studio-kC')!.rooms)).not.toContain('studio-trick')
    expect(ids(roomQueue(tricky, 'studio-trick')!.rooms)).toEqual(['studio-trick'])
  })

  it('joins a newly approved room to the END of its own category, and nothing else moves', () => {
    const before = ids(roomQueue(all, 'studio-kA')!.rooms)!
    const grown = order([...all, rec({ spaceId: 'studio-kD', category: 'Kitchen', createdAt: '2026-10-20T00:00:00Z' })])
    const after = ids(roomQueue(grown, 'studio-kA')!.rooms)!
    expect(after).toEqual([...before, 'studio-kD'])
    expect(roomQueue(grown, 'studio-kC')!.next?.spaceId).toBe('studio-kD')
    expect(ids(roomQueue(grown, 'bathroom')!.rooms)).toEqual(['bathroom', 'studio-bath'])
  })

  it('leaves out a room whose 360° is still being made, or failed, until it is ready', () => {
    const pending = order([...all,
      rec({ spaceId: 'studio-kG', category: 'Kitchen', status: 'generating', createdAt: '2026-10-04T00:00:00Z' }),
      rec({ spaceId: 'studio-kF', category: 'Kitchen', status: 'failed', createdAt: '2026-10-05T00:00:00Z' }),
    ])
    expect(ids(roomQueue(pending, 'studio-kC')!.rooms)).not.toContain('studio-kG')
    expect(ids(roomQueue(pending, 'studio-kC')!.rooms)).not.toContain('studio-kF')
    expect(roomQueue(pending, 'studio-kG')).toBeNull()

    const ready = pending.map((r) => (r.spaceId === 'studio-kG' ? { ...r, status: 'ready' as const } : r))
    expect(roomQueue(ready, 'studio-kC')!.next?.spaceId).toBe('studio-kG')
  })

  it('does not list a room twice, and answers null for a room that does not exist', () => {
    const q = roomQueue(all, 'studio-kA')!
    expect(new Set(ids(q.rooms)).size).toBe(q.rooms.length)
    expect(roomQueue(all, 'studio-nope')).toBeNull()
    expect(roomQueue(all, undefined)).toBeNull()
    expect(roomQueue([], 'kitchen')).toBeNull()
  })

  it('a category with one room has an index of 0 and neither neighbour', () => {
    const q = roomQueue(all, 'bedroom')!
    expect([q.index, q.prev, q.next, q.rooms.length]).toEqual([0, null, null, 1])
  })
})

describe('search', () => {
  const r1 = rec({ spaceId: 'a', category: 'Living room', haystack: 'warm living mb-011 black honeycomb' })
  const r2 = rec({ spaceId: 'b', category: 'Kitchen', haystack: 'island kitchen mb-014 white' })
  const r3 = rec({ spaceId: 'c', category: 'Living room', haystack: 'cosy living mb-012 grey' })

  it('needs every word to match, in any order, any case', () => {
    expect(matches(r1, 'black WARM', null)).toBe(true)
    expect(matches(r1, 'black grey', null)).toBe(false)
    expect(matches(r1, '', null)).toBe(true)
    expect(matches(r1, '   ', null)).toBe(true)
  })

  it('finds a moodboard by its code', () => {
    expect([r1, r2, r3].filter((r) => matches(r, 'MB-012', null)).map((r) => r.spaceId)).toEqual(['c'])
  })

  it('applies the category together with the words', () => {
    expect(matches(r1, 'living', 'living room')).toBe(true)
    expect(matches(r1, 'living', 'kitchen')).toBe(false)
    expect(matches(r2, '', 'kitchen')).toBe(true)
  })

  it('counts each category once, with how many rooms, in a stable order', () => {
    expect(categoriesOf([r1, r2, r3])).toEqual([
      { key: 'kitchen', label: 'Kitchen', n: 1 },
      { key: 'living room', label: 'Living room', n: 2 },
    ])
  })
})
