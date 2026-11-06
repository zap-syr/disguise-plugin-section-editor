import { computed, reactive, watch } from 'vue'
import { buildSectionList, summarize, settledParts, normalizeNote, normalizeCue, NO_DRAFT } from './sectionPlan.js'

// The per-track object of a reactive map, created when missing. Read back through the map:
// `map[k] ??= {}` returns the plain object, and later changes to it would not update the view.
export function slotOf(map, key) {
  if (!map[key]) map[key] = {}
  return map[key]
}

// Edits of cues and notes, per track, for this session only. Nothing reaches Designer until Apply.
// The rows to show (list) are built from the snapshot with the draft applied.
export function useSectionDraft(snapshot, trackKey) {
  const draftsByTrack = reactive({})
  const draft = computed(() => draftsByTrack[trackKey.value] ?? NO_DRAFT)
  const list = computed(() => buildSectionList(snapshot.value, draft.value))
  const counts = computed(() => summarize(list.value))
  const hasDraft = computed(() => Object.keys(draft.value).length > 0)

  const editable = () => slotOf(draftsByTrack, trackKey.value)

  // Every refresh drops edits that Designer already matches (after Apply, or the same text typed there).
  watch(snapshot, (s) => {
    const d = s?.track && draftsByTrack[s.track.path]
    if (!d) return
    for (const { key, part } of settledParts(buildSectionList(s, d), d)) {
      delete d[key][part]
      if (!d[key].note && !d[key].cue) delete d[key]
    }
  })

  // The original text is kept from the first edit: it is what Designer had when editing started.
  function setPart(row, part, value, current) {
    const d = editable()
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
    const d = editable()
    if (!d[row.key]) return
    delete d[row.key][part]
    if (!d[row.key].note && !d[row.key].cue) delete d[row.key]
  }

  function revertRow(row) {
    delete editable()[row.key]
  }

  // Conflict: the value changed in Designer meanwhile. Keep mine writes over the new Designer value.
  function keepMine(row) {
    const entry = editable()[row.key]
    if (entry?.note && row.action === 'conflict') entry.note.original = row.current ?? ''
    if (entry?.cue && row.cue.action === 'conflict') entry.cue.original = row.cue.current ?? ''
  }

  function discard() {
    delete draftsByTrack[trackKey.value]
  }

  return { draft, list, counts, hasDraft, setNote, setCue, revertPart, revertRow, keepMine, discard }
}
