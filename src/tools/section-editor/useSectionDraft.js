import { computed, reactive, watch } from 'vue'
import {
  buildSectionList, buildTrackGroups, totalCounts, settledParts, findUndo, dropTracks, trackViews, normalizeNote, normalizeCue,
  NO_DRAFT,
} from './sectionPlan.js'

// The per-track object of a reactive map, created when missing. Read back through the map:
// `map[k] ??= {}` returns the plain object, and later changes to it would not update the view.
export function slotOf(map, key) {
  if (!map[key]) map[key] = {}
  return map[key]
}

// Edits of cues and notes, per track, for this session only. Nothing reaches Designer until Apply.
// The rows to show are built from the snapshot with the drafts applied: one group per shown track
// (one track, or every track in All tracks mode). Row edits go to the draft of the row's track.
export function useSectionDraft(snapshot) {
  const draftsByTrack = reactive({})
  const draftOf = (path) => draftsByTrack[path] ?? NO_DRAFT
  const groups = computed(() => buildTrackGroups(snapshot.value, draftOf))
  const rows = computed(() => groups.value.flatMap((g) => g.list.rows))
  const counts = computed(() => totalCounts(groups.value))
  const shownPaths = computed(() => groups.value.map((g) => g.path))
  const hasDraft = computed(() => shownPaths.value.some((p) => Object.keys(draftOf(p)).length > 0))

  // Every refresh drops edits that Designer already matches (after Apply, or the same text typed there),
  // and the undo steps' drafts of tracks no longer in the project (deleted or renamed): a step that
  // touched one would stay blocked for good. Only with the track list of a read (never empty).
  watch(snapshot, (s) => {
    if (s?.tracks?.length) {
      const paths = new Set(s.tracks.map((t) => t.path))
      const gone = (path) => !paths.has(path)
      if (history.some((step) => Object.keys(step.drafts).some(gone))) setHistory(dropTracks(history, gone))
    }
    for (const view of trackViews(s)) {
      const d = view.track && draftsByTrack[view.track.path]
      if (!d) continue
      for (const { key, part } of settledParts(buildSectionList(view, d), d)) {
        delete d[key][part]
        if (!d[key].note && !d[key].cue) delete d[key]
      }
    }
  })

  // The original text is kept from the first edit: it is what Designer had when editing started.
  function setPart(row, part, value, current) {
    const d = slotOf(draftsByTrack, row.track)
    const entry = d[row.key]
    if (value === (current ?? '')) {
      if (entry) {
        delete entry[part]
        if (!entry.note && !entry.cue) delete d[row.key]
      }
      return
    }
    const next = entry ?? (d[row.key] = { beat: row.beat, seconds: row.seconds })
    next[part] = { text: value, original: entry?.[part]?.original ?? current ?? '' }
  }

  function setNote(row, text) {
    setPart(row, 'note', normalizeNote(text), row.current)
  }

  function setCue(row, text) {
    setPart(row, 'cue', normalizeCue(text), row.cue.current)
  }

  function revertPart(row, part) {
    const d = draftsByTrack[row.track]
    if (!d?.[row.key]) return
    delete d[row.key][part]
    if (!d[row.key].note && !d[row.key].cue) delete d[row.key]
  }

  function revertRow(row) {
    if (draftsByTrack[row.track]) delete draftsByTrack[row.track][row.key]
  }

  // Conflict: the value changed in Designer meanwhile. Keep mine writes over the new Designer value.
  function keepMine(row) {
    const entry = draftsByTrack[row.track]?.[row.key]
    if (entry?.note && row.action === 'conflict') entry.note.original = row.current ?? ''
    if (entry?.cue && row.cue.action === 'conflict') entry.cue.original = row.cue.current ?? ''
  }

  // Drops the drafts of the shown tracks.
  function discard() {
    for (const path of shownPaths.value) delete draftsByTrack[path]
  }

  // --- Undo: before every change (a bulk action counts as one, also over several tracks) a copy of
  // the drafts it touched is kept, up to UNDO_LIMIT steps. Undo takes back the latest step that
  // touched a shown track, only when every track it touched is shown (findUndo). After Apply the
  // written tracks leave the steps: what is written is undone in Designer ---

  const UNDO_LIMIT = 50
  const history = reactive([]) // [{ label, drafts: { [path]: draft before } }], oldest first
  const lastUndo = computed(() => findUndo(history, shownPaths.value))
  const setHistory = (steps) => history.splice(0, history.length, ...steps)

  // Runs an action on the drafts as one undo step; nothing is recorded when no draft changed.
  // label names the action for the Undo button, e.g. "Fill notes (5)".
  function change(label, action) {
    const paths = shownPaths.value
    const before = paths.map((p) => JSON.stringify(draftsByTrack[p] ?? {}))
    action()
    const drafts = {}
    paths.forEach((p, i) => {
      if (JSON.stringify(draftsByTrack[p] ?? {}) !== before[i]) drafts[p] = JSON.parse(before[i])
    })
    if (!Object.keys(drafts).length) return
    history.push({ label, drafts })
    if (history.length > UNDO_LIMIT) history.shift()
  }

  // A restored draft may hold parts Designer matches by now: the next refresh drops them, and
  // parts changed in Designer meanwhile show as conflicts, as for any other edit.
  function undo() {
    const step = lastUndo.value
    if (!step || step.blocked) return null
    const { drafts } = history.splice(step.index, 1)[0]
    for (const [path, draft] of Object.entries(drafts)) {
      if (Object.keys(draft).length) draftsByTrack[path] = draft
      else delete draftsByTrack[path]
    }
    return step.label
  }

  // Takes the given tracks (written by Apply) out of every step; the other tracks of a step keep it.
  function clearHistory(paths) {
    setHistory(dropTracks(history, (path) => paths.includes(path)))
  }

  return {
    groups, rows, counts, hasDraft, draftOf, setNote, setCue, revertPart, revertRow, keepMine, discard,
    change, undo, lastUndo, clearHistory,
  }
}
