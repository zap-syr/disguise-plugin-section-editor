import { describe, expect, it } from 'vitest'
import { parseCue, formatCue, incrementCue, isValidCue } from './cueNumbers.js'

describe('parseCue', () => {
  it('reads X, X.Y and X.Y.Z', () => {
    expect(parseCue('4')).toEqual([4])
    expect(parseCue(' 4.3 ')).toEqual([4, 3])
    expect(parseCue('1.2.3')).toEqual([1, 2, 3])
  })

  it('rejects other text', () => {
    for (const text of ['', 'intro', '1.', '.1', '1.2.3.4', '1,2', null]) expect(parseCue(text)).toBeNull()
  })
})

describe('incrementCue', () => {
  it('adds the step at the level, fills missing levels and drops deeper ones', () => {
    expect(formatCue(incrementCue([4, 3], 1, 1))).toBe('5')
    expect(formatCue(incrementCue([4], 2, 1))).toBe('4.1')
    expect(formatCue(incrementCue([4, 3, 7], 2, 1))).toBe('4.4')
    expect(formatCue(incrementCue([1], 1, 10))).toBe('11')
  })
})

describe('isValidCue', () => {
  it('needs the format and at most 11 characters', () => {
    expect(isValidCue('1000.1000.1')).toBe(true)
    expect(isValidCue('1000.1000.10')).toBe(false)
    expect(isValidCue('abc')).toBe(false)
  })
})
