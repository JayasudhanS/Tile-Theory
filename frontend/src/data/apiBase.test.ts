import { describe, it, expect, vi, afterEach } from 'vitest'

/*
  Where the app looks for its backend. The old default was http://localhost:4000
  in every build, so a production build that forgot to set VITE_API_BASE worked
  on the developer's laptop and failed on every other device. The production
  default is now the origin the page was loaded from.
*/

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const apiBase = async () => (await import('./repository')).API_BASE

describe('API_BASE', () => {
  it('development talks to the backend on this machine when nothing is set', async () => {
    vi.stubEnv('PROD', false)
    expect(await apiBase()).toBe('http://localhost:4000')
  })

  it('a production build with nothing set talks to its own origin, never localhost', async () => {
    vi.stubEnv('PROD', true)
    expect(await apiBase()).toBe('')
  })

  it('uses VITE_API_BASE when it is set, in either mode, without a trailing slash', async () => {
    vi.stubEnv('PROD', true)
    vi.stubEnv('VITE_API_BASE', 'https://api.example.com/')
    expect(await apiBase()).toBe('https://api.example.com')
  })

  it('treats an explicitly empty VITE_API_BASE as "same origin"', async () => {
    vi.stubEnv('PROD', false)
    vi.stubEnv('VITE_API_BASE', '')
    expect(await apiBase()).toBe('')
  })
})
