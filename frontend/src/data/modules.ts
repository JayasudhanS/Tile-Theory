import { repository } from './repository'

/*
  THE MODULE REGISTRY — every studio in HYBRID, declared once.

  The reference app (see REFERENCE.md §2) presents its modules as a horizontal
  row of wooden plinths with the name engraved into each one, scrolled sideways.
  Eleven of them were counted in the recording; the two research documents both
  claimed three or four, which is one of several places the recording corrects
  them.

  Why a registry rather than a list inside Home.tsx: the same set has to drive
  the home carousel, the sidebar, and eventually the admin portal's "where does
  this asset go" indicators. Three copies of one list is three chances for a
  module to exist in one place and not another — which is exactly how iShelf's
  category buttons ended up decorative.

  `available: false` is a deliberate, visible state, not a placeholder to be
  quietly wired up later. A module we have not built shows as PENDING and says
  what it is waiting for. It is hidden completely in showroom mode, because a
  client should never see an unfinished part of the app — but the owner should,
  every day, until it is finished.
*/

export type ModuleId =
  | 'ipanel' | 'icollection' | 'imockup' | 'ishelf'
  | 'decode' | 'imeta'

export interface StudioModule {
  id: ModuleId
  /** As engraved on the plinth. */
  name: string
  /** The sub-line under the name, in the reference's own phrasing where known. */
  studio: string
  route: string
  /** Live depth, so the owner can see how much is behind a plinth before opening it. */
  count: () => string
  available: boolean
  /*
    The studio's own hue.

    Every module gets one and keeps it everywhere it appears — its card, its
    header, its active state in the rail. It is wayfinding, not decoration: on
    a screen where the content is deliberately monochrome so the MATERIALS
    carry the colour, the module accent is the only signal telling a
    salesperson which room of the app they are standing in.

     is the same hue at card-background strength, so a card and its
    label cannot drift apart.
  */
  accent: string
  tint: string
  /** Shown when unavailable — what is actually missing, not "coming soon". */
  pending?: string
}

export const MODULES: StudioModule[] = [
  {
    id: 'ipanel',
    accent: '#42C88A',
    tint: '#16342a',
    name: 'Product Portfolio',
    studio: 'Digital Tile Studio',
    route: '/panel',
    count: () => `${repository.allProducts().length} products`,
    available: true,
  },
  {
    id: 'icollection',
    accent: '#8B78FF',
    tint: '#231f45',
    name: 'TT Collections',
    studio: 'Concept Based Studio',
    route: '/collections',
    count: () => `${repository.allCollections().length} collections`,
    available: true,
  },
  {
    id: 'imockup',
    accent: '#F0A52E',
    tint: '#3a2a1a',
    name: 'TTMockup',
    studio: 'Digital Mockup Studio',
    route: '/mockup',
    count: () => {
      const n = repository.allMockups().length
      return `${n} mockup${n === 1 ? '' : 's'}`
    },
    available: true,
  },
  {
    id: 'ishelf',
    accent: '#5EA7FF',
    tint: '#152a3d',
    name: 'TT Shelf',
    studio: 'PDF & Video',
    route: '/shelf',
    count: () => `${repository.allCatalogues().length} brochures · ${repository.allVideos().length} films`,
    available: true,
  },
  {
    id: 'decode',
    accent: '#5FCF91',
    tint: '#332a12',
    name: 'TT Moodboards',
    studio: 'Digital Moodboard Studio',
    route: '/deco',
    count: () => {
      const n = repository.seededMoodboards().length
      return `${n} moodboard${n === 1 ? '' : 's'}`
    },
    available: true,
  },
  {
    id: 'imeta',
    accent: '#72B7FF',
    tint: '#123331',
    name: 'TT Virtual Showroom',
    studio: 'Explore · Visualise · Design',
    route: '/meta',
    /* Every module is a board on the wall, so the depth of iMeta IS the
       number of studios standing in it. It needs no photography at all. */
    count: () => `${MODULES.filter((m) => m.available).length} studios inside`,
    /*
      Built, and it needs no data of its own — the hall is geometry, and what
      hangs on its walls is this registry. It cannot be empty.

      360° PHOTOGRAPHY IS A DIFFERENT FEATURE and lives at /panorama. Merging
      the two is what made iMeta look broken on a catalogue nobody had shot yet.
    */
    available: true,
  },
]

/** What the owner can open right now. */
export const availableModules = () => MODULES.filter((m) => m.available)

export const moduleById = (id: ModuleId) => MODULES.find((m) => m.id === id)
