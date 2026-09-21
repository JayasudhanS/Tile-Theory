/*
  TTMOCKUP — the sample mockups a fresh database starts with.

  A mockup is one picture of a finished room, filed under a category, with a
  description the Details button shows. The PICTURE is uploaded in the admin
  (Admin → TTMockup), so these arrive without one and TTMockup does not show
  them until it has been added — a mockup with no picture has nothing to show.

  They used to be generated 360° rooms with prepared surfaces a tile could be
  laid on. That whole mechanism was removed at the owner's request; the ids are
  kept so share links minted before the change still resolve.
*/

export const rooms = [
  {
    id: 'r-living',
    name: 'Garden Living Room',
    category: 'Living Room',
    description: 'A double-height living space with a garden window. Warm afternoon light rakes across the floor, so matt surfaces read softer here than they do under showroom lighting.',
  },
  {
    id: 'r-kitchen',
    name: 'Open Kitchen',
    category: 'Kitchen',
    description: 'An open-plan kitchen with an island and a full splashback run, where two materials meet at a real junction.',
  },
  {
    id: 'r-bedroom',
    name: 'Quiet Bedroom',
    category: 'Bedroom',
    description: 'A calm bedroom with a headboard wall. Softer light and fewer reflections — a useful room for showing how a surface behaves without direct sun on it.',
  },
  {
    id: 'r-restaurant',
    name: 'Restaurant Floor',
    category: 'Restaurant',
    description: 'A hospitality floor with banquette seating and a bar run. Heavy-traffic formats and 20mm thicknesses make sense here — worth mentioning while the client is looking at it.',
  },
  {
    id: 'r-commercial',
    name: 'Office Reception',
    category: 'Commercial',
    description: 'A commercial reception with a desk and a full-height feature wall behind it. The scale of the wall makes large formats and panel sizes easy to argue for.',
  },
]
