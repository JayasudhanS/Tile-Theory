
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

export const SHOWROOM_ROOMS: ShowroomRoom[] = []

/* The building the rooms are shown in — the front door, not one of the rooms. */
export const SHOWROOM_HALL: ShowroomRoom = {
  id: 'showroom', name: 'Showroom', card: '', entry: 'showroom-lobby',
  line: 'A reception rotunda, the Tiles Collection gallery and three wings of room collections.',
}

/* Everywhere you can be, in the order the room bar shows it. */
export const ALL_SPACES: ShowroomRoom[] = [SHOWROOM_HALL, ...SHOWROOM_ROOMS]

export const VIEWPOINTS: Viewpoint[] = []

const byId = new Map(VIEWPOINTS.map((v) => [v.id, v]))

/*
  ROOMS FROM THE STUDIO — made from a Moodboard or Free Style and added by the
  person who approved them (data/studioRooms.ts). Each is one room with one
  place to stand, its own 360° and no floor arrows: you move on to the next
  room of the same category with the room queue (data/showroomSearch.ts),
  or go back. They are registered here as they load so the viewer finds them
  exactly as it finds the built-in rooms.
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
  WHICH WING A CATEGORY BELONGS IN — for "Back" from a room opened by search,
  and for narrowing the Rooms list while you stand in a wing. It follows the
  signage the wings were drawn with. A wing is entered through its doorways
  (the floor arrows above); from the room behind a doorway, the room queue
  walks on through the rest of that room's category. A category no wing
  claims (Parking, Commercial, Other…) is found by search and the Rooms list.

  There is deliberately no "more rooms" arrow on a wing's aisle: one arrow
  for a whole wing mixed categories (kitchens with bathrooms) and pointed at
  no real place in the picture.
*/
export interface Wing {
  /** The wing's viewpoint. */
  id: string
  name: string
  /** Lower-case category words it holds. */
  categories: string[]
}

export const WINGS: Wing[] = [
  { id: 'showroom-living-wing', name: 'Living & Dining',
    categories: ['living room', 'living', 'lounge', 'family room', 'dining', 'dining room', 'study', 'pooja room', 'pooja'] },
  { id: 'showroom-kitchen-wing', name: 'Kitchen & Bath',
    categories: ['kitchen', 'bathroom', 'bath', 'powder room', 'washroom', 'utility', 'laundry'] },
  { id: 'showroom-bedroom-wing', name: 'Bedroom Suites',
    categories: ['bedroom', 'master bedroom', 'kids room', 'guest room', 'wardrobe', 'balcony'] },
]

export const categoryKey = (c: string) => c.trim().toLowerCase().replace(/\s+/g, ' ')
export const wingFor = (category: string) => WINGS.find((w) => w.categories.includes(categoryKey(category)))
export const wingById = (id: string | null | undefined) => WINGS.find((w) => w.id === id)
