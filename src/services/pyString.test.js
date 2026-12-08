import { describe, it, expect } from 'vitest'
import { pyString } from './pyString.js'

describe('pyString', () => {
  it('escapes every space so 4 spaces never reach Designer raw', () => {
    expect(pyString('a    b')).toBe('u"a\\u0020\\u0020\\u0020\\u0020b"')
    expect(pyString('a b')).toBe('u"a\\u0020b"')
    expect(pyString('x  y   z    w')).not.toContain(' ')
  })

  it('escapes non-ASCII characters', () => {
    expect(pyString('café')).toBe('u"caf\\u00e9"')
    expect(pyString('中')).toBe('u"\\u4e2d"')
  })

  it('keeps quotes, backslashes and newlines correct', () => {
    expect(pyString('say "hi"')).toBe('u"say\\u0020\\"hi\\""')
    expect(pyString('a\\b')).toBe('u"a\\\\b"')
    expect(pyString('l1\nl2')).toBe('u"l1\\nl2"')
  })

  it('handles empty and nullish values', () => {
    expect(pyString('')).toBe('u""')
    expect(pyString(null)).toBe('u""')
    expect(pyString(undefined)).toBe('u""')
  })

  it('produces a u"..." literal of printable ASCII only', () => {
    const out = pyString('/Track 1    a "b" \\ é—\t')
    expect(out).toMatch(/^u"[\x20-\x7e]*"$/)
    expect(out).not.toMatch(/[^\x20-\x7e]/)
    expect(out).not.toContain(' ')
  })
})
