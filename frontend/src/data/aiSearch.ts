import type { ActiveFilter, FacetKey } from './types'
import { repository } from './repository'

/*
  AI SEARCH (spec §8, diagram §4).

  "dark grey stone tiles 600×1200" → colour: Grey · type: Stone · size: 600x1200,
  shown as editable chips the owner can correct on screen instead of retyping.

  THE RULE THAT SHAPES THIS FILE: AI Search must only ever return products that
  genuinely exist in the catalogue (spec §8, §32). So this does not generate
  results — it generates FILTERS, and the existing catalogue query answers them.
  A sentence describing a tile Tile Theory does not stock resolves to a zero state
  with the interpretation visible, which is the honest answer and tells the owner
  exactly which chip to relax.

  The vocabulary is read from the live catalogue rather than hard-coded, so a new
  colour or surface becomes searchable the moment it is stocked. Synonyms map
  everyday client language onto catalogue terms.
*/

const SYNONYMS: Record<string, { facet: FacetKey; value: string }> = {
  matte: { facet: 'finish', value: 'Matt' },
  gray: { facet: 'colour', value: 'Grey' },
  timber: { facet: 'type', value: 'Wood' },
  'wood-look': { facet: 'type', value: 'Wood' },
  woodlook: { facet: 'type', value: 'Wood' },
  cement: { facet: 'type', value: 'Concrete' },
  gloss: { facet: 'finish', value: 'Glossy' },
  glossy: { facet: 'finish', value: 'Glossy' },
  shiny: { facet: 'finish', value: 'Glossy' },
  textured: { facet: 'finish', value: 'Structured' },
  cream: { facet: 'colour', value: 'Beige' },
  sand: { facet: 'colour', value: 'Beige' },
  charcoal: { facet: 'colour', value: 'Black' },
  ivory: { facet: 'colour', value: 'White' },
  sage: { facet: 'colour', value: 'Green' },
}

/* Used only when nothing more specific matched, so "dark grey" still reads as Grey. */
const FALLBACK_TONE: Record<string, { facet: FacetKey; value: string }> = {
  dark: { facet: 'colour', value: 'Black' },
  light: { facet: 'colour', value: 'White' },
  pale: { facet: 'colour', value: 'White' },
}

const FACETS: FacetKey[] = ['collection', 'type', 'colour', 'finish', 'size']

export interface Interpretation {
  filters: ActiveFilter[]
  /** Words that carried no catalogue meaning — kept so nothing is silently lost. */
  leftover: string
}

export function interpretSearch(sentence: string): Interpretation {
  const text = ` ${sentence.toLowerCase().replace(/[×]/g, 'x')} `
  const filters: ActiveFilter[] = []
  const consumed: string[] = []

  const add = (facet: FacetKey, value: string, phrase: string) => {
    if (filters.some((f) => f.facet === facet && f.value === value)) return
    filters.push({ facet, value })
    consumed.push(phrase)
  }

  /* 1. Sizes: 600x1200, 600 x 1200, 600by1200 — matched against real sizes. */
  const realSizes = repository.facetValues('size')
  for (const size of realSizes) {
    const [w, h] = size.split('x')
    const pattern = new RegExp(`\\b${w}\\s*(?:x|by|\\*)\\s*${h}\\b`, 'i')
    if (pattern.test(text)) add('size', size, size)
  }

  /* 2. Real catalogue values, longest first so "Feature Wall" beats "Wall". */
  for (const facet of FACETS) {
    if (facet === 'size') continue
    const values = [...repository.facetValues(facet)].sort((a, b) => b.length - a.length)
    for (const value of values) {
      const pattern = new RegExp(`\\b${escapeRegex(value.toLowerCase())}\\b`, 'i')
      if (pattern.test(text)) add(facet, value, value.toLowerCase())
    }
  }

  /* 3. Everyday synonyms. */
  for (const [word, target] of Object.entries(SYNONYMS)) {
    if (new RegExp(`\\b${escapeRegex(word)}\\b`, 'i').test(text)) {
      if (repository.facetValues(target.facet).includes(target.value)) {
        add(target.facet, target.value, word)
      }
    }
  }

  /* 4. Tone words, only if no colour was named. */
  if (!filters.some((f) => f.facet === 'colour')) {
    for (const [word, target] of Object.entries(FALLBACK_TONE)) {
      if (new RegExp(`\\b${escapeRegex(word)}\\b`, 'i').test(text)) {
        if (repository.facetValues('colour').includes(target.value)) {
          add(target.facet, target.value, word)
          break
        }
      }
    }
  }

  /* Whatever is left after removing the understood phrases and filler. */
  const FILLER = /\b(tiles?|tile|show|me|some|something|in|a|an|the|with|and|for|of|please|looking|want|like|got|have|any|format|finish|surface|colour|color|size)\b/gi
  let leftover = text
  for (const phrase of consumed) {
    leftover = leftover.replace(new RegExp(escapeRegex(phrase), 'gi'), ' ')
  }
  leftover = leftover.replace(FILLER, ' ').replace(/[^a-z0-9\s-]/gi, ' ').replace(/\s+/g, ' ').trim()

  return { filters, leftover }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const facetLabel: Record<FacetKey, string> = {
  collection: 'Collection',
  brand: 'Brand',
  category: 'Category',
  pattern: 'Pattern',
  type: 'Type',
  colour: 'Colour',
  finish: 'Finish',
  size: 'Size',
  availability: 'Availability',
}
