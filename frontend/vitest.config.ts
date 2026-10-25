import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

/*
  Frontend tests: the same framework as the backend's. Pure logic runs
  anywhere; components run in jsdom. Nothing here talks to a server — the
  tests build the data they need, so they pass with no backend running.
*/
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify('test') },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
})
