import { create } from 'zustand'
import type { ActiveFilter, FacetKey } from '../data/types'

/*
  iPanel filter + search state, kept in a store so it persists when the owner
  jumps to another module and comes back mid-conversation (spec §9, §31G).
  Filters AND across facets, OR within a facet, and each shows as a removable chip.
*/

interface FilterState {
  filters: ActiveFilter[]
  query: string
  toggleFilter: (facet: FacetKey, value: string) => void
  /** Replace the whole set at once — how AI Search hands over its interpretation. */
  setFilters: (filters: ActiveFilter[]) => void
  removeFilter: (facet: FacetKey, value: string) => void
  removeLast: () => void
  clearAll: () => void
  setQuery: (q: string) => void
  isActive: (facet: FacetKey, value: string) => boolean
}

export const useFilterStore = create<FilterState>((set, get) => ({
  filters: [],
  query: '',
  toggleFilter: (facet, value) =>
    set((s) => {
      const exists = s.filters.some((f) => f.facet === facet && f.value === value)
      return {
        filters: exists
          ? s.filters.filter((f) => !(f.facet === facet && f.value === value))
          : [...s.filters, { facet, value }],
      }
    }),
  setFilters: (filters) => set({ filters }),
  removeFilter: (facet, value) =>
    set((s) => ({ filters: s.filters.filter((f) => !(f.facet === facet && f.value === value)) })),
  removeLast: () => set((s) => ({ filters: s.filters.slice(0, -1) })),
  clearAll: () => set({ filters: [], query: '' }),
  setQuery: (q) => set({ query: q }),
  isActive: (facet, value) =>
    get().filters.some((f) => f.facet === facet && f.value === value),
}))
