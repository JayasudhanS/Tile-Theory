/*
  Line icons for room categories.

  The reference app's mockup module runs a horizontally scrolling bar of line-drawn
  room icons with the label beneath each one — `All Category · TV Unit ·
  Shopping · Restaurent · Bedroom · Living Room · Bathroom · Salon`
  (REFERENCE.md §5). Text pills were what Tile Theory had; a salesperson swiping
  across a table picks a bathroom out of a row of pictograms faster than out of
  a row of words, which is presumably why they drew them.

  Matched by lowercase name so a category added in the admin portal — "Salon",
  "Office", "Outdoor" — picks up its icon without a code change. Anything
  unrecognised falls back to a plain room outline rather than a blank space.
*/

const S = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

export function RoomCategoryIcon({ name }: { name: string }) {
  const key = name.trim().toLowerCase()

  switch (true) {
    /* Everything — a grid, the universal "no filter". */
    case key === 'all' || key.startsWith('all '):
      return <svg viewBox="0 0 32 24" {...S}><rect x="4" y="4" width="10" height="7" rx="1" /><rect x="18" y="4" width="10" height="7" rx="1" /><rect x="4" y="14" width="10" height="7" rx="1" /><rect x="18" y="14" width="10" height="7" rx="1" /></svg>

    /* Sofa facing a screen. */
    case key.includes('living') || key.includes('tv') || key === 'hall' || key.startsWith('hall '):
      return <svg viewBox="0 0 32 24" {...S}><rect x="3" y="3" width="15" height="9" rx="1" /><path d="M10.5 12v3M7 15h7" /><path d="M21 20v-5.5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2V20" /><path d="M20 20h10M22.5 12.5V10a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 27.5 10v2.5" /></svg>

    /* Run of units with a hob. */
    case key.includes('kitchen'):
      return <svg viewBox="0 0 32 24" {...S}><rect x="4" y="9" width="24" height="12" rx="1.5" /><path d="M4 14h24M13 9V21" /><circle cx="8.5" cy="5.5" r="1.4" /><circle cx="13" cy="5.5" r="1.4" /><path d="M18 12.5h6" /></svg>

    /* Bed with a pillow. */
    case key.includes('bed'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M4 19v-9M4 14h24v5M28 19v-4" /><path d="M11 14v-3.5h13a4 4 0 0 1 4 4" /><rect x="6" y="10.5" width="4" height="3.5" rx="1" /></svg>

    /* Bath on feet. */
    case key.includes('bath') || key.includes('washroom') || key.includes('toilet'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M4 12h24v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M8 20l-1.5 2.5M24 20l1.5 2.5" /><path d="M8 12V6.5A2.5 2.5 0 0 1 10.5 4h1A2.5 2.5 0 0 1 14 6.5" /><path d="M12 8.5h4" /></svg>

    /* Table for two — the reference spells this "Restaurent". */
    case key.includes('restaur') || key.includes('cafe') || key.includes('dining') || key.includes('bar'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M7 4v7M11 4v7M9 11v9M9 4v7" /><path d="M23 4c-2 0-3.5 2.5-3.5 5.5S21 13 23 13s3.5-.5 3.5-3.5S25 4 23 4z" /><path d="M23 13v7" /><path d="M4 20h24" /></svg>

    /* Desk and chair. */
    case key.includes('office') || key.includes('commercial') || key.includes('work') || key.includes('reception'):
      return <svg viewBox="0 0 32 24" {...S}><rect x="4" y="8" width="13" height="9" rx="1" /><path d="M6.5 17v3M14.5 17v3M4 20h15" /><path d="M22 20v-4.5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2V20" /><path d="M23 13.5V8a1.5 1.5 0 0 1 1.5-1.5h1A1.5 1.5 0 0 1 27 8v5.5" /></svg>

    /* Rail of clothes. */
    case key.includes('shop') || key.includes('retail') || key.includes('store') || key.includes('boutique'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M4 6h24" /><path d="M9 6v3.5M9 9.5l-2.5 2v8h5v-8z" /><path d="M18 6v3.5M18 9.5l-2.5 2v8h5v-8z" /><path d="M26 6v3.5M26 9.5l-2 1.5v9h4v-9z" /></svg>

    /* Salon chair with a mirror. */
    case key.includes('salon') || key.includes('spa') || key.includes('parlour'):
      return <svg viewBox="0 0 32 24" {...S}><rect x="4" y="4" width="8" height="11" rx="1" /><path d="M20 20v-5a3 3 0 0 1 3-3h1a3 3 0 0 1 3 3v5" /><path d="M23.5 12V8.5" /><circle cx="23.5" cy="6" r="2" /><path d="M18 20h11" /></svg>

    /* Outdoors — a tree beside a paved edge. */
    case key.includes('outdoor') || key.includes('garden') || key.includes('terrace') || key.includes('balcon'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M11 20v-5" /><path d="M11 15c-3.5 0-5-2-5-4.5S8 6 11 6s5 1.5 5 4.5S14.5 15 11 15z" /><path d="M20 20v-6h9v6" /><path d="M20 17h9M24.5 14v6" /><path d="M4 20h25" /></svg>

    /* Lobby / hotel — a desk under a tall window. */
    case key.includes('lobby') || key.includes('hotel') || key.includes('foyer') || key.includes('entrance'):
      return <svg viewBox="0 0 32 24" {...S}><path d="M6 4v9M12 4v9M9 4v9M6 4h6" /><rect x="17" y="11" width="11" height="9" rx="1" /><path d="M17 15h11" /><path d="M4 20h25" /></svg>

    default:
      /* A plain room: two walls and a floor line. */
      return <svg viewBox="0 0 32 24" {...S}><path d="M5 4v16h22V4" /><path d="M5 15h22" /><path d="M12 20v-5h6v5" /></svg>
  }
}
