import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { RoomFinder, RoomDetails } from './ShowroomPanels'
import { WINGS } from '../data/showroom'
import type { RoomRecord } from '../data/showroomSearch'
import type { StudioRoom, RoomBoard } from '../data/studioRooms'

afterEach(cleanup)

const rec = (o: Partial<RoomRecord> & Pick<RoomRecord, 'spaceId' | 'name' | 'category'>): RoomRecord => ({
  line: '', image: 'card.webp', status: 'ready', error: null, builtIn: false, studio: null,
  board: null, boardId: null, createdAt: '2026-10-01T00:00:00Z', haystack: `${o.name} ${o.category}`.toLowerCase(), ...o,
})

const records: RoomRecord[] = [
  rec({ spaceId: 'kitchen', name: 'Kitchen', category: 'Kitchen', builtIn: true }),
  rec({ spaceId: 'studio-1', name: 'Island kitchen', category: 'Kitchen', haystack: 'island kitchen mb-014 white' }),
  rec({ spaceId: 'living', name: 'Living Room', category: 'Living room', builtIn: true }),
  rec({ spaceId: 'studio-2', name: 'Parking', category: 'Other', haystack: 'parking mb-012 honeycomb' }),
]

const finder = (over: Partial<Parameters<typeof RoomFinder>[0]> = {}) => {
  const onOpen = vi.fn()
  render(<RoomFinder records={records} loaded={true} error={null} onOpen={onOpen} {...over} />)
  return { onOpen }
}
const search = () => screen.getByRole('textbox', { name: /search the showroom/i }) as HTMLInputElement
const cards = () => screen.getAllByRole('button', { name: /^Enter / }).map((b) => b.getAttribute('aria-label'))

describe('RoomFinder', () => {
  it('lists every room, and counts them by category', () => {
    finder()
    expect(cards()).toEqual(['Enter Kitchen', 'Enter Island kitchen', 'Enter Living Room', 'Enter Parking'])
    expect(screen.getByRole('button', { name: /^All\s*4$/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Kitchen\s*2$/ })).toBeTruthy()
  })

  it('opens the room that is clicked', () => {
    const { onOpen } = finder()
    fireEvent.click(screen.getByRole('button', { name: 'Enter Parking' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0]![0].spaceId).toBe('studio-2')
  })

  it('narrows as you type, by a moodboard code as well as a name', () => {
    finder()
    fireEvent.change(search(), { target: { value: 'MB-012' } })
    expect(cards()).toEqual(['Enter Parking'])
    fireEvent.change(search(), { target: { value: 'kitchen white' } })
    expect(cards()).toEqual(['Enter Island kitchen'])
  })

  it('narrows by category, and a second click on the chip lets go', () => {
    finder()
    fireEvent.click(screen.getByRole('button', { name: /^Kitchen\s*2$/ }))
    expect(cards()).toEqual(['Enter Kitchen', 'Enter Island kitchen'])
    fireEvent.click(screen.getByRole('button', { name: /^Kitchen\s*2$/ }))
    expect(cards()).toHaveLength(4)
  })

  it('says so when nothing matches, and offers a way out', () => {
    finder()
    fireEvent.change(search(), { target: { value: 'zzz' } })
    expect(screen.getByRole('status').textContent).toMatch(/No room matches “zzz”/)
    fireEvent.click(screen.getByRole('button', { name: 'Show every room' }))
    expect(search().value).toBe('')
    expect(cards()).toHaveLength(4)
  })

  it('says it is loading, and does not show an empty list while it does', () => {
    finder({ loaded: false })
    expect(screen.getByRole('status').textContent).toMatch(/Loading/)
    expect(screen.queryAllByRole('button', { name: /^Enter / })).toHaveLength(0)
  })

  it('says when the rooms could not be read, and retries', () => {
    const onRetry = vi.fn()
    finder({ error: 'Cannot reach the Tile Theory server.', onRetry })
    expect(screen.getByRole('alert').textContent).toMatch(/Cannot reach the Tile Theory server/)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows a room still being made, but cannot be walked into', () => {
    const { onOpen } = finder({
      records: [...records, rec({ spaceId: 'studio-3', name: 'Pending room', category: 'Kitchen', status: 'generating' })],
    })
    const card = screen.getByRole('button', { name: /Pending room — its 360° view is being made/ }) as HTMLButtonElement
    expect(card.disabled).toBe(true)
    fireEvent.click(card)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows why a 360° failed, and offers a retry only to who may', () => {
    const failed = rec({ spaceId: 'studio-4', name: 'Broken room', category: 'Kitchen', status: 'failed', error: 'The model refused.' })
    const onRetryRoom = vi.fn()
    finder({ records: [failed], canRetryRoom: () => false, onRetryRoom })
    expect(screen.getByText('The model refused.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    cleanup()

    finder({ records: [failed], canRetryRoom: () => true, onRetryRoom })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetryRoom).toHaveBeenCalledWith(failed)
  })

  it('can be narrowed to one wing, and widened again', () => {
    const wing = WINGS.find((w) => w.id === 'showroom-kitchen-wing')!
    finder({ wing })
    expect(cards()).toEqual(['Enter Kitchen', 'Enter Island kitchen'])
    fireEvent.click(screen.getByRole('button', { name: `In ${wing.name}` }))
    expect(cards()).toHaveLength(4)
  })
})

/* ------------------------------------------------------------ details */

const board = (o: Partial<RoomBoard> = {}): RoomBoard => ({
  id: 'd-1', kind: 'moodboard', name: 'Parking', number: 12, productIds: [], ...o,
})
const studio = (): StudioRoom => ({
  id: 'sr-1', name: 'Parking', category: 'Other', description: 'a parking with black honeycomb',
  imageKey: 'room/2026-10/abc', panoKey: 'pano/2026-10/abc', status: 'ready', error: null, productIds: [],
  placements: [{ surface: 'Floor', productId: 'missing-tile', size: '1000x1000' }], enhanced: true, source: 'moodboard',
  boardId: 'd-1', board: null, createdBy: 'u-1', createdAt: '2026-10-24T00:00:00Z',
})
const details = (r: RoomRecord | null) => render(<MemoryRouter><RoomDetails record={r} /></MemoryRouter>)

describe('RoomDetails', () => {
  it('says plainly that a part of the showroom floor is not a room', () => {
    details(null)
    expect(screen.getByText(/part of the showroom floor/)).toBeTruthy()
  })

  it('says a built-in room was not made from a moodboard', () => {
    details(rec({ spaceId: 'kitchen', name: 'Kitchen', category: 'Kitchen', builtIn: true }))
    expect(screen.getByText(/not made from a moodboard/)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('links a moodboard room to that moodboard, found by its id', () => {
    details(rec({ spaceId: 'studio-1', name: 'Parking', category: 'Other', studio: studio(), board: board(), boardId: 'd-1' }))
    const link = screen.getByRole('link', { name: /Open moodboard TT-MB-012 Parking in TT Moodboards/ })
    expect(link.getAttribute('href')).toBe('/deco/moodboards/d-1')
    expect(within(link).getByText('Moodboard TT-MB-012')).toBeTruthy()
  })

  it('links a Free Style room to Free Style with that board loaded', () => {
    details(rec({
      spaceId: 'studio-1', name: 'Calm bathroom', category: 'Bathroom', studio: studio(),
      board: board({ id: 'd-9', kind: 'freestyle', number: null, name: 'Calm board' }), boardId: 'd-9',
    }))
    const link = screen.getByRole('link', { name: /Free Style board Calm board/ })
    expect(link.getAttribute('href')).toBe('/deco/freestyle?board=d-9')
  })

  it('says so when the board it was made from has been deleted — no dead link', () => {
    details(rec({ spaceId: 'studio-1', name: 'Parking', category: 'Other', studio: studio(), board: null, boardId: 'd-gone' }))
    expect(screen.getByText(/has since been deleted/)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('says so when no moodboard was ever recorded', () => {
    details(rec({ spaceId: 'studio-1', name: 'Parking', category: 'Other', studio: studio(), board: null, boardId: null }))
    expect(screen.getByText(/No moodboard was recorded/)).toBeTruthy()
  })

  it('shows the brief, and a tile that is no longer in the catalogue as exactly that', () => {
    details(rec({ spaceId: 'studio-1', name: 'Parking', category: 'Other', studio: studio(), board: board(), boardId: 'd-1' }))
    expect(screen.getByText('a parking with black honeycomb')).toBeTruthy()
    expect(screen.getByText('A tile no longer in the catalogue')).toBeTruthy()
  })
})
