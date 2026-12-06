import { describe, it, expect } from 'vitest'
import { boardPath, moodboardCode, numberedName } from './ttMoodboards'

describe('moodboard numbers', () => {
  it('print as TT-MB-001, padded to three digits, and grow past 999', () => {
    expect(moodboardCode(1)).toBe('TT-MB-001')
    expect(moodboardCode(12)).toBe('TT-MB-012')
    expect(moodboardCode(999)).toBe('TT-MB-999')
    expect(moodboardCode(1000)).toBe('TT-MB-1000')
  })

  it('print as nothing before a board has a number', () => {
    expect(moodboardCode(null)).toBe('')
    expect(moodboardCode(undefined)).toBe('')
    expect(moodboardCode(0)).toBe('')
  })

  it('go in front of the name for titles', () => {
    expect(numberedName({ name: 'Parking', number: 12 })).toBe('TT-MB-012 · Parking')
    expect(numberedName({ name: 'Free board', number: null })).toBe('Free board')
  })
})

describe('where a board opens', () => {
  it('a moodboard opens on its own page, a Free Style board in Free Style', () => {
    expect(boardPath({ id: 'd-1', kind: 'moodboard' })).toBe('/deco/moodboards/d-1')
    expect(boardPath({ id: 'd-2', kind: 'freestyle' })).toBe('/deco/freestyle?board=d-2')
  })
})
