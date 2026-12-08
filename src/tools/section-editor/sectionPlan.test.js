import { describe, expect, it } from 'vitest'
import {
  buildSectionList, buildNoteOps, buildCueOps, summarize, settledParts, buildFill, buildCueFill, buildReplace,
  sectionRange, countLayers, layerSummary, layerBar, moduleLabel, normalizeNote, normalizeCue,
  DEFAULT_FILL, DEFAULT_CUE_FILL, matchesQuick, parseList, buildPasteFill,
  trackViews, rowId, buildTrackGroups, totalCounts, changesText, groupMeta, findUndo, dropTracks, buildCueFillTracks,
  sectionRanges,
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

  it('gives each section start its length in seconds', () => {
    const rows = byBeat(buildSectionList(snapshot))
    // Middle section: up to the next one.
    expect(rows[60].durationSeconds).toBe(30)
    // The last section runs to the end of the track.
    expect(rows[240].durationSeconds).toBe(30)
    // Not a section start.
    expect(rows[90].durationSeconds).toBeNull()
    expect(rows[150].durationSeconds).toBeNull()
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

describe('several tracks', () => {
  // Act 1 is the track above; Encore has two sections on the same beats 0 and 60, and cue 1 on 0.
  const act = { ...snapshot, track: { ...snapshot.track, path: 'objects/track/act.apx', name: 'Act 1' } }
  const encore = {
    track: { path: 'objects/track/encore.apx', name: 'Encore', lengthBeats: 120, lengthSeconds: 60 },
    sections: [0, 60].map((beat) => ({ beat, seconds: beat / 2 })),
    cues: [{ beat: 0, text: '1' }],
    notes: [],
    layerSpans: [],
  }
  const all = { trackSnapshots: [act, encore] }
  const A = act.track.path
  const E = encore.track.path

  it('shows every track of an All tracks snapshot, else the one track', () => {
    expect(trackViews(all)).toEqual([act, encore])
    expect(trackViews(snapshot)).toEqual([snapshot])
    expect(trackViews(null)).toEqual([])
  })

  it('groups rows per track in order, with ids unique across tracks', () => {
    const groups = buildTrackGroups(all)
    expect(groups.map((g) => [g.path, g.name])).toEqual([[A, 'Act 1'], [E, 'Encore']])
    const rows = groups.flatMap((g) => g.list.rows)
    // Both tracks have rows on beats 0 and 60: same keys, different ids.
    expect(rows.filter((r) => r.key === '0').map((r) => r.id)).toEqual([rowId(A, '0'), rowId(E, '0')])
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(groups[1].list.rows.every((r) => r.track === E)).toBe(true)
  })

  it('applies each track its own draft and adds up the counts', () => {
    const drafts = {
      [A]: { 120: { beat: 120, seconds: 60, cue: { text: '3', original: '' } }, 0: { beat: 0, seconds: 0, note: { text: 'X', original: 'Intro' } } },
      [E]: { 60: { beat: 60, seconds: 30, cue: { text: '1', original: '' } } },
    }
    const groups = buildTrackGroups(all, (path) => drafts[path] ?? {})
    const enc = byBeat(groups[1].list)
    expect(enc[60].cue.action).toBe('new')
    // Cue 1 is also on Encore beat 0: a duplicate there, not against Act 1.
    expect(enc[60].cue.duplicate).toBe(true)
    expect(byBeat(groups[0].list)[120].cue.duplicate).toBe(false)

    const total = totalCounts(groups)
    expect(total.toWrite).toBe(3)
    expect(total.cue.create).toBe(2)
    expect(total.note.change).toBe(1)
    expect(total.cues).toBe(4)
    expect(total.duplicateCues).toBe(1)
    expect(total.changed).toEqual([{ path: A, name: 'Act 1', changes: 2 }, { path: E, name: 'Encore', changes: 1 }])
    expect(changesText(total.changed)).toBe('3 changes on 2 tracks: Act 1 (2), Encore (1)')
    expect(changesText([{ name: 'Act 1', changes: 1 }])).toBe('1 change on 1 track: Act 1 (1)')
  })

  it('numbers cues per track or through all tracks', () => {
    const groups = buildTrackGroups(all)
    const rows = groups.flatMap((g) => g.list.rows)
    const selected = rows.filter((r) => (r.track === A && (r.beat === 120 || r.beat === 180)) || (r.track === E && r.beat === 60))
    const texts = (plan) => plan.items.map((i) => `${i.row.track === A ? 'A' : 'E'}${i.row.beat}:${i.text}`)

    const perTrack = buildCueFillTracks(selected, rows, { ...DEFAULT_CUE_FILL })
    expect(texts(perTrack)).toEqual(['A120:3', 'A180:4', 'E60:2'])
    expect(perTrack.groups.map((g) => [g.track, g.items.length, g.previous?.text])).toEqual([[A, 2, '2'], [E, 1, '1']])

    const through = buildCueFillTracks(selected, rows, { ...DEFAULT_CUE_FILL, across: 'all' })
    expect(texts(through)).toEqual(['A120:3', 'A180:4', 'E60:5'])
    expect(through.groups.map((g) => [g.track, g.items.length, g.previous?.text ?? null])).toEqual([[A, 2, '2'], [E, 1, null]])

    const manual = buildCueFillTracks(selected, rows, { ...DEFAULT_CUE_FILL, numberMode: 'manual', startNumber: '5' })
    expect(texts(manual)).toEqual(['A120:5', 'A180:6', 'E60:5'])
    expect(manual.startFromNumber).toBe(true)
  })

  it('passes over a track whose selected rows cannot hold a cue, and names the track in errors', () => {
    const rows = buildTrackGroups(all).flatMap((g) => g.list.rows)
    const noteOnly = rows.find((r) => r.track === A && r.beat === 90)
    const enc60 = rows.find((r) => r.track === E && r.beat === 60)
    expect(buildCueFillTracks([noteOnly, enc60], rows, { ...DEFAULT_CUE_FILL }).items.map((i) => i.text)).toEqual(['2'])
    expect(buildCueFillTracks([noteOnly], rows, { ...DEFAULT_CUE_FILL }).errors).toEqual(['No selected row can hold a cue'])
    const bad = buildCueFillTracks([rows[3], enc60], rows, { ...DEFAULT_CUE_FILL, step: 0 }, (t) => (t === A ? 'Act 1' : 'Encore'))
    expect(bad.errors[0]).toBe('Act 1: Count by must be 1 or more')
  })

  it('describes a track group', () => {
    expect(groupMeta(act)).toEqual({ long: '5 sections, 3 cues, 2 notes', short: '5 sec' })
    expect(groupMeta({ sections: [{ beat: 0 }], cues: [], notes: [] })).toEqual({ long: '1 section', short: '1 sec' })
    expect(groupMeta({ sections: [], cues: [], notes: [] })).toEqual({ long: 'empty', short: 'empty' })
  })

  it('gives the section ranges with their row keys', () => {
    expect(sectionRanges(encore)).toEqual([{ key: '0', startBeat: 0, endBeat: 60 }, { key: '60', startBeat: 60, endBeat: 120 }])
  })

  it('undoes the latest step of the shown tracks, blocked when it changed a hidden track', () => {
    const history = [
      { label: 'Edit A', drafts: { [A]: {} } },
      { label: 'Fill both', drafts: { [A]: {}, [E]: {} } },
      { label: 'Edit E', drafts: { [E]: {} } },
    ]
    expect(findUndo(history, [A, E])).toEqual({ index: 2, label: 'Edit E', blocked: false })
    expect(findUndo(history, [A])).toEqual({ index: 1, label: 'Fill both', blocked: true })
    expect(findUndo(history.slice(0, 1), [A])).toEqual({ index: 0, label: 'Edit A', blocked: false })
    expect(findUndo(history, ['objects/track/other.apx'])).toBeNull()
  })

  it('takes tracks out of the undo steps and drops the steps left empty', () => {
    const G = 'objects/track/gone.apx'
    const history = [
      { label: 'Edit A', drafts: { [A]: { 0: 1 } } },
      { label: 'Fill A and gone', drafts: { [A]: { 0: 2 }, [G]: {} } },
      { label: 'Edit gone', drafts: { [G]: {} } },
    ]
    // A track deleted in Designer no longer blocks the step: it undoes on A alone.
    expect(findUndo(history, [A])).toEqual({ index: 1, label: 'Fill A and gone', blocked: true })
    const pruned = dropTracks(history, (p) => p === G)
    expect(pruned).toEqual([history[0], { label: 'Fill A and gone', drafts: { [A]: { 0: 2 } } }])
    expect(findUndo(pruned, [A])).toEqual({ index: 1, label: 'Fill A and gone', blocked: false })
    expect(history[1].drafts[G]).toEqual({})

    // After Apply wrote A only: E keeps its part of a step over both tracks.
    const both = [{ label: 'Fill both', drafts: { [A]: {}, [E]: { 60: 1 } } }, { label: 'Edit A', drafts: { [A]: {} } }]
    expect(dropTracks(both, (p) => p === A)).toEqual([{ label: 'Fill both', drafts: { [E]: { 60: 1 } } }])
  })

  it('lists in the cue fill only the tracks with a row that can hold a cue, in both modes', () => {
    const rows = buildTrackGroups(all).flatMap((g) => g.list.rows)
    const noteOnly = rows.find((r) => r.track === A && r.beat === 90)
    const enc60 = rows.find((r) => r.track === E && r.beat === 60)
    const enc0 = rows.find((r) => r.track === E && r.beat === 0)
    for (const across of ['track', 'all']) {
      const plan = buildCueFillTracks([noteOnly, enc0, enc60], rows, { ...DEFAULT_CUE_FILL, across })
      expect(plan.groups.map((g) => g.track)).toEqual([E])
      expect(plan.items.map((i) => i.text)).toEqual(['2'])
    }
  })
})

describe('normalize', () => {
  it('keeps notes on one line and cues without spaces', () => {
    expect(normalizeNote('  a\r\n  b \n')).toBe('a b')
    expect(normalizeCue(' 1. 2 ')).toBe('1.2')
  })
})
