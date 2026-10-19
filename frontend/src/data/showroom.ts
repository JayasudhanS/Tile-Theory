import livingPano from '../assets/showroom/living.webp'
import livingTvPano from '../assets/showroom/living-tv.webp'
import kitchenPano from '../assets/showroom/kitchen.webp'
import kitchenIslandPano from '../assets/showroom/kitchen-island.webp'
import bedroomPano from '../assets/showroom/bedroom.webp'
import bedroomWindowPano from '../assets/showroom/bedroom-window.webp'
import bathroomPano from '../assets/showroom/bathroom.webp'
import livingCard from '../assets/showroom/living-card.webp'
import kitchenCard from '../assets/showroom/kitchen-card.webp'
import bedroomCard from '../assets/showroom/bedroom-card.webp'
import bathroomCard from '../assets/showroom/bathroom-card.webp'

/*
  TT VIRTUAL SHOWROOM — one home, four rooms, seven places to stand.

  Every place to stand is a real 360° equirectangular panorama
  (backend/scripts/generate-showroom.ts made them with the app's own image
  integration and checked each one). They are joined the way Street View
  joins its photographs: an arrow on the floor at a doorway, or at the spot
  across the room you would walk to.

  The imports are URLs, not downloads — a panorama's bytes are fetched only
  when somebody walks into it, or is one step away from it.

  ── WHERE AN ARROW SITS ────────────────────────────────────────────────────

  Hotspots are written in the panorama's own coordinates, read off the
  picture: `u` across (0 = left edge, 0.5 = the centre the room faces, 1 =
  right edge — all the way round) and `v` down (0.5 is the horizon; a little
  below it is the floor at a doorway, further below is the floor near you).
  That keeps them pinned to the doorway they lead through, whatever the
  viewer does with its camera.

  Two places in the SAME room share a compass (each second viewpoint was made
  from the first with "same compass" in its brief), so stepping across a room
  keeps the way you are facing. Going through a doorway turns you to face
  into the new room — away from the door you came in by.
*/

export type ShowroomRoomId = 'living' | 'kitchen' | 'bedroom' | 'bathroom'

export interface Hotspot {
  /** The viewpoint it leads to. */
  to: string
  u: number
  v: number
}

export interface Viewpoint {
  id: string
  room: ShowroomRoomId
  /** Where in the room, for the indicator — "Centre", "TV wall". */
  name: string
  src: string
  /** Which way to face on arriving here directly (from the overview or a chip). */
  facing: number
  hotspots: Hotspot[]
}

export interface ShowroomRoom {
  id: ShowroomRoomId
  name: string
  /** One line for the overview card. */
  line: string
  card: string
  /** The place you arrive at first. */
  entry: string
}

export const SHOWROOM_ROOMS: ShowroomRoom[] = [
  {
    id: 'living', name: 'Living Room', card: livingCard, entry: 'living',
    line: 'Polished ivory large-format floor and a stone-look TV feature wall.',
  },
  {
    id: 'kitchen', name: 'Kitchen', card: kitchenCard, entry: 'kitchen',
    line: 'Polished light-grey floor tiles under a white herringbone backsplash.',
  },
  {
    id: 'bedroom', name: 'Bedroom', card: bedroomCard, entry: 'bedroom',
    line: 'Wood-look porcelain planks and a soft stone-look feature wall.',
  },
  {
    id: 'bathroom', name: 'Bathroom', card: bathroomCard, entry: 'bathroom',
    line: 'Calacatta marble-look walls over a charcoal stone-look floor.',
  },
]

export const VIEWPOINTS: Viewpoint[] = [
  {
    id: 'living', room: 'living', name: 'Centre', src: livingPano, facing: 0.5,
    hotspots: [
      { to: 'living-tv', u: 0.5, v: 0.66 },
      { to: 'kitchen', u: 0.243, v: 0.6 },
      { to: 'bedroom', u: 0.768, v: 0.6 },
    ],
  },
  {
    id: 'living-tv', room: 'living', name: 'TV wall', src: livingTvPano, facing: 0.5,
    hotspots: [
      { to: 'living', u: 0, v: 0.68 },
      { to: 'kitchen', u: 0.194, v: 0.6 },
      { to: 'bedroom', u: 0.804, v: 0.6 },
    ],
  },
  {
    id: 'kitchen', room: 'kitchen', name: 'Centre', src: kitchenPano, facing: 0.5,
    hotspots: [
      { to: 'kitchen-island', u: 0.25, v: 0.66 },
      { to: 'living', u: 0.9, v: 0.6 },
    ],
  },
  {
    id: 'kitchen-island', room: 'kitchen', name: 'By the ovens', src: kitchenIslandPano, facing: 0.5,
    hotspots: [
      { to: 'kitchen', u: 0.75, v: 0.66 },
      { to: 'living', u: 0.88, v: 0.59 },
    ],
  },
  {
    id: 'bedroom', room: 'bedroom', name: 'Centre', src: bedroomPano, facing: 0.5,
    hotspots: [
      { to: 'bedroom-window', u: 0.29, v: 0.66 },
      { to: 'living', u: 0.125, v: 0.6 },
      { to: 'bathroom', u: 0.85, v: 0.6 },
    ],
  },
  {
    id: 'bedroom-window', room: 'bedroom', name: 'By the window', src: bedroomWindowPano, facing: 0.5,
    hotspots: [
      { to: 'bedroom', u: 0.7, v: 0.66 },
      { to: 'bathroom', u: 0.8, v: 0.6 },
    ],
  },
  {
    id: 'bathroom', room: 'bathroom', name: 'Centre', src: bathroomPano, facing: 0.5,
    hotspots: [
      { to: 'bedroom', u: 0.215, v: 0.6 },
    ],
  },
]

const byId = new Map(VIEWPOINTS.map((v) => [v.id, v]))
export const viewpoint = (id: string | null | undefined) => (id ? byId.get(id) : undefined)
export const showroomRoom = (id: string | null | undefined) => SHOWROOM_ROOMS.find((r) => r.id === id)
export const viewpointsIn = (room: ShowroomRoomId) => VIEWPOINTS.filter((v) => v.room === room)

/** What an arrow says: the room's name through a doorway, the spot within a room. */
export function hotspotLabel(from: Viewpoint, to: Viewpoint): string {
  if (from.room !== to.room) return showroomRoom(to.room)?.name ?? to.name
  return to.name
}

/*
  WHICH WAY YOU FACE ON ARRIVAL, by the rule above: across a room, unchanged;
  through a doorway, into the new room — the opposite of its own door back.
*/
export function arrivalFacing(from: Viewpoint | undefined, to: Viewpoint, current: number): number {
  if (!from) return to.facing
  if (from.room === to.room) return current
  const back = to.hotspots.find((h) => viewpoint(h.to)?.room === from.room)
  return back ? (back.u + 0.5) % 1 : to.facing
}
