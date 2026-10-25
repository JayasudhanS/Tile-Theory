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
import lobbyPano from '../assets/showroom/showroom-lobby.webp'
import galleryPano from '../assets/showroom/showroom-gallery.webp'
import livingWingPano from '../assets/showroom/showroom-living-wing.webp'
import kitchenWingPano from '../assets/showroom/showroom-kitchen-wing.webp'
import bedroomWingPano from '../assets/showroom/showroom-bedroom-wing.webp'
import livingPanoHd from '../assets/showroom/living-hd.webp'
import livingTvPanoHd from '../assets/showroom/living-tv-hd.webp'
import kitchenPanoHd from '../assets/showroom/kitchen-hd.webp'
import kitchenIslandPanoHd from '../assets/showroom/kitchen-island-hd.webp'
import bedroomPanoHd from '../assets/showroom/bedroom-hd.webp'
import bedroomWindowPanoHd from '../assets/showroom/bedroom-window-hd.webp'
import bathroomPanoHd from '../assets/showroom/bathroom-hd.webp'
import lobbyPanoHd from '../assets/showroom/showroom-lobby-hd.webp'
import galleryPanoHd from '../assets/showroom/showroom-gallery-hd.webp'
import livingWingPanoHd from '../assets/showroom/showroom-living-wing-hd.webp'
import kitchenWingPanoHd from '../assets/showroom/showroom-kitchen-wing-hd.webp'
import bedroomWingPanoHd from '../assets/showroom/showroom-bedroom-wing-hd.webp'
import showroomCard from '../assets/showroom/showroom-lobby-card.webp'

/*
  TT VIRTUAL SHOWROOM — a flagship showroom, one home inside it, twelve places
  to stand.

  You come in at the Tile Theory showroom's reception rotunda. The floor
  opens off it in every direction: the Tiles Collection gallery, and three
  wings of furnished room collections — Living & Dining, Kitchen & Bath,
  Bedroom Suites — fourteen displays in all. Four of those displays are drawn
  after the four full rooms, and their arrows walk you into them.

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

  Places that share a COMPASS (a room's second viewpoint was made from its
  first with "same compass" in its brief) keep the way you are facing when
  you step between them. Every other move — through a doorway, out of the
  reception into a wing — turns you to face onward, away from the opening you
  came in by.
*/

/* The built-in spaces, plus `studio-<id>` for rooms made from a board (data/studioRooms.ts). */
export type ShowroomRoomId = string

export interface Hotspot {
  /** The viewpoint it leads to — or `collection:<wing>`, a wing's rooms (below). */
  to: string
  u: number
  v: number
  /** What the arrow says, when it does not lead to a single viewpoint. */
  label?: string
}

export interface Viewpoint {
  id: string
  room: ShowroomRoomId
  /** Where in the room, for the indicator — "Centre", "TV wall". */
  name: string
  src: string
  /*
    The same panorama upscaled 2x (generate-showroom.ts --hd). Swapped in only
    where you are standing, on a device with the texture size and the screen
    to show it — everywhere else, and first, the ordinary one is used.
  */
  hd?: string
  /** Which way to face on arriving here directly (from the overview or a chip). */
  facing: number
  /** Places with the same compass were drawn facing the same way round. */
  compass?: string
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

/* The building the rooms are shown in — the front door, not one of the rooms. */
export const SHOWROOM_HALL: ShowroomRoom = {
  id: 'showroom', name: 'Showroom', card: showroomCard, entry: 'showroom-lobby',
  line: 'A reception rotunda, the Tiles Collection gallery and three wings of room collections.',
}

/* Everywhere you can be, in the order the room bar shows it. */
export const ALL_SPACES: ShowroomRoom[] = [SHOWROOM_HALL, ...SHOWROOM_ROOMS]

export const VIEWPOINTS: Viewpoint[] = [
  /*
    THE FLAGSHIP. Reception is the hub; every other place is one opening away
    from it, and the wings' displays lead on into the rooms they were drawn
    after. Arrows sit on the floor just in front of each opening or display.
  */
  {
    id: 'showroom-lobby', room: 'showroom', name: 'Reception', src: lobbyPano, hd: lobbyPanoHd, facing: 0.5,
    hotspots: [
      { to: 'showroom-living-wing', u: 0.165, v: 0.59 },
      { to: 'showroom-gallery', u: 0.34, v: 0.58 },
      { to: 'showroom-kitchen-wing', u: 0.65, v: 0.58 },
      { to: 'showroom-bedroom-wing', u: 0.83, v: 0.59 },
    ],
  },
  {
    id: 'showroom-gallery', room: 'showroom', name: 'Tiles Collection', src: galleryPano, hd: galleryPanoHd, facing: 0.5,
    hotspots: [
      { to: 'showroom-lobby', u: 0, v: 0.62 },
    ],
  },
  {
    id: 'showroom-living-wing', room: 'showroom', name: 'Living & Dining', src: livingWingPano, hd: livingWingPanoHd, facing: 0.5,
    hotspots: [
      { to: 'living', u: 0.23, v: 0.61 },
      { to: 'showroom-lobby', u: 0, v: 0.62 },
    ],
  },
  {
    id: 'showroom-kitchen-wing', room: 'showroom', name: 'Kitchen & Bath', src: kitchenWingPano, hd: kitchenWingPanoHd, facing: 0.5,
    hotspots: [
      { to: 'kitchen', u: 0.21, v: 0.61 },
      { to: 'bathroom', u: 0.82, v: 0.61 },
      { to: 'showroom-lobby', u: 0, v: 0.62 },
    ],
  },
  {
    id: 'showroom-bedroom-wing', room: 'showroom', name: 'Bedroom Suites', src: bedroomWingPano, hd: bedroomWingPanoHd, facing: 0.5,
    hotspots: [
      { to: 'bedroom', u: 0.18, v: 0.61 },
      { to: 'showroom-lobby', u: 0, v: 0.62 },
    ],
  },
  {
    id: 'living', room: 'living', name: 'Centre', src: livingPano, hd: livingPanoHd, facing: 0.5, compass: 'living',
    hotspots: [
      { to: 'living-tv', u: 0.5, v: 0.66 },
      { to: 'kitchen', u: 0.243, v: 0.6 },
      { to: 'bedroom', u: 0.768, v: 0.6 },
    ],
  },
  {
    id: 'living-tv', room: 'living', name: 'TV wall', src: livingTvPano, hd: livingTvPanoHd, facing: 0.5, compass: 'living',
    hotspots: [
      { to: 'living', u: 0, v: 0.68 },
      { to: 'kitchen', u: 0.194, v: 0.6 },
      { to: 'bedroom', u: 0.804, v: 0.6 },
    ],
  },
  {
    id: 'kitchen', room: 'kitchen', name: 'Centre', src: kitchenPano, hd: kitchenPanoHd, facing: 0.5, compass: 'kitchen',
    hotspots: [
      { to: 'kitchen-island', u: 0.25, v: 0.66 },
      { to: 'living', u: 0.9, v: 0.6 },
    ],
  },
  {
    id: 'kitchen-island', room: 'kitchen', name: 'By the ovens', src: kitchenIslandPano, hd: kitchenIslandPanoHd, facing: 0.5, compass: 'kitchen',
    hotspots: [
      { to: 'kitchen', u: 0.75, v: 0.66 },
      { to: 'living', u: 0.88, v: 0.59 },
    ],
  },
  {
    id: 'bedroom', room: 'bedroom', name: 'Centre', src: bedroomPano, hd: bedroomPanoHd, facing: 0.5, compass: 'bedroom',
    hotspots: [
      { to: 'bedroom-window', u: 0.29, v: 0.66 },
      { to: 'living', u: 0.125, v: 0.6 },
      { to: 'bathroom', u: 0.85, v: 0.6 },
    ],
  },
  {
    id: 'bedroom-window', room: 'bedroom', name: 'By the window', src: bedroomWindowPano, hd: bedroomWindowPanoHd, facing: 0.5, compass: 'bedroom',
    hotspots: [
      { to: 'bedroom', u: 0.7, v: 0.66 },
      { to: 'bathroom', u: 0.8, v: 0.6 },
    ],
  },
  {
    id: 'bathroom', room: 'bathroom', name: 'Centre', src: bathroomPano, hd: bathroomPanoHd, facing: 0.5,
    hotspots: [
      { to: 'bedroom', u: 0.215, v: 0.6 },
    ],
  },
]

const byId = new Map(VIEWPOINTS.map((v) => [v.id, v]))

/*
  ROOMS FROM THE STUDIO — made from a Moodboard or Free Style and added by the
  person who approved them (data/studioRooms.ts). Each is one room with one
  place to stand, its own 360°, and no arrows: you arrive, look round, and go
  back. They are registered here as they load so the viewer finds them exactly
  as it finds the built-in rooms.
*/
const studioRooms = new Map<string, ShowroomRoom>()
const studioViews = new Map<string, Viewpoint>()
export const STUDIO_PREFIX = 'studio-'

export function registerStudioRoom(room: ShowroomRoom, view: Viewpoint) {
  studioRooms.set(room.id, room)
  studioViews.set(view.id, view)
}
export function forgetStudioRoom(id: string) {
  studioRooms.delete(id)
  studioViews.delete(id)
}

export const viewpoint = (id: string | null | undefined) => (id ? byId.get(id) ?? studioViews.get(id) : undefined)
export const showroomRoom = (id: string | null | undefined) =>
  (id ? ALL_SPACES.find((r) => r.id === id) ?? studioRooms.get(id) : undefined)
export const viewpointsIn = (room: ShowroomRoomId) => {
  const built = VIEWPOINTS.filter((v) => v.room === room)
  return built.length ? built : [...studioViews.values()].filter((v) => v.room === room)
}

/** What an arrow says: the room's name through a doorway, the spot within a room. */
export function hotspotLabel(from: Viewpoint, to: Viewpoint): string {
  if (from.room !== to.room) return showroomRoom(to.room)?.name ?? to.name
  return to.name
}

/*
  WHICH WAY YOU FACE ON ARRIVAL, by the rule above: between places drawn on
  one compass, unchanged; otherwise onward — the opposite of the way back to
  where you came from (that exact place, or failing that its room).
*/
export function arrivalFacing(from: Viewpoint | undefined, to: Viewpoint, current: number): number {
  if (!from) return to.facing
  if (from.compass && from.compass === to.compass) return current
  const back = to.hotspots.find((h) => h.to === from.id)
    ?? to.hotspots.find((h) => viewpoint(h.to)?.room === from.room)
  return back ? (back.u + 0.5) % 1 : to.facing
}

/* ------------------------------------------------------- wings and their rooms */

/*
  EACH WING LEADS ON TO ITS ROOMS FROM THE STUDIO.

  Every wing was drawn as an aisle that runs on, straight ahead, to more lit
  displays in the distance — so that is where its collection is entered: an
  arrow on the aisle floor, "More living rooms · 3", that opens the rooms
  made in the studio under the wing's categories. Only rooms that really exist
  are listed, and the arrow is not drawn when there are none.

  Which categories belong where follows the signage the wings were drawn with.
  A category no wing claims (Parking, Commercial, Other…) is still found by the
  showroom's search and its Rooms list; it simply has no aisle of its own.
*/
export const COLLECTION_PREFIX = 'collection:'

export interface Wing {
  /** The wing's viewpoint. */
  id: string
  name: string
  /** Lower-case category words it holds. */
  categories: string[]
  /** Where its aisle arrow stands. */
  u: number
  v: number
  /** "living rooms" — how the arrow and the panel name what is in it. */
  noun: string
}

export const WINGS: Wing[] = [
  { id: 'showroom-living-wing', name: 'Living & Dining', noun: 'living & dining rooms', u: 0.5, v: 0.6,
    categories: ['living room', 'living', 'lounge', 'family room', 'dining', 'dining room', 'study', 'pooja room', 'pooja'] },
  { id: 'showroom-kitchen-wing', name: 'Kitchen & Bath', noun: 'kitchens & bathrooms', u: 0.5, v: 0.6,
    categories: ['kitchen', 'bathroom', 'bath', 'powder room', 'washroom', 'utility', 'laundry'] },
  { id: 'showroom-bedroom-wing', name: 'Bedroom Suites', noun: 'bedrooms', u: 0.5, v: 0.6,
    categories: ['bedroom', 'master bedroom', 'kids room', 'guest room', 'wardrobe', 'balcony'] },
]

export const categoryKey = (c: string) => c.trim().toLowerCase().replace(/\s+/g, ' ')
export const wingFor = (category: string) => WINGS.find((w) => w.categories.includes(categoryKey(category)))
export const wingById = (id: string | null | undefined) => WINGS.find((w) => w.id === id)

/*
  The aisle arrows, kept in step with the rooms that exist: called whenever the
  studio's rooms load. `ready` is how many rooms each wing can be entered into.
*/
export function setWingCollections(ready: Map<string, number>) {
  for (const wing of WINGS) {
    const at = byId.get(wing.id)
    if (!at) continue
    const to = `${COLLECTION_PREFIX}${wing.id}`
    at.hotspots = at.hotspots.filter((h) => h.to !== to)
    const n = ready.get(wing.id) ?? 0
    if (n > 0) at.hotspots.push({ to, u: wing.u, v: wing.v, label: `More ${wing.noun} · ${n}` })
  }
}
