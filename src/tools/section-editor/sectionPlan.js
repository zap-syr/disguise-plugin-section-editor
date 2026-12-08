import { sectionIndexAt, BEAT_EPS as EPS } from '../../utils/sections.js'
import { parseCue, formatCue, incrementCue, isValidCue, CUE_MAX_LENGTH } from './cueNumbers.js'

// Per-row edits, keyed by String(beat):
//   draft[key] = { beat, seconds, note?: { text, original }, cue?: { text, original } }
// original is the Designer text when the edit started ('' when there was none); it detects values
// changed in Designer while the edit was pending. An empty text removes the note / cue.
export const NO_DRAFT = Object.freeze({})

// Designer notes are single-line: line breaks become spaces, outer spaces are dropped.
export function normalizeNote(text) {
  return String(text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim()
}

export function normalizeCue(text) {
  return String(text ?? '').replace(/\s+/g, '')
}

// One part (note or cue) of a row, with the draft applied. Actions:
//   'keep'     unchanged (or an edit that ends up equal to the Designer text)
//   'empty'    nothing in Designer, nothing typed
//   'new'      to create
//   'change'   to rewrite
//   'remove'   to delete
//   'conflict' changed in Designer after the edit started: not written
function buildPart(current, edit) {
  const part = { current, text: current ?? '', action: current === null ? 'empty' : 'keep', edited: false }
  if (!edit) return part
  part.text = edit.text
  part.edited = edit.text !== (current ?? '')
  if (!part.edited) return part
  if ((current ?? '') !== edit.original) part.action = 'conflict'
  else if (current === null) part.action = 'new'
  else part.action = edit.text ? 'change' : 'remove'
  return part
}

export function isWritten(part) {
  return part.action === 'new' || part.action === 'change' || part.action === 'remove'
}

// The cue a row ends up with once the draft is applied ('' = none). A conflict keeps the Designer value.
export function shownCue(row) {
  const c = row.cue
  if (c.action === 'remove') return ''
  if (c.action === 'conflict') return c.current ?? ''
  return c.text
}

// Every section start, note and cue tag of the track, merged by beat and sorted, with the draft
// applied. Pure function: same inputs give the same list.
// Note fields stay flat on the row (current, text, action, edited); the cue is in row.cue.
export function buildSectionList(snapshot, draft = NO_DRAFT) {
  const list = { rows: [], errors: [] }
  if (!snapshot) return list
  if (!snapshot.track) {
    list.errors.push('Track not found in Designer')
    return list
  }

  const { sections } = snapshot
  const items = new Map()
  // Notes and cues read from Designer can differ from a section start by float noise: merge by EPS.
  const slot = (beat, seconds) => {
    const exact = items.get(String(beat))
    if (exact) return exact
    for (const item of items.values()) if (Math.abs(item.beat - beat) < EPS) return item
    const item = { key: String(beat), beat, seconds, note: null, cue: null }
    items.set(item.key, item)
    return item
  }
  for (const s of sections) slot(s.beat, s.seconds)
  // The exact beats read from Designer are kept for writing: noteAtBeat() / tagAtBeat() match exactly.
  for (const n of snapshot.notes ?? []) {
    const item = slot(n.beat, n.seconds)
    item.note = n.text
    item.noteBeat = n.beat
  }
  for (const c of snapshot.cues ?? []) {
    const item = slot(c.beat, null)
    item.cue = c.text
    item.cueBeat = c.beat
    if (item.seconds == null) item.seconds = beatToSeconds(snapshot, c.beat)
  }
  for (const [key, d] of Object.entries(draft)) {
    if (!items.has(key)) items.set(key, { key, beat: d.beat, seconds: d.seconds, note: null, cue: null })
  }

  for (const item of items.values()) {
    const d = draft[item.key]
    const startIndex = sections.findIndex((s) => Math.abs(s.beat - item.beat) < EPS)
    const atSectionStart = startIndex >= 0
    const note = buildPart(item.note, d?.note)
    const cue = buildPart(item.cue, d?.cue)
    note.writeBeat = item.noteBeat ?? item.beat
    cue.writeBeat = item.cueBeat ?? item.beat
    // Cues belong on section starts; a cue found elsewhere is still shown and editable.
    cue.editable = atSectionStart || item.cue !== null || !!d?.cue
    cue.invalid = false
    cue.duplicate = false
    // A slot off a section start with nothing left in it is not shown.
    if (!atSectionStart && note.action === 'empty' && cue.action === 'empty') continue
    list.rows.push({
      key: item.key,
      beat: item.beat,
      seconds: item.seconds,
      section: sections.length ? sectionIndexAt(sections, item.beat) + 1 : null,
      atSectionStart,
      // Length of the section: up to the next one, the last runs to the end of the track.
      durationSeconds: atSectionStart ? sectionDuration(snapshot, startIndex) : null,
      ...note,
      cue,
    })
  }
  list.rows.sort((a, b) => a.beat - b.beat)

  // Cue checks on the values to write: format and the same number twice on the track.
  const used = new Map()
  for (const row of list.rows) {
    const text = shownCue(row)
    if (text) used.set(text, (used.get(text) ?? 0) + 1)
  }
  for (const row of list.rows) {
    const c = row.cue
    if (c.action !== 'new' && c.action !== 'change') continue
    c.invalid = !isValidCue(c.text)
    c.duplicate = used.get(c.text) > 1
  }
  return list
}

// Seconds from section i to the next section (or the end of the track), never negative.
function sectionDuration(snapshot, i) {
  const { sections, track } = snapshot
  const end = sections[i + 1]?.seconds ?? track.lengthSeconds
  return Math.max(0, end - sections[i].seconds) || 0
}

// Seconds of a beat that is not a section start, through the nearest section (cues read from
// Designer come without seconds).
export function beatToSeconds(snapshot, beat) {
  const { sections, track } = snapshot
  if (!sections.length) return 0
  const i = sectionIndexAt(sections, beat)
  const next = sections[i + 1] ?? { beat: track.lengthBeats, seconds: track.lengthSeconds }
  const span = next.beat - sections[i].beat
  const ratio = span > 0 ? (beat - sections[i].beat) / span : 0
  return sections[i].seconds + ratio * (next.seconds - sections[i].seconds)
}

// Operations for the write service: an empty text removes the note / cue.
export function buildNoteOps(list) {
  return list.rows.filter(isWritten).map((r) => ({ beat: r.writeBeat, text: r.action === 'remove' ? '' : r.text }))
}
export function buildCueOps(list) {
  return list.rows.filter((r) => isWritten(r.cue)).map((r) => ({ beat: r.cue.writeBeat, text: r.cue.action === 'remove' ? '' : r.cue.text }))
}

export function summarize(list) {
  const count = (get, action) => list.rows.filter((r) => get(r).action === action).length
  const part = (get) => ({
    create: count(get, 'new'),
    change: count(get, 'change'),
    remove: count(get, 'remove'),
    conflict: count(get, 'conflict'),
  })
  const note = part((r) => r)
  const cue = part((r) => r.cue)
  return {
    notes: list.rows.filter((r) => r.current !== null).length,
    cues: list.rows.filter((r) => r.cue.current !== null).length,
    note,
    cue,
    invalidCues: list.rows.filter((r) => r.cue.invalid).length,
    duplicateCues: list.rows.filter((r) => r.cue.duplicate).length,
    toWrite: note.create + note.change + note.remove + cue.create + cue.change + cue.remove,
  }
}

// Draft parts with nothing left to do: Designer already has the typed text (after Apply, or an
// edit reverted by hand). Conflicts stay until the user resolves them. Returns [{ key, part }].
export function settledParts(list, draft) {
  const rows = new Map(list.rows.map((r) => [r.key, r]))
  const settled = []
  for (const [key, d] of Object.entries(draft)) {
    const row = rows.get(key)
    if (d.note && (!row || row.text === (row.current ?? ''))) settled.push({ key, part: 'note' })
    if (d.cue && (!row || row.cue.text === (row.cue.current ?? ''))) settled.push({ key, part: 'cue' })
  }
  return settled
}

// --- Several tracks: the All tracks mode shows one group of rows per track ---

// The tracks a snapshot shows, each shaped like a one-track snapshot: every track of an All tracks
// snapshot (trackSnapshots, in name order), else the snapshot itself.
export function trackViews(snapshot) {
  if (!snapshot) return []
  return snapshot.trackSnapshots ?? [snapshot]
}

// Row id, unique across tracks: row.key (String(beat)) is only unique within its track and stays the
// draft key there.
export const rowId = (path, key) => `${path}\n${key}`

// One group per shown track, in table order: { path, name, snapshot, list, counts }. Each track's
// rows are built with its own draft (draftOf(path)) and carry track (the path) and id (rowId).
export function buildTrackGroups(snapshot, draftOf = () => NO_DRAFT) {
  return trackViews(snapshot).map((view) => {
    const path = view.track?.path ?? ''
    const list = buildSectionList(view, draftOf(path))
    for (const row of list.rows) {
      row.track = path
      row.id = rowId(path, row.key)
    }
    return { path, name: view.track?.name ?? '', snapshot: view, list, counts: summarize(list) }
  })
}

// Edits of a track not written yet: the parts to write and the conflicts.
export const changeCount = (counts) => counts.toWrite + counts.note.conflict + counts.cue.conflict

// summarize() added up over groups, plus changed: [{ path, name, changes }] for the tracks with changes.
export function totalCounts(groups) {
  const part = () => ({ create: 0, change: 0, remove: 0, conflict: 0 })
  const total = { notes: 0, cues: 0, note: part(), cue: part(), invalidCues: 0, duplicateCues: 0, toWrite: 0, changed: [] }
  for (const g of groups) {
    const c = g.counts
    for (const k of ['notes', 'cues', 'invalidCues', 'duplicateCues', 'toWrite']) total[k] += c[k]
    for (const p of ['note', 'cue']) for (const k of Object.keys(total[p])) total[p][k] += c[p][k]
    const changes = changeCount(c)
    if (changes) total.changed.push({ path: g.path, name: g.name, changes })
  }
  return total
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// "5 changes on 2 tracks: Act 1 (3), Encore (2)" from totalCounts().changed.
export function changesText(changed) {
  const n = changed.reduce((sum, t) => sum + t.changes, 0)
  return `${plural(n, 'change')} on ${plural(changed.length, 'track')}: ${changed.map((t) => `${t.name} (${t.changes})`).join(', ')}`
}

// Meta of a track group header, from what Designer has: "5 sections, 3 cues, 2 notes" (parts with
// none left out) or "empty"; short: "5 sec" for a narrow window.
export function groupMeta(snapshot) {
  const counts = [[snapshot.sections.length, 'section'], [snapshot.cues.length, 'cue'], [snapshot.notes.length, 'note']]
  const parts = counts.filter(([n]) => n).map(([n, word]) => plural(n, word))
  if (!parts.length) return { long: 'empty', short: 'empty' }
  return { long: parts.join(', '), short: `${snapshot.sections.length} sec` }
}

// Undo: history is [{ label, drafts: { [path]: draft before the step } }], oldest first. The step
// to undo is the latest one that touched a shown track; it is blocked when it also touched a track
// that is not shown (a bulk edit over several tracks is undone where they are all shown).
// Returns { index, label, blocked } or null.
export function findUndo(history, shownPaths) {
  const shown = new Set(shownPaths)
  for (let i = history.length - 1; i >= 0; i--) {
    const tracks = Object.keys(history[i].drafts)
    if (!tracks.some((p) => shown.has(p))) continue
    return { index: i, label: history[i].label, blocked: !tracks.every((p) => shown.has(p)) }
  }
  return null
}

// History without the drafts of the tracks drop(path) picks (written by Apply, or gone from the
// project); a step left with no track is dropped. The steps are copies, history is not changed.
export function dropTracks(history, drop) {
  const result = []
  for (const step of history) {
    const drafts = Object.fromEntries(Object.entries(step.drafts).filter(([path]) => !drop(path)))
    if (Object.keys(drafts).length) result.push({ ...step, drafts })
  }
  return result
}

// --- Quick filters: show the gaps to fill, or the rows edited in the draft ---
// No note / No cue look at Designer, not at the draft: a row filled in the draft stays shown (and
// selected) until Apply. No cue only counts rows that can hold a cue (section starts).

export const QUICK_FILTERS = [
  { id: 'noNote', label: 'No note', title: 'Rows without a note in Designer', test: (r) => !r.current },
  { id: 'noCue', label: 'No cue', title: 'Section starts without a cue in Designer', test: (r) => r.cue.editable && !r.cue.current },
  { id: 'changed', label: 'Changed', title: 'Rows with edits not applied yet', test: (r) => !!(r.edited || r.cue.edited) },
]

// active: ids of the quick filters that are on; a row must pass all of them.
export function matchesQuick(row, active) {
  return QUICK_FILTERS.every((f) => !active.includes(f.id) || f.test(row))
}

// --- Fill the notes of the selected rows from a template ---

export const DEFAULT_FILL = {
  mode: 'template', // 'template' | 'paste'
  template: 'Panel {n}',
  start: 1,
  step: 1,
  digits: 1,
  existing: 'overwrite', // 'overwrite' | 'skip'
}

// --- Paste list: one pasted line per selected row, in order (a running order copied from a
// spreadsheet) ---

// Lines of pasted text. Cells of a multi-column copy (tab separated) are joined with a space; the
// empty lines a spreadsheet adds at the end are dropped, the ones in between are kept.
export function parseList(text) {
  const lines = String(text ?? '')
    .split(/\r\n|\r|\n/)
    .map((line) => normalizeNote(line.replace(/\t+/g, ' ')))
  while (lines.length && !lines.at(-1)) lines.pop()
  return lines
}

// Line i goes to row i (rows in beat order). An empty line leaves its row as it is but still takes
// its place, so the list stays aligned with the rows. Returns { items: [{ row, text }] for the rows
// to change, lines, extra (lines without a row), short (rows without a line) }.
export function buildPasteFill(rows, text) {
  const lines = parseList(text)
  const items = []
  rows.forEach((row, i) => {
    const line = lines[i]
    const shown = row.action === 'remove' ? '' : row.text
    if (line && line !== shown) items.push({ row, text: line })
  })
  return {
    items,
    lines: lines.length,
    extra: Math.max(0, lines.length - rows.length),
    short: lines.length ? Math.max(0, rows.length - lines.length) : 0,
  }
}

export const FILL_TOKENS = [
  { token: '{n}', title: 'Counter: Start, Step, Digits' },
  { token: '{s}', title: 'Section number' },
  { token: '{cue}', title: 'CUE tag of the row; rows without a cue are skipped' },
  { token: '{text}', title: 'Current note text; rows without a note are skipped' },
  { token: '{media}', title: 'Media of the top playing layer of the section; rows without media are skipped' },
]

export const usesMedia = (settings) => settings.template.includes('{media}')

export function fillErrors(settings) {
  const errors = []
  if (!normalizeNote(settings.template)) errors.push('Template is empty')
  if (!Number.isInteger(settings.start)) errors.push('Start must be a whole number')
  if (!Number.isInteger(settings.step)) errors.push('Step must be a whole number')
  if (!(settings.digits >= 1 && settings.digits <= 6)) errors.push('Digits: 1 to 6')
  return errors
}

// Texts for the given rows (in beat order). Skipped rows do not take a number, so the counter has
// no gaps. A row is skipped when a {cue} / {text} / {media} it uses is empty: "GO {cue}" without a
// tag would leave a bare "GO". {cue} is the cue the row shows, draft included. mediaOf(row) gives
// the media of the row's section (read from Designer by the caller), empty when there is none.
// Returns [{ row, text }] for the rows to change.
export function buildFill(rows, settings, mediaOf = () => '') {
  if (fillErrors(settings).length) return []
  const usesCue = settings.template.includes('{cue}')
  const usesText = settings.template.includes('{text}')
  const withMedia = usesMedia(settings)
  const result = []
  let n = settings.start
  for (const row of rows) {
    const shown = row.action === 'remove' ? '' : row.text
    const cue = shownCue(row)
    const media = withMedia ? normalizeNote(mediaOf(row) ?? '') : ''
    if (settings.existing === 'skip' && shown) continue
    if ((usesCue && !cue) || (usesText && !shown) || (withMedia && !media)) continue
    const counter = String(Math.abs(n)).padStart(settings.digits, '0')
    const text = normalizeNote(
      settings.template.replace(/\{(n|s|cue|text|media)\}/g, (_, token) => {
        if (token === 'n') return (n < 0 ? '-' : '') + counter
        if (token === 's') return row.section ?? ''
        if (token === 'cue') return cue
        if (token === 'media') return media
        return shown
      }),
    )
    if (!text) continue
    result.push({ row, text })
    n += settings.step
  }
  return result
}

// --- Fill the cues of the selected rows with numbers ---

export const DEFAULT_CUE_FILL = {
  numberMode: 'continue', // 'continue' | 'manual'
  startNumber: '1',
  step: 1,
  every: 1,
  level: 1,
  existing: 'keep', // 'keep' | 'overwrite'
  across: 'track', // 'track' | 'all': a selection on several tracks, see buildCueFillTracks
}

// Numbers for the selected rows (in table order). Only rows that can hold a cue take part; "every"
// picks every Nth of them. Continue starts after the last cue shown before the first picked row, on
// that row's track (allRows may hold several tracks); with Keep, a kept numeric cue becomes the base
// for the next number (in Continue mode).
// Returns { items: [{ row, text }], errors, previous: { text, beat } | null, startFromNumber }.
export function buildCueFill(selected, allRows, settings) {
  const result = { items: [], errors: [], previous: null, startFromNumber: false }
  const every = Math.trunc(settings.every)
  const step = Math.trunc(settings.step)
  if (!(every >= 1)) result.errors.push('Tag every must be 1 or more')
  if (!(step >= 1)) result.errors.push('Count by must be 1 or more')

  const targets = selected.filter((r) => r.cue.editable).filter((_, k) => k % Math.max(1, every) === 0)
  if (!targets.length) {
    result.errors.push('No selected row can hold a cue')
    return result
  }

  const { beat: first, track } = targets[0]
  const before = allRows.filter((r) => r.track === track && r.beat < first - EPS && shownCue(r))
  if (before.length) {
    const last = before[before.length - 1]
    result.previous = { text: shownCue(last), beat: last.beat, seconds: last.seconds }
  }

  let current = null
  if (settings.numberMode === 'continue' && result.previous) {
    const previous = parseCue(result.previous.text)
    if (previous) current = incrementCue(previous, settings.level, step)
    else result.errors.push(`Cue "${result.previous.text}" is not a number, use Manual`)
  } else {
    result.startFromNumber = true
    current = parseCue(settings.startNumber)
    if (!current) result.errors.push('First number format: X, X.Y or X.Y.Z')
  }
  if (result.errors.length) return result

  for (const row of targets) {
    const existing = shownCue(row)
    if (existing && settings.existing === 'keep') {
      const kept = parseCue(existing)
      if (settings.numberMode === 'continue' && kept) current = incrementCue(kept, settings.level, step)
      continue
    }
    result.items.push({ row, text: formatCue(current) })
    current = incrementCue(current, settings.level, step)
  }
  if (result.items.some((i) => i.text.length > CUE_MAX_LENGTH)) {
    result.errors.push(`Cue number longer than ${CUE_MAX_LENGTH} characters`)
  }
  return result
}

// Fill cues on a selection that may span several tracks (rows carry track; allRows hold the rows of
// every shown track). settings.across 'track': every track is numbered on its own (Continue from that
// track's last cue before its first selected row, Manual from First number); 'all': one run of
// numbers through the selected rows in table order. Tracks without a selected row that can hold a
// cue are passed over. One track: the same as buildCueFill. nameOf(track) names a track in errors.
// Returns buildCueFill's fields (previous of the first track; startFromNumber when any track starts
// from First number) and groups: [{ track, items, previous }] in table order.
export function buildCueFillTracks(selected, allRows, settings, nameOf = (track) => track) {
  const tracks = [...new Set(selected.filter((r) => r.cue.editable).map((r) => r.track))]
  if (tracks.length < 2 || settings.across === 'all') {
    const plan = buildCueFill(selected, allRows, settings)
    const first = tracks[0]
    const groups = tracks.map((track) => ({
      track,
      items: plan.items.filter((i) => i.row.track === track),
      previous: track === first ? plan.previous : null,
    }))
    return { ...plan, groups }
  }

  const result = { items: [], errors: [], previous: null, startFromNumber: false, groups: [] }
  for (const track of tracks) {
    const plan = buildCueFill(selected.filter((r) => r.track === track), allRows, settings)
    result.items.push(...plan.items)
    result.errors.push(...plan.errors.map((e) => `${nameOf(track)}: ${e}`))
    result.startFromNumber ||= plan.startFromNumber
    if (!result.groups.length) result.previous = plan.previous
    result.groups.push({ track, items: plan.items, previous: plan.previous })
  }
  return result
}

// --- Layers that play in a section ---

// [startBeat, endBeat) of the section a section-start row opens, or null for other rows.
export function sectionRange(snapshot, row) {
  if (!row.atSectionStart || !snapshot?.track) return null
  const { sections } = snapshot
  const i = sectionIndexAt(sections, row.beat)
  return { startBeat: sections[i].beat, endBeat: i + 1 < sections.length ? sections[i + 1].beat : snapshot.track.lengthBeats }
}

// [startBeat, endBeat) of every section, with the key of its row (String(beat): section starts are
// the first slots of buildSectionList).
export function sectionRanges(snapshot) {
  const { sections, track } = snapshot
  return sections.map((s, i) => ({
    key: String(s.beat),
    startBeat: s.beat,
    endBeat: i + 1 < sections.length ? sections[i + 1].beat : track.lengthBeats,
  }))
}

// Counts from the snapshot's layer spans ([tStart, tEnd, state]); state 1 = muted, 2 = disabled.
export function countLayers(spans, range) {
  const count = { total: 0, muted: 0, disabled: 0 }
  if (!spans || !range) return count
  for (const [start, end, state] of spans) {
    if (!(start < range.endBeat - EPS && end > range.startBeat + EPS)) continue
    count.total++
    if (state === 1) count.muted++
    else if (state === 2) count.disabled++
  }
  return count
}

export function layerSummary(count) {
  return [`${count.total} ${count.total === 1 ? 'layer' : 'layers'}`]
    .concat(count.muted ? [`${count.muted} muted`] : [])
    .concat(count.disabled ? [`${count.disabled} disabled`] : [])
    .join(', ')
}

// "VideoModule" -> "VIDEO"; unknown modules keep their name.
export function moduleLabel(type) {
  return String(type || '').replace(/Module$/, '').toUpperCase() || '?'
}

// Where the layer plays inside the section, in % of it. before / after: it goes on past the edge.
export function layerBar(layer, range) {
  const span = range.endBeat - range.startBeat
  const from = span > 0 ? ((layer.tStart - range.startBeat) / span) * 100 : 0
  const to = span > 0 ? ((layer.tEnd - range.startBeat) / span) * 100 : 100
  const left = Math.max(0, from)
  return {
    left,
    width: Math.max(0.5, Math.min(100, to) - left),
    before: layer.tStart < range.startBeat - EPS,
    after: layer.tEnd > range.endBeat + EPS,
  }
}

// --- Find and replace in notes (literal, case-insensitive like the filter) ---

export function buildReplace(rows, find, replacement) {
  const needle = find.trim()
  if (!needle) return []
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  const result = []
  for (const row of rows) {
    if (row.action === 'remove' || !pattern.test(row.text)) continue
    pattern.lastIndex = 0
    result.push({ row, text: normalizeNote(row.text.replace(pattern, () => replacement)) })
  }
  return result
}
