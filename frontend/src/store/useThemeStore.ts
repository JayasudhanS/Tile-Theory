import { create } from 'zustand'

/*
  LIGHT OR DARK — a preference of this iPad, not of the account.

  A showroom lit by daylight wants the light palette; an evening presentation
  on a cast display wants the dark one. It is set on <html> as data-theme, so
  every token in styles/tokens.css switches at once, and remembered on the
  device. Storage can be unavailable (a private window), so every read and
  write is guarded and the app simply starts dark.
*/
export type Theme = 'dark' | 'light'

const KEY = 'hybrid.theme'

function stored(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme
  /* The iPad's status bar follows the canvas. */
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'light' ? '#E9DCC5' : '#070B09')
}

interface ThemeState {
  theme: Theme
  setTheme: (theme: Theme) => void
  toggle: () => void
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: stored(),
  setTheme: (theme) => {
    apply(theme)
    try { localStorage.setItem(KEY, theme) } catch { /* the choice lasts this visit */ }
    set({ theme })
  },
  toggle: () => get().setTheme(get().theme === 'light' ? 'dark' : 'light'),
}))

/** Before the first paint, so a light iPad never flashes dark. */
export function applyStoredTheme() {
  apply(stored())
}
