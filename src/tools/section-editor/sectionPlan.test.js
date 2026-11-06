import { describe, expect, it } from 'vitest'
import {
  buildSectionList, buildNoteOps, buildCueOps, summarize, settledParts, buildFill, buildCueFill, buildReplace,
  sectionRange, countLayers, layerSummary, layerBar, moduleLabel, normalizeNote, normalizeCue,
  DEFAULT_FILL, DEFAULT_CUE_FILL, matchesQuick, parseList, buildPasteFill,
} from './sectionPlan.js'

// 5 sections of 60 beats (30 s each), cues on 0, 60 (with float noise) and 150 (off a section start),
// notes on 0 and 90 (off a section start).
const snapshot = {
  track: { path: 'objects/track/t.apx', lengthBeats: 300, lengthSeconds: 150 },
  sections: [0, 60, 120, 180, 240].map((beat) => ({ beat, seconds: beat / 2 })),
  cues: [{ beat: 0, text: '1' }, { beat: 60.0000001, text: '2' }, { beat: 150, text: '9' }],
  notes: [{ beat: 0, seconds: 0, text: 'Intro' }, { beat: 90, seconds: 45, text: 'Mid' }],
  layerSpans: [
    [0, 300, 0], // whole track
    [60, 120, 1], // section 2, muted
    [100, 130, 2], // sections 2 and 3, disabled
  ],
}

const byBeat = (list) => Object.fromEntries(list.rows.map((r) => [r.beat, r]))

describe('buildSectionList', () => {
  it('merges section starts, notes and cues by beat', () => {
    const list = buildSectionList(snapshot)
    expect(list.rows.map((r) => r.beat)).toEqual([0, 60, 90, 120, 150, 180, 240])
    const rows = byBeat(list)
    expect(rows[0].current).toBe('Intro')
    expect(rows[0].cue.current).toBe('1')
    // A cue a float step away from the section start lands on the section row.
    expect(rows[60].cue.current).toBe('2')
    expect(rows[60].cue.writeBeat).toBe(60.0000001)
    expect(rows[90].atSectionStart).toBe(false)
    expect(rows[90].cue.editable).toBe(false)
    expect(rows[150].cue.editable).toBe(true)
    expect(rows[150].section).toBe(3)
  })

  it('reports a missing track', () => {
    expect(buildSectionList({ track: null }).errors).toEqual(['Track not found in Designer'])
    expect(buildSectionList(null).rows).toEqual([])
  })

  it('applies the draft: new, change, remove, conflict and duplicates', () => {
    const draft = {
      120: { beat: 120, seconds: 60, cue: { text: '3', original: '' } },
      0: { beat: 0, seconds: 0, note: { text: 'Intro 2', original: 'Intro' }, cue: { text: '', original: '1' } },
      90: { beat: 90, seconds: 45, note: { text: 'X', original: 'old' } },
      180: { beat: 180, seconds: 90, cue: { text: '2', original: '' } },
    }
    const list = buildSectionList(snapshot, draft)
    const rows = byBeat(list)
    expect(rows[120].cue.action).toBe('new')
    expect(rows[0].cue.action).toBe('remove')
    expect(rows[0].action).toBe('change')
    expect(rows[90].action).toBe('conflict')
    expect(rows[180].cue.duplicate).toBe(true)
    expect(rows[120].cue.duplicate).toBe(false)

    const counts = summarize(list)
    expect(counts.toWrite).toBe(4)
    expect(counts.duplicateCues).toBe(1)
    expect(counts.note.conflict).toBe(1)
    expect(buildCueOps(list)).toEqual([{ beat: 0, text: '' }, { beat: 120, text: '3' }, { beat: 180, text: '2' }])
    expect(buildNoteOps(list)).toEqual([{ beat: 0, text: 'Intro 2' }])
  })

  it('flags a cue that cannot be written', () => {
    const draft = { 120: { beat: 120, seconds: 60, cue: { text: '1.2.3.4', original: '' } } }
    const list = buildSectionList(snapshot, draft)
    expect(byBeat(list)[120].cue.invalid).toBe(true)
    expect(summarize(list).invalidCues).toBe(1)
  })

  it('drops an empty draft slot off a section start', () => {
    const draft = { 95: { beat: 95, seconds: 47.5, note: { text: '', original: '' } } }
    expect(buildSectionList(snapshot, draft).rows.some((r) => r.beat === 95)).toBe(false)
  })
})

describe('settledParts', () => {
  it('returns the draft parts Designer already has', () => {
    const draft = {
      0: { beat: 0, seconds: 0, note: { text: 'Intro 2', original: 'Intro' }, cue: { text: '', original: '1' } },
      120: { beat: 120, seconds: 60, cue: { text: '3', original: '' } },
      90: { beat: 90, seconds: 45, note: { text: 'X', original: 'old' } },
    }
    const after = {
      ...snapshot,
      cues: [{ beat: 60.0000001, text: '2' }, { beat: 120, text: '3' }, { beat: 150, text: '9' }],
      notes: [{ beat: 0, seconds: 0, text: 'Intro 2' }, { beat: 90, seconds: 45, text: 'Mid' }],
    }
    const settled = settledParts(buildSectionList(after, draft), draft).map((s) => `${s.key}:${s.part}`)
    expect(settled.sort()).toEqual(['0:cue', '0:note', '120:cue'])
  })
})

describe('buildCueFill', () => {
  const rows = buildSectionList(snapshot).rows
  const selected = rows.filter((r) => r.beat >= 90) // 90 (no cue slot), 120, 150 (cue 9), 180, 240

  it('continues after the last cue and keeps existing cues as a new base', () => {
    const fill = buildCueFill(selected, rows, { ...DEFAULT_CUE_FILL })
    expect(fill.previous.text).toBe('2')
    expect(fill.items.map((i) => [i.row.beat, i.text])).toEqual([[120, '3'], [180, '10'], [240, '11']])
  })

  it('overwrites at a deeper level', () => {
    const fill = buildCueFill(selected, rows, { ...DEFAULT_CUE_FILL, existing: 'overwrite', level: 2 })
    expect(fill.items.map((i) => i.text)).toEqual(['2.1', '2.2', '2.3', '2.4'])
  })

  it('starts from a number on every other row', () => {
    const fill = buildCueFill(selected, rows, { ...DEFAULT_CUE_FILL, numberMode: 'manual', startNumber: '5', every: 2, existing: 'overwrite' })
    expect(fill.items.map((i) => [i.row.beat, i.text])).toEqual([[120, '5'], [180, '6']])
  })

  it('uses the first number when no cue comes before', () => {
    const fill = buildCueFill(rows.slice(0, 1), rows, { ...DEFAULT_CUE_FILL, existing: 'overwrite' })
    expect(fill.startFromNumber).toBe(true)
    expect(fill.items.map((i) => i.text)).toEqual(['1'])
  })

  it('reports errors', () => {
    expect(buildCueFill(selected, rows, { ...DEFAULT_CUE_FILL, step: 0 }).errors).toContain('Count by must be 1 or more')
    expect(buildCueFill([rows[2]], rows, { ...DEFAULT_CUE_FILL }).errors).toEqual(['No selected row can hold a cue'])
    const manual = { ...DEFAULT_CUE_FILL, numberMode: 'manual', startNumber: 'x' }
    expect(buildCueFill(selected, rows, manual).errors).toEqual(['First number format: X, X.Y or X.Y.Z'])
  })
})

describe('buildFill', () => {
  it('uses the cue the row shows, draft included, and skips rows without one', () => {
    const draft = { 120: { beat: 120, seconds: 60, cue: { text: '3', original: '' } } }
    const rows = buildSectionList(snapshot, draft).rows
    const fill = buildFill(rows, { ...DEFAULT_FILL, template: 'GO {cue}' })
    expect(fill.map((f) => [f.row.beat, f.text])).toEqual([[0, 'GO 1'], [60, 'GO 2'], [120, 'GO 3'], [150, 'GO 9']])
  })

  it('numbers with a padded counter and the section number', () => {
    const rows = buildSectionList(snapshot).rows.filter((r) => r.atSectionStart)
    const fill = buildFill(rows, { ...DEFAULT_FILL, template: '{s}-{n}', start: 1, step: 2, digits: 2 })
    expect(fill.map((f) => f.text)).toEqual(['1-01', '2-03', '3-05', '4-07', '5-09'])
  })

  it('skips rows with a note when Skip is on', () => {
    const rows = buildSectionList(snapshot).rows
    const fill = buildFill(rows, { ...DEFAULT_FILL, existing: 'skip' })
    expect(fill.some((f) => f.row.beat === 0 || f.row.beat === 90)).toBe(false)
  })

  it('fills {media} and skips rows without media; the counter has no gaps', () => {
    const rows = buildSectionList(snapshot).rows.filter((r) => r.atSectionStart)
    const media = { 0: 'intro.mov', 120: '  loop\n.mov ', 240: null }
    const fill = buildFill(rows, { ...DEFAULT_FILL, template: '{n} {media}' }, (row) => media[row.key])
    expect(fill.map((f) => [f.row.beat, f.text])).toEqual([[0, '1 intro.mov'], [120, '2 loop .mov']])
  })

  it('ignores media when the template has no {media}', () => {
    const rows = buildSectionList(snapshot).rows.filter((r) => r.atSectionStart)
    expect(buildFill(rows, { ...DEFAULT_FILL, template: 'S{s}' }, () => '')).toHaveLength(5)
  })
})

describe('paste list', () => {
  const rows = buildSectionList(snapshot).rows // 0 Intro, 60, 90 Mid, 120, 150, 180, 240

  it('parses spreadsheet text: CRLF, tabs, trailing empty lines', () => {
    expect(parseList('Opening\r\nAct 1\tLoud\r\n\r\nFinale\r\n\r\n')).toEqual(['Opening', 'Act 1 Loud', '', 'Finale'])
    expect(parseList('')).toEqual([])
  })

  it('maps line i to row i, keeps rows for empty or equal lines, counts the mismatch', () => {
    const plan = buildPasteFill(rows.slice(0, 4), 'Intro\n\nNew mid\nFour\nFive')
    expect(plan.items.map((i) => [i.row.beat, i.text])).toEqual([[90, 'New mid'], [120, 'Four']])
    expect(plan).toMatchObject({ lines: 5, extra: 1, short: 0 })
    expect(buildPasteFill(rows, 'One\nTwo')).toMatchObject({ lines: 2, extra: 0, short: 5 })
    expect(buildPasteFill(rows, '')).toMatchObject({ items: [], short: 0 })
  })
})

describe('quick filters', () => {
  it('No note and No cue look at Designer; Changed at the draft; all combine with AND', () => {
    const draft = { 120: { beat: 120, seconds: 60, note: { text: 'New', original: '' } } }
    const rows = buildSectionList(snapshot, draft).rows
    const beats = (active) => rows.filter((r) => matchesQuick(r, active)).map((r) => r.beat)
    // 120 has a note only in the draft: still "No note" until Apply.
    expect(beats(['noNote'])).toEqual([60, 120, 150, 180, 240])
    expect(beats(['noCue'])).toEqual([120, 180, 240])
    expect(beats(['changed'])).toEqual([120])
    expect(beats(['noNote', 'noCue', 'changed'])).toEqual([120])
    expect(beats([])).toHaveLength(rows.length)
  })
})

describe('buildReplace', () => {
  it('replaces literally and ignores case', () => {
    const rows = buildSectionList(snapshot).rows
    expect(buildReplace(rows, 'intro', 'Opening').map((r) => r.text)).toEqual(['Opening'])
    expect(buildReplace(rows, '(', 'x')).toEqual([])
  })
})

describe('layers', () => {
  const rows = buildSectionList(snapshot).rows

  it('counts layer spans per section with mute and disabled', () => {
    expect(countLayers(snapshot.layerSpans, sectionRange(snapshot, rows[1]))).toEqual({ total: 3, muted: 1, disabled: 1 })
    expect(countLayers(snapshot.layerSpans, sectionRange(snapshot, rows[3]))).toEqual({ total: 2, muted: 0, disabled: 1 })
    expect(sectionRange(snapshot, rows[2])).toBeNull() // a note row off a section start
    expect(sectionRange(snapshot, rows.at(-1))).toEqual({ startBeat: 240, endBeat: 300 })
  })

  it('describes counts, module names and bars', () => {
    expect(layerSummary({ total: 1, muted: 0, disabled: 0 })).toBe('1 layer')
    expect(layerSummary({ total: 4, muted: 2, disabled: 1 })).toBe('4 layers, 2 muted, 1 disabled')
    expect(moduleLabel('VideoModule')).toBe('VIDEO')
    expect(moduleLabel('')).toBe('?')
    expect(layerBar({ tStart: 30, tEnd: 90 }, { startBeat: 60, endBeat: 120 })).toEqual({ left: 0, width: 50, before: true, after: false })
  })
})

describe('normalize', () => {
  it('keeps notes on one line and cues without spaces', () => {
    expect(normalizeNote('  a\r\n  b \n')).toBe('a b')
    expect(normalizeCue(' 1. 2 ')).toBe('1.2')
  })
})
