<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, reactive, ref, watch } from 'vue'
import TextField from '../../components/ui/TextField.vue'
import CheckBox from '../../components/ui/CheckBox.vue'
import CueFillForm from './CueFillForm.vue'
import NoteFillForm from './NoteFillForm.vue'
import PopPanel from './PopPanel.vue'
import SelectionBar from './SelectionBar.vue'
import SectionLayers from './SectionLayers.vue'
import { useTimeline, ALL_TRACKS } from '../../composables/useTimeline.js'
import { usePlayhead } from '../../composables/usePlayhead.js'
import { useToast } from '../../composables/useToast.js'
import { useToolSettings, loadValue, saveValue } from '../../composables/useToolSettings.js'
import { formatTimecode } from '../../utils/timecode.js'
import { BEAT_EPS, sectionIndexAt } from '../../utils/sections.js'
import {
  buildTrackGroups, buildNoteOps, buildCueOps, totalCounts, changeCount, changesText, groupMeta, normalizeCue, shownCue,
  buildFill, fillErrors, buildReplace, DEFAULT_FILL, buildCueFillTracks, DEFAULT_CUE_FILL, usesMedia,
  QUICK_FILTERS, matchesQuick, buildPasteFill,
} from './sectionPlan.js'
import { isValidCue, CUE_MAX_LENGTH } from './cueNumbers.js'
import { migrateSettings } from './migrate.js'
import { writeNotes, writeCues, jumpToBeat } from './sectionEditorService.js'
import { useSectionDraft } from './useSectionDraft.js'
import { useSectionLayers } from './useSectionLayers.js'
import { useRowSelection } from './useRowSelection.js'

migrateSettings()

const { snapshot, loading, refresh, trackPath } = useTimeline()
const { show: showToast } = useToast()
const applying = ref(false)
const filter = ref('')

const { playhead, inTimeline: isGuiTrack, timelineTrack, live } = usePlayhead()
const GUI_ONLY = 'Only for the track open in the timeline'

// All tracks mode: one group of rows per track, each under a header row. Otherwise one track and
// one group without a header.
const allTracks = computed(() => !!snapshot.value?.trackSnapshots)
// The selection is kept per view: a track, or All tracks.
const viewKey = computed(() => (allTracks.value ? ALL_TRACKS : snapshot.value?.track?.path ?? ''))

const {
  groups, rows, counts, hasDraft, draftOf, setNote, setCue, revertPart, revertRow, keepMine, discard: discardDraft,
  change, undo, lastUndo, clearHistory,
} = useSectionDraft(snapshot)
const listErrors = computed(() => groups.value.flatMap((g) => g.list.errors))
const groupByPath = computed(() => Object.fromEntries(groups.value.map((g) => [g.path, g])))
const nameOf = (path) => groupByPath.value[path]?.name ?? ''

// --- Groups (All tracks): collapsed ones are remembered per track; groups are open by default ---

const COLLAPSED_KEY = 'section-editor-collapsed'
const collapsed = reactive(readCollapsed())
watch(collapsed, () => saveValue(COLLAPSED_KEY, JSON.stringify(collapsed)), { deep: true })

// Tracks deleted or renamed in Designer: their entries go once a snapshot lists the project's tracks.
// Never with an empty list: that would drop them all.
watch(snapshot, (s) => {
  if (!s?.tracks?.length) return
  const paths = new Set(s.tracks.map((t) => t.path))
  for (const path of Object.keys(collapsed)) if (!paths.has(path)) delete collapsed[path]
})

function readCollapsed() {
  try {
    const value = JSON.parse(loadValue(COLLAPSED_KEY, '{}'))
    return value && typeof value === 'object' ? value : {}
  } catch (e) {
    return {}
  }
}

// Click anywhere on a group header cell (not the checkbox cell, which is a sibling) toggles the group.
// The chevron has no handler of its own: its click (mouse or keyboard) bubbles here, so it toggles once.
// Other controls keep their behaviour; a text selection made inside the row is not a click.
function onGroupRowClick(path, event) {
  const control = event.target.closest('button, input, a, label, select')
  if (control && !control.classList.contains('group-toggle')) return
  const sel = window.getSelection?.()
  if (sel && !sel.isCollapsed && event.currentTarget.contains(sel.anchorNode)) return
  toggleGroup(path)
}

const isCollapsed = (path) => allTracks.value && !!collapsed[path]

function toggleGroup(path) {
  if (collapsed[path]) delete collapsed[path]
  else collapsed[path] = true
}

// Any group open: collapses all; all collapsed: expands all.
const anyGroupOpen = computed(() => groups.value.some((g) => !collapsed[g.path]))

function toggleAllGroups() {
  const close = anyGroupOpen.value
  for (const g of groups.value) {
    if (close) collapsed[g.path] = true
    else delete collapsed[g.path]
  }
}

// Expand / collapse the layers of all sections works on the open groups.
const layerRows = computed(() => groups.value.filter((g) => !isCollapsed(g.path)).flatMap((g) => g.list.rows))
const {
  layerEntry, isOpen, layerCounts, layerButtonTitle, loadLayers, toggleLayers, layerPanel, layerText,
  allLayersOpen, toggleAllLayers, mediaOf, loadMedia, retryMedia,
} = useSectionLayers(snapshot, groups, layerRows)
const layersTruncated = computed(() => groups.value.some((g) => g.snapshot.layersTruncated))

// Quick filters (No note, No cue, Changed): ids of the ones that are on, combined with AND.
const quick = ref([])
const quickCounts = computed(() =>
  Object.fromEntries(QUICK_FILTERS.map((f) => [f.id, rows.value.filter(f.test).length])),
)

// Icons of the quick filters, shown alone (with the count) in a medium or narrow window.
const QUICK_ICONS = {
  noNote: 'M6 4h12v16H6z M9 9h6 M9 13h4 M3 3l18 18',
  noCue: 'M4 5h8l8 7-8 7H4z M3 3l18 18',
  changed: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
}

function toggleQuick(id) {
  quick.value = quick.value.includes(id) ? quick.value.filter((q) => q !== id) : [...quick.value, id]
}

// Filtering hides rows with neither a cue nor a note: only text can match. Layer names and media
// count too, for the sections whose layers were already read.
function matchesText(r, q) {
  const layers = layerText(r)
  if (r.action === 'empty' && r.cue.action === 'empty' && !layers) return false
  return `${r.text}\n${r.current ?? ''}\n${r.cue.text}\n${r.cue.current ?? ''}\n${layers}`.toLowerCase().includes(q)
}

const filtering = computed(() => !!filter.value.trim() || quick.value.length > 0)

// The groups in the table, each with its rows that pass the filters. While filtering, All tracks
// hides the groups with no matching row. open: not collapsed (rows on screen).
const tableGroups = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const result = []
  for (const g of groups.value) {
    let shown = quick.value.length ? g.list.rows.filter((r) => matchesQuick(r, quick.value)) : g.list.rows
    if (q) shown = shown.filter((r) => matchesText(r, q))
    if (allTracks.value && filtering.value && !shown.length) continue
    result.push({
      path: g.path,
      name: g.name,
      rows: shown,
      empty: !g.list.rows.length,
      open: !isCollapsed(g.path),
      meta: allTracks.value ? groupMeta(g.snapshot) : null,
      changes: changeCount(g.counts),
      inTimeline: g.path === timelineTrack.value,
    })
  }
  return result
})
// Rows that pass the filters (actions work on them), and the ones on screen (open groups).
const visibleRows = computed(() => tableGroups.value.flatMap((g) => g.rows))
const shownRows = computed(() => tableGroups.value.flatMap((g) => (g.open ? g.rows : [])))

const tableWrap = ref(null)
const {
  selected, selectedRows, allSelected, toggleAll, toggleRows, clearSelection, selectRows, onCheckDown, onCheckToggle,
} = useRowSelection(viewKey, visibleRows, shownRows, tableWrap)
const selectedTracks = computed(() => new Set(selectedRows.value.map((r) => r.track)).size)

// The group checkbox: all of the group's rows selected, or some.
function groupSelection(g) {
  const n = g.rows.filter((r) => selected.value[r.id]).length
  return { all: n > 0 && n === g.rows.length, some: n > 0 }
}

// Open track: shows that track alone.
function openTrack(path) {
  trackPath.value = path
}

const hasConflict = (row) => row.action === 'conflict' || row.cue.action === 'conflict'
const isEdited = (row) => row.edited || row.cue.edited

function discard() {
  change('Discard', discardDraft)
  editing.value = null
}

// Undo: the last change of the draft (a bulk action is one step, also over several tracks). A
// button, since keys do not reach the plugin inside Designer; Ctrl+Z in a browser too. On one
// track, a change that also touched other tracks is undone in All tracks (the button says so).
const canUndo = computed(() => !!lastUndo.value && !lastUndo.value.blocked)

function undoLast() {
  if (!canUndo.value) return
  editing.value = null
  const label = undo()
  if (label) showToast(`Undone: ${label}`)
}

// --- Select from the Designer timeline. Both re-read the track first: the operator has just
// worked on the timeline ---

async function freshSnapshot() {
  try {
    return await refresh()
  } catch (e) {
    showToast(e.message, 'error')
    return null
  }
}

// Both select in the timeline track's rows (in All tracks mode its group, opened if collapsed).
async function selectFromTimeline() {
  const fresh = await freshSnapshot()
  if (!fresh) return
  const range = fresh.selection
  if (!range) {
    showToast('Select a range or layers on the timeline first', 'error')
    return
  }
  const track = fresh.guiTrackPath
  const rows = visibleRows.value.filter((r) => r.track === track && r.beat >= range.startBeat - BEAT_EPS && r.beat < range.endBeat - BEAT_EPS)
  if (!rows.length) {
    showToast('No rows inside the timeline selection', 'error')
    return
  }
  delete collapsed[track]
  selectRows(rows)
}

function selectFromPlayhead() {
  const p = playhead.value
  const s = p && groupByPath.value[p.track]?.snapshot
  if (!s) return
  const start = s.sections.length ? s.sections[sectionIndexAt(s.sections, p.beat)].beat : 0
  const rows = visibleRows.value.filter((r) => r.track === p.track && r.beat >= start - BEAT_EPS)
  if (!rows.length) {
    showToast('No rows from the playhead to the end', 'error')
    return
  }
  delete collapsed[p.track]
  selectRows(rows)
}

// --- The row under the playhead: the last row of the timeline track starting at or before it.
// Only the track open in the timeline has a playhead; it comes live through Live Update
// (usePlayhead) ---

const playheadId = computed(() => {
  const p = playhead.value
  const g = p && groupByPath.value[p.track]
  if (!g) return ''
  let id = ''
  for (const r of g.list.rows) {
    if (r.beat <= p.beat + BEAT_EPS) id = r.id
    else break
  }
  return id
})

const flashKey = ref('')
let flashTimer = 0

// The track the playhead is on: live from the selected transport, else the timeline track of the
// last snapshot.
const playheadTrack = computed(() => live.value?.trackPath || snapshot.value?.guiTrackPath || '')

// Resolves once the snapshot shows the given track, or after a timeout.
function snapshotOf(path, timeoutMs = 3000) {
  if (snapshot.value?.track?.path === path) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop()
      resolve(false)
    }, timeoutMs)
    const stop = watch(snapshot, (s) => {
      if (s?.track?.path !== path) return
      clearTimeout(timer)
      stop()
      resolve(true)
    })
  })
}

// Goes to the playhead: when another track is shown, switches to the playhead's track first (to
// "Timeline track" when that is the one open in the timeline), then scrolls to the row under the
// playhead and flashes it. Drafts are kept per track, so nothing is lost by switching. In All tracks
// mode the playhead's group is opened instead.
async function goToPlayhead() {
  const target = playheadTrack.value
  if (!target) {
    showToast('No track is open in the timeline', 'error')
    return
  }
  if (allTracks.value) {
    // A track made after the last read is not in the table yet.
    if (!groupByPath.value[target] && !(await freshSnapshot())) return
    delete collapsed[target]
  } else if (snapshot.value?.track?.path !== target) {
    const follow = target === snapshot.value?.guiTrackPath ? '' : target
    if (trackPath.value !== follow) trackPath.value = follow // the track change reads the snapshot
    else if (!(await freshSnapshot())) return
    if (!(await snapshotOf(target))) {
      showToast('Could not open the playhead track, press Refresh', 'error')
      return
    }
  }
  await nextTick()
  const id = playheadId.value
  if (!id) {
    showToast('No row at the playhead', 'error')
    return
  }
  if (!visibleRows.value.some((r) => r.id === id)) {
    showToast('The playhead row is hidden by the filter', 'error')
    return
  }
  tableWrap.value?.querySelector(`tr[data-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' })
  // Off and on again, so a second press restarts the flash.
  flashKey.value = ''
  await nextTick()
  flashKey.value = id
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => (flashKey.value = ''), 1200)
}

// --- Actions on the selected rows: one popover or menu open at a time ('cues' | 'notes' | 'remove') ---

const openAction = ref('')

function toggleAction(name) {
  openAction.value = openAction.value === name ? '' : name
}

watch(() => selectedRows.value.length, (n) => {
  if (!n) openAction.value = ''
})

// Remove: cues, notes or both of the selected rows.
const cueRows = computed(() => selectedRows.value.filter((r) => shownCue(r)))
const noteRows = computed(() => selectedRows.value.filter((r) => r.action !== 'remove' && r.text))
const removeCounts = computed(() => ({
  cues: cueRows.value.length,
  notes: noteRows.value.length,
  both: selectedRows.value.filter((r) => shownCue(r) || (r.action !== 'remove' && r.text)).length,
}))

// what: 'cues' | 'notes' | 'both'
const REMOVE_LABELS = { cues: 'Remove cues', notes: 'Remove notes', both: 'Remove cues and notes' }

function removeSelected(what) {
  const notes = what !== 'cues' ? noteRows.value : []
  const cues = what !== 'notes' ? cueRows.value : []
  change(`${REMOVE_LABELS[what]} (${removeCounts.value[what]})`, () => {
    for (const row of notes) {
      if (row.current !== null) setNote(row, '')
      else revertPart(row, 'note')
    }
    for (const row of cues) {
      if (row.cue.current !== null) setCue(row, '')
      else revertPart(row, 'cue')
    }
  })
  openAction.value = ''
}

// Fill the notes of the selected rows from a template.
const fill = useToolSettings('section-editor', DEFAULT_FILL)
const fillErrorList = computed(() => fillErrors(fill))
const fillPlan = computed(() => buildFill(selectedRows.value, fill, (row) => mediaOf(row)?.media))

// Paste list mode: one pasted line per selected row. The text is not saved, and cleared after Fill.
const isPaste = computed(() => fill.mode === 'paste')
const pasteText = ref('')
const pastePlan = computed(() => buildPasteFill(selectedRows.value, pasteText.value))
const fillItems = computed(() => (isPaste.value ? pastePlan.value.items : fillPlan.value))

// {media}: while the form is open with the token, the media of the selected sections not read yet
// is read from Designer (one bounded script), and again after a refresh drops it.
const mediaWanted = computed(() => openAction.value === 'notes' && !isPaste.value && usesMedia(fill))
const mediaRows = computed(() => (mediaWanted.value ? selectedRows.value.filter((r) => r.atSectionStart) : []))
watch(
  () => mediaRows.value.filter((r) => !mediaOf(r)).map((r) => r.id).join(),
  (missing) => {
    if (missing) loadMedia(mediaRows.value)
  },
  { immediate: true },
)
const mediaStatus = computed(() => {
  const entries = mediaRows.value.map(mediaOf)
  return {
    loading: entries.some((e) => !e || e.loading),
    error: entries.find((e) => e?.error)?.error ?? '',
  }
})
const canFill = computed(() =>
  isPaste.value
    ? pastePlan.value.items.length > 0
    : !fillErrorList.value.length && fillPlan.value.length > 0 && !(mediaWanted.value && mediaStatus.value.loading),
)

function applyFill() {
  if (!canFill.value) return
  const items = fillItems.value
  change(`${isPaste.value ? 'Paste list' : 'Fill notes'} (${items.length})`, () => {
    for (const { row, text } of items) setNote(row, text)
  })
  if (isPaste.value) pasteText.value = ''
  openAction.value = ''
}

// Fill the cues of the selected rows with numbers; a selection on several tracks is numbered per
// track or through all of them (the Across tracks setting).
const cueFill = useToolSettings('section-editor-cues', DEFAULT_CUE_FILL)
// Each plan group gets the track name and "after cue 3 at 00:00:14.00" for the per-track result.
const cuePlan = computed(() => {
  const plan = buildCueFillTracks(selectedRows.value, rows.value, cueFill, nameOf)
  for (const g of plan.groups) {
    g.name = nameOf(g.track)
    g.after = g.previous ? `after cue ${g.previous.text} at ${tc(g.previous.seconds)}` : ''
  }
  return plan
})
const previousLabel = computed(() => {
  const prev = cuePlan.value.previous
  return prev ? `After tag ${prev.text} at ${tc(prev.seconds)}` : ''
})
const canFillCues = computed(() => !cuePlan.value.errors.length && cuePlan.value.items.length > 0)

function applyCueFill() {
  if (!canFillCues.value) return
  const items = cuePlan.value.items
  change(`Fill cues (${items.length})`, () => {
    for (const { row, text } of items) setCue(row, text)
  })
  openAction.value = ''
}

// --- Find (the filter text) and replace in notes, in the selected rows or else in all filtered rows ---

const replaceOpen = ref(false)
const replacement = ref('')
const replaceScope = computed(() => (selectedRows.value.length ? selectedRows.value : visibleRows.value))
const replacePlan = computed(() => buildReplace(replaceScope.value, filter.value, replacement.value))

function applyReplace() {
  const items = replacePlan.value
  change(`Replace all (${items.length})`, () => {
    for (const { row, text } of items) setNote(row, text)
  })
}

// --- Inline editing: Enter or leaving the cell saves, Tab / Shift+Tab move to the next / previous
// row in the same column, Esc cancels, an empty text removes the note / cue ---

const editing = ref(null) // { id, part: 'note' | 'cue' }
const editText = ref('')
const editInvalid = computed(() => {
  if (editing.value?.part !== 'cue') return false
  const text = normalizeCue(editText.value)
  return text !== '' && !isValidCue(text)
})

const isEditing = (row, part) => editing.value?.id === row.id && editing.value?.part === part
const canEdit = (row, part) => part === 'note' || row.cue.editable

function startEdit(row, part) {
  if (!canEdit(row, part)) return
  editing.value = { id: row.id, part }
  editText.value = part === 'note' ? row.text : shownCue(row)
  nextTick(() => {
    const input = tableWrap.value?.querySelector(part === 'note' ? '.note-input' : '.cue-input')
    input?.focus()
    input?.select()
  })
}

function commitEdit(row, part) {
  if (!isEditing(row, part) || editInvalid.value) return
  const text = editText.value
  change(`Edit ${part} at ${tc(row.seconds)}`, () => {
    if (part === 'note') setNote(row, text)
    else setCue(row, text)
  })
  editing.value = null
}

function cancelEdit() {
  editing.value = null
}

// An invalid cue cannot be saved: leaving the cell drops it.
function onEditBlur(row, part) {
  if (editInvalid.value) cancelEdit()
  else commitEdit(row, part)
}

function editNext(row, part, step) {
  if (editInvalid.value) return
  commitEdit(row, part)
  const list = shownRows.value
  for (let i = list.findIndex((r) => r.id === row.id) + step; i >= 0 && i < list.length; i += step) {
    if (canEdit(list[i], part)) {
      startEdit(list[i], part)
      return
    }
  }
}

// --- Esc: closes the open popover or menu, else clears the selection. Ctrl+Z undoes the last draft
// change outside text fields. Keys only reach the plugin in a browser, inside Designer the buttons
// do the same ---

function onKeydown(event) {
  if (event.defaultPrevented) return
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
    if (editing.value || event.target.closest?.('input, textarea')) return
    if (!canUndo.value) return
    event.preventDefault()
    undoLast()
    return
  }
  if (event.key !== 'Escape') return
  if (editing.value) return
  if (openAction.value) openAction.value = ''
  else if (selectedRows.value.length) clearSelection()
  else return
  event.preventDefault()
}

onActivated(() => window.addEventListener('keydown', onKeydown))
onDeactivated(() => window.removeEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// --- Go to a row: moves the Designer playhead, so only on an explicit action. The marker follows
// through the live playhead ---

// A row of the track open in the timeline: it has a playhead to move.
const isTimelineRow = (row) => isGuiTrack.value && row.track === timelineTrack.value
// Designer reports layer mute only for the track open in the timeline when the snapshot was read.
const muteKnown = (row) => !!groupByPath.value[row.track]?.snapshot.track?.isGui

async function goTo(row) {
  if (!isTimelineRow(row)) return
  try {
    await jumpToBeat(row.track, row.beat)
  } catch (e) {
    showToast(e.message, 'error')
  }
}

// Section count of a row's track (the last section lasts until the end of the track).
const sectionCount = (row) => groupByPath.value[row.track]?.snapshot.sections.length ?? 0

const fps = computed(() => snapshot.value?.fps ?? 30)
const tc = (seconds) => formatTimecode(seconds, fps.value)

// --- Changes column and status line ---

const ACTION_LABELS = { new: 'new', change: 'change', remove: 'remove', conflict: 'conflict' }

// Always both parts, Cue then Note, each with action '' when it has no change: they fill fixed slots.
function badges(row) {
  return [['Cue', row.cue], ['Note', row]].map(([part, p]) => {
    if (!ACTION_LABELS[p.action]) return { part, action: '' }
    const title = p.action === 'conflict'
      ? `${part} changed in Designer to: ${p.current ?? '(none)'}`
      : `${part} ${ACTION_LABELS[p.action]}`
    return { part, action: p.action, label: ACTION_LABELS[p.action], title }
  })
}

function statusParts(c) {
  return [['new', c.create], ['change', c.change], ['remove', c.remove]].filter(([, n]) => n)
}

// --- Apply: per track with changes (in table order), cues first, then notes, each in chunks ---

const canApply = computed(() =>
  groups.value.some((g) => g.snapshot.track) && counts.value.toWrite > 0 && !counts.value.invalidCues && !applying.value && !loading.value,
)

// What to write: [{ path, name, cues, notes }] for the tracks with something to write.
function ops(trackGroups) {
  return trackGroups
    .map((g) => ({ path: g.path, name: g.name, cues: buildCueOps(g.list), notes: buildNoteOps(g.list) }))
    .filter((t) => t.cues.length || t.notes.length)
}

const writtenText = (label, r) => `${label} ${[r.set && `written: ${r.set}`, r.removed && `removed: ${r.removed}`].filter(Boolean).join(', ')}`

async function apply() {
  applying.value = true
  const multi = allTracks.value
  const shown = JSON.stringify(ops(groups.value))
  const done = [] // [{ path, name, parts: ['Cues written: 3', ...] }] in write order
  const report = () => done.map((d) => (multi ? `${d.name}: ` : '') + d.parts.join('. ')).join('. ')
  try {
    // Re-read right before writing: cues and notes may have changed in Designer since.
    const fresh = await refresh()
    const freshGroups = buildTrackGroups(fresh, draftOf)
    const next = ops(freshGroups)
    if (JSON.stringify(next) !== shown || totalCounts(freshGroups).invalidCues) {
      showToast(`The ${multi ? 'tracks' : 'track'} changed in Designer. Check the list and press again`, 'error')
      return
    }
    // The first failure stops: the tracks after it are not written.
    for (const t of next) {
      const entry = { path: t.path, name: t.name, parts: [] }
      if (t.cues.length) {
        const r = await writeCues(t.path, t.cues)
        if (!entry.parts.length) done.push(entry)
        entry.parts.push(writtenText('Cues', r))
      }
      if (t.notes.length) {
        const r = await writeNotes(t.path, t.notes)
        if (!entry.parts.length) done.push(entry)
        entry.parts.push(writtenText('Notes', r))
      }
    }
    showToast(`${report()}. Undo with Ctrl+Z in Designer`, 'info', multi ? 6000 : 4000)
  } catch (e) {
    // What was written stays written; the refresh below drops it from the draft.
    showToast(done.length ? `${report()}. Then failed: ${e.message}` : e.message, 'error', multi ? 8000 : 6000)
  } finally {
    // Written changes are undone in Designer (Ctrl+Z there), not in the draft.
    if (done.length) clearHistory(done.map((d) => d.path))
    await refresh().catch(() => {})
    applying.value = false
  }
}
</script>

<template>
  <div class="section-editor">
    <!-- A grid: the search field and the Replace with field share the first column, so they keep
         one width; the rest of the toolbar and the replace actions sit in the second. -->
    <div class="top">
      <div class="filter">
        <TextField v-model="filter" clearable :placeholder="replaceOpen ? 'Find in notes' : 'Filter cues and notes'" :aria-label="replaceOpen ? 'Find' : 'Filter'" />
      </div>
    <div class="toolbar">
      <button
        type="button"
        class="ghost raised icon-text"
        :class="{ active: replaceOpen }"
        :aria-pressed="replaceOpen"
        title="Find and replace in the notes"
        aria-label="Find and replace"
        @click="replaceOpen = !replaceOpen"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11l-3-3 M20 17H9l3 3" /></svg>
        <span class="btn-label">Replace</span>
      </button>
      <span class="group-label show-label">Show:</span>
      <div class="seg" role="group" aria-label="Show">
        <button
          v-for="f in QUICK_FILTERS"
          :key="f.id"
          type="button"
          :class="{ on: quick.includes(f.id) }"
          :aria-pressed="quick.includes(f.id)"
          :aria-label="`${f.label} (${quickCounts[f.id]})`"
          :title="`${f.label}: ${f.title}`"
          @click="toggleQuick(f.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="QUICK_ICONS[f.id]" /></svg>
          <span class="seg-label">{{ f.label }}</span>
          <span class="seg-count">{{ quickCounts[f.id] }}</span>
        </button>
      </div>
      <span class="spacer" />
      <button
        type="button"
        class="ghost raised playhead icon-text action"
        :disabled="!playheadTrack"
        :title="!playheadTrack ? 'No track is open in the timeline' : isGuiTrack ? 'Scroll to the row under the playhead' : 'Open the track the playhead is on and scroll to its row'"
        aria-label="Go to the playhead"
        @click="goToPlayhead"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10 M12 2v4 M12 18v4 M2 12h4 M18 12h4" /></svg>
        <span class="btn-label">Playhead</span>
      </button>
      <span class="group-label select-label">Select:</span>
      <button
        type="button"
        class="ghost pick icon-text action"
        :disabled="!isGuiTrack"
        :title="isGuiTrack ? 'Select the rows inside the range or layers selected on the timeline' : GUI_ONLY"
        aria-label="Select from timeline"
        @click="selectFromTimeline"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18 M7 7v10 M17 7v10" /></svg>
        <span class="btn-label">From timeline</span>
      </button>
      <button
        type="button"
        class="ghost pick icon-text action"
        :disabled="!isGuiTrack"
        :title="isGuiTrack ? 'Select from the section under the playhead to the end of the track' : GUI_ONLY"
        aria-label="Select from playhead"
        @click="selectFromPlayhead"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18 M7 3h10l-5 5z" /></svg>
        <span class="btn-label">From playhead</span>
      </button>
    </div>

    <!-- Replace opens its own line under the search field, so the toolbar never moves. -->
    <template v-if="replaceOpen">
      <div class="filter">
        <TextField v-model="replacement" clearable placeholder="Replace with" aria-label="Replace with" />
      </div>
      <div class="replace-actions">
        <button
          type="button"
          class="ghost raised"
          :disabled="!replacePlan.length"
          :title="filter.trim() ? '' : 'Type the text to find first'"
          @click="applyReplace"
        >
          Replace all ({{ replacePlan.length }})
        </button>
        <span class="replace-hint">In the {{ selectedRows.length ? 'selected' : 'shown' }} notes; check and press Apply</span>
      </div>
    </template>
    </div>

    <div ref="tableWrap" class="table-wrap scrollable" :class="{ 'has-bar': selectedRows.length }">
      <table v-if="allTracks ? tableGroups.length : visibleRows.length" class="section-table" :class="{ 'all-tracks': allTracks }">
        <thead>
          <tr>
            <th class="check">
              <CheckBox
                :model-value="allSelected"
                :partial="selectedRows.length > 0"
                aria-label="Select all shown rows"
                title="Select all shown rows, or clear the selection"
                @toggle="toggleAll"
              />
            </th>
            <th class="num">
              <!-- All tracks: collapses or expands every track group; it sits over the group chevrons. -->
              <button
                v-if="allTracks"
                type="button"
                class="collapse-all"
                :aria-label="anyGroupOpen ? 'Collapse all tracks' : 'Expand all tracks'"
                :title="anyGroupOpen ? 'Collapse all tracks' : 'Expand all tracks'"
                @click="toggleAllGroups"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="anyGroupOpen ? 'M7 11l5-5 5 5 M7 18l5-5 5 5' : 'M7 6l5 5 5-5 M7 13l5 5 5-5'" /></svg>
              </button>
              <span class="label-long">Section</span><span v-if="!allTracks" class="label-short" title="Section">#</span>
            </th>
            <th class="col-time">Time</th>
            <th class="col-duration"><span class="label-long">Duration</span><span class="label-short" title="Duration">Dur</span></th>
            <th class="col-cue">Cue</th>
            <th>Note</th>
            <th class="col-changes"><span class="label-long">Changes</span><span class="label-short" title="Changes">Chg</span></th>
            <th class="col-tools"><span class="sr-only">Row actions</span></th>
            <th class="col-layers">
              <!-- The header expands or collapses the layers of every section. -->
              <button
                type="button"
                class="th-btn"
                :class="{ active: allLayersOpen }"
                :aria-expanded="allLayersOpen"
                :aria-label="allLayersOpen ? 'Collapse the layers of all sections' : 'Expand the layers of all sections'"
                :title="`${allLayersOpen ? 'Collapse' : 'Expand'} the layers of all sections${layersTruncated ? '. Too many layers on the track: counts are partial' : ''}`"
                @click="toggleAllLayers"
              >
                <span class="label-long">Layers</span>
                <svg class="label-short th-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l8 4.5-8 4.5-8-4.5z M4 13l8 4.5 8-4.5" /></svg>
                <svg class="th-chevron" viewBox="0 0 24 24" aria-hidden="true"><path :d="allLayersOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'" /></svg>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="g in tableGroups" :key="g.path">
          <!-- All tracks: a header row per track. Its checkbox is in the checkbox column, its chevron
               under the collapse-all toggle. -->
          <tr v-if="allTracks" class="group-row">
            <td class="check">
              <CheckBox
                :model-value="groupSelection(g).all"
                :partial="groupSelection(g).some"
                :disabled="!g.rows.length"
                :aria-label="`Select the shown rows of ${g.name}`"
                title="Select the shown rows of this track, or clear them"
                @toggle="toggleRows(g.rows)"
              />
            </td>
            <td colspan="8" class="group-cell" @click="onGroupRowClick(g.path, $event)">
              <div class="group-head">
                <button
                  type="button"
                  class="group-toggle"
                  :class="{ open: g.open }"
                  :aria-expanded="g.open"
                  :aria-label="`${g.open ? 'Collapse' : 'Expand'} ${g.name}`"
                  :title="g.open ? 'Collapse the track' : 'Expand the track'"
                >
                  <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5L7.5 5L3 8.5z" /></svg>
                </button>
                <span class="group-name" :title="g.name">{{ g.name }}</span>
                <span class="group-meta"><span class="meta-long">{{ g.meta.long }}</span><span class="meta-short" :title="g.meta.long">{{ g.meta.short }}</span></span>
                <span v-if="g.inTimeline" class="tag-timeline" title="The track open in the Designer timeline">IN TIMELINE</span>
                <span v-if="g.changes" class="group-changes" title="Edits on this track not applied yet">{{ g.changes }} {{ g.changes === 1 ? 'change' : 'changes' }}</span>
                <button
                  type="button"
                  class="open-track"
                  :aria-label="`Open track ${g.name}`"
                  :title="`Show ${g.name} alone`"
                  @click="openTrack(g.path)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6" /></svg>
                  <span class="open-label">Open track</span>
                </button>
              </div>
            </td>
          </tr>
          <tr v-if="allTracks && g.open && g.empty" class="empty-row">
            <td />
            <td colspan="8">No sections, cues or notes on this track</td>
          </tr>
          <template v-for="row in (g.open ? g.rows : [])" :key="row.id">
          <tr
            :data-key="row.id"
            :class="{ selected: selected[row.id], open: isOpen(row), playhead: row.id === playheadId, flash: row.id === flashKey }"
          >
            <td class="check" @pointerdown="onCheckDown(row, $event)">
              <CheckBox
                :model-value="!!selected[row.id]"
                :aria-label="`Select the row at ${tc(row.seconds)}`"
                title="Select. Drag over the boxes or Shift+click for a range"
                @toggle="(value, event) => onCheckToggle(row, value, event)"
              />
            </td>
            <td class="num">{{ row.atSectionStart ? row.section : '' }}</td>
            <td
              class="meta time"
              :title="row.id === playheadId ? 'The playhead is in this row' : isTimelineRow(row) ? 'Double-click to move the playhead here' : ''"
              @dblclick="goTo(row)"
            >
              {{ tc(row.seconds) }}
            </td>
            <td
              class="meta col-duration"
              :title="row.durationSeconds === null ? '' : row.section === sectionCount(row) ? 'Until the end of the track' : 'Until the next section'"
            >
              <span v-if="row.durationSeconds === null" class="na">-</span>
              <template v-else>{{ tc(row.durationSeconds) }}</template>
            </td>
            <td class="cell cue">
              <input
                v-if="isEditing(row, 'cue')"
                v-model="editText"
                class="cell-input cue-input"
                :class="{ invalid: editInvalid }"
                :maxlength="CUE_MAX_LENGTH"
                :aria-invalid="editInvalid"
                :title="editInvalid ? 'X, X.Y or X.Y.Z, up to 11 characters' : ''"
                aria-label="Cue"
                spellcheck="false"
                autocomplete="off"
                @keydown.enter.prevent="commitEdit(row, 'cue')"
                @keydown.esc.prevent="cancelEdit"
                @keydown.tab.exact.prevent="editNext(row, 'cue', 1)"
                @keydown.shift.tab.prevent="editNext(row, 'cue', -1)"
                @blur="onEditBlur(row, 'cue')"
              />
              <span v-else-if="!row.cue.editable" class="na" title="Cues go on section starts">-</span>
              <button
                v-else
                type="button"
                class="cell-value cue-value"
                :class="{
                  edited: row.cue.edited,
                  placeholder: !row.cue.text && row.cue.action !== 'remove',
                  removed: row.cue.action === 'remove',
                  error: row.cue.invalid,
                  duplicate: row.cue.duplicate,
                }"
                :title="row.cue.duplicate ? 'This number is used more than once on the track' : row.cue.text ? '' : 'Click to add a cue'"
                @click="startEdit(row, 'cue')"
              >
                <template v-if="row.cue.action === 'remove'">{{ row.cue.current }}</template>
                <template v-else>{{ row.cue.text || '+ add cue' }}</template>
              </button>
            </td>
            <td class="cell">
              <input
                v-if="isEditing(row, 'note')"
                v-model="editText"
                class="cell-input note-input"
                aria-label="Note"
                spellcheck="false"
                autocomplete="off"
                @keydown.enter.prevent="commitEdit(row, 'note')"
                @keydown.esc.prevent="cancelEdit"
                @keydown.tab.exact.prevent="editNext(row, 'note', 1)"
                @keydown.shift.tab.prevent="editNext(row, 'note', -1)"
                @blur="onEditBlur(row, 'note')"
              />
              <button
                v-else
                type="button"
                class="cell-value note-value"
                :class="{ edited: row.edited, placeholder: !row.text && row.action !== 'remove', removed: row.action === 'remove' }"
                :title="row.text || 'Click to add a note'"
                @click="startEdit(row, 'note')"
              >
                <template v-if="row.action === 'remove'">{{ row.current }}</template>
                <template v-else>{{ row.text || '+ add note' }}</template>
              </button>
            </td>
            <!-- Two fixed slots, Cue then Note, so a Note badge lines up whether the row has a Cue
                 badge or not. -->
            <td class="changes">
              <span v-for="b in badges(row)" :key="b.part" class="badge-slot" :class="b.part.toLowerCase()">
                <span v-if="b.action" class="badge" :class="b.action" :title="b.title">
                  <span class="part-long">{{ b.part }}</span><span class="part-short">{{ b.part[0] }}</span><span class="badge-action">{{ b.label }}</span>
                </span>
              </span>
            </td>
            <td class="tools">
              <button
                v-if="hasConflict(row)"
                type="button"
                class="icon-btn"
                title="Keep my text and write it over the Designer one"
                aria-label="Keep my text"
                @click="change(`Keep my text at ${tc(row.seconds)}`, () => keepMine(row))"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              </button>
              <button
                v-if="isEdited(row)"
                type="button"
                class="icon-btn"
                :title="hasConflict(row) ? 'Take the Designer values' : 'Revert to the Designer values'"
                aria-label="Revert the row"
                @click="change(`Revert row at ${tc(row.seconds)}`, () => revertRow(row))"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.34-5.66 M4 4v5h5" /></svg>
              </button>
              <button
                type="button"
                class="icon-btn hover-only"
                :disabled="!isTimelineRow(row)"
                :title="isTimelineRow(row) ? 'Move the playhead here' : GUI_ONLY"
                aria-label="Move the playhead here"
                @click="goTo(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18 M7 3h10l-5 5z" /></svg>
              </button>
            </td>
            <td class="layers-cell">
              <button
                v-if="layerCounts[row.id]"
                type="button"
                class="layers-btn"
                :class="{ active: isOpen(row), none: !layerCounts[row.id].total }"
                :aria-expanded="isOpen(row)"
                :aria-label="`Layers in section ${row.section}`"
                :title="layerButtonTitle(row)"
                @click="toggleLayers(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l8 4.5-8 4.5-8-4.5z M4 13l8 4.5 8-4.5" /></svg>
                <span>{{ layerCounts[row.id].total }}</span>
                <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path :d="isOpen(row) ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'" /></svg>
              </button>
            </td>
          </tr>
          <tr v-if="isOpen(row) && layerCounts[row.id]" class="layers-row">
            <td colspan="9">
              <SectionLayers
                :entry="layerEntry(row) ?? { loading: true }"
                :section="row.section"
                v-bind="layerPanel(row)"
                :tc="tc"
                :mute-known="muteKnown(row)"
                @retry="loadLayers(row)"
                @use-as-note="(text) => change(`Use as note in section ${row.section}`, () => setNote(row, text))"
              />
            </td>
          </tr>
          </template>
          </template>
        </tbody>
      </table>

      <div v-else class="empty-state">
        <template v-if="!snapshot">No track data</template>
        <template v-else-if="listErrors.length">{{ listErrors[0] }}</template>
        <template v-else-if="allTracks && !filtering">No tracks in the project</template>
        <p v-else-if="filtering" class="empty-filters">
          No rows match the filters.
          <button type="button" class="link-btn" @click="quick = []; filter = ''">Clear filters</button>
        </p>
        <template v-else>No sections, cues or notes on this track</template>
      </div>
    </div>

    <!-- Floats over the list, so nothing moves when it appears. -->
    <SelectionBar
      v-if="selectedRows.length"
      :count="selectedRows.length"
      :tracks="selectedTracks"
      :open="openAction"
      :remove-counts="removeCounts"
      @toggle="toggleAction"
      @remove="removeSelected"
      @deselect="clearSelection"
    />
    <!-- Clicking anywhere outside the open Remove menu closes it. -->
    <div v-if="openAction === 'remove'" class="menu-backdrop" @pointerdown="openAction = ''" />

    <PopPanel
      v-if="openAction === 'cues'"
      title="Fill cues"
      :count="selectedRows.length"
      sheet
      :apply-label="`Fill (${cuePlan.items.length})`"
      :apply-disabled="!canFillCues"
      @close="openAction = ''"
      @apply="applyCueFill"
    >
      <CueFillForm
        :settings="cueFill"
        :plan="cuePlan"
        :previous-label="previousLabel"
        :spans-tracks="selectedTracks > 1"
      />
    </PopPanel>

    <PopPanel
      v-if="openAction === 'notes'"
      title="Fill notes"
      :count="selectedRows.length"
      sheet
      :apply-label="`Fill (${fillItems.length})`"
      :apply-disabled="!canFill"
      @close="openAction = ''"
      @apply="applyFill"
    >
      <NoteFillForm
        :settings="fill"
        v-model:paste-text="pasteText"
        :plan="fillPlan"
        :paste-plan="pastePlan"
        :errors="fillErrorList"
        :rows="selectedRows"
        :media="mediaWanted ? mediaStatus : null"
        @submit="applyFill"
        @retry-media="retryMedia"
      />
    </PopPanel>

    <footer class="action-bar">
      <div class="status">
        <span v-if="listErrors.length" class="status-error" :title="listErrors[0]">{{ listErrors[0] }}</span>
        <template v-else-if="hasDraft">
          <!-- All tracks: which tracks have changes, e.g. "5 changes on 2 tracks: Act 1 (3), Encore (2)". -->
          <span v-if="allTracks" class="status-tracks" :title="changesText(counts.changed)">{{ changesText(counts.changed) }}</span>
          <template v-else>
          <span v-if="statusParts(counts.cue).length">
            Cues:
            <template v-for="([label, n], i) in statusParts(counts.cue)" :key="label">{{ i ? ', ' : '' }}{{ label }} <b>{{ n }}</b></template>
          </span>
          <span v-if="statusParts(counts.cue).length && statusParts(counts.note).length" class="status-sep" />
          <span v-if="statusParts(counts.note).length">
            Notes:
            <template v-for="([label, n], i) in statusParts(counts.note)" :key="label">{{ i ? ', ' : '' }}{{ label }} <b>{{ n }}</b></template>
          </span>
          </template>
          <span v-if="counts.cue.conflict + counts.note.conflict" class="status-error" title="Changed in Designer while edited: not written">
            Conflicts: {{ counts.cue.conflict + counts.note.conflict }}
          </span>
          <span v-if="counts.invalidCues" class="status-error" title="Cue format: X, X.Y or X.Y.Z, up to 11 characters">Bad cues: {{ counts.invalidCues }}</span>
          <span v-if="counts.duplicateCues" class="status-warn" title="The same cue number more than once on the track">Duplicates: {{ counts.duplicateCues }}</span>
        </template>
        <span v-else class="status-note">Click a cue or note to edit it, Tab moves to the next one</span>
        <!-- Undo the last change and drop them all, side by side. Undo stays after Discard, to undo it. -->
        <span v-if="lastUndo || hasDraft" class="draft-links">
          <button
            v-if="lastUndo"
            type="button"
            class="link-btn"
            :disabled="lastUndo.blocked"
            :title="lastUndo.blocked ? `The last change here, ${lastUndo.label}, also changed other tracks: undo it in All tracks` : `Undo: ${lastUndo.label}`"
            :aria-label="`Undo ${lastUndo.label}`"
            @click="undoLast"
          >
            Undo
          </button>
          <button v-if="hasDraft" type="button" class="link-btn" title="Drop all unsaved edits" @click="discard">Discard</button>
        </span>
      </div>
      <button type="button" class="btn-primary" :disabled="!canApply" @click="apply">
        {{ applying ? 'Writing...' : counts.toWrite ? `Apply (${counts.toWrite})` : 'Apply' }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.section-editor {
  container: sections / inline-size;
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
/* Left: what the table shows (search, Replace, Show filters). Right: actions on Designer and the
   selection. The first column holds the search and Replace with fields: 260px, giving up width
   down to 120px before the buttons in the second column would have to. */
.top {
  display: grid;
  grid-template-columns: minmax(120px, 260px) minmax(min-content, 1fr);
  align-items: center;
  gap: 8px 10px;
  padding: 12px 16px 8px;
}
.toolbar,
.replace-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.filter {
  min-width: 0;
}
.spacer {
  flex: 1 0 0;
}
.group-label {
  flex: none;
  margin-left: 6px;
  color: #888888;
  font-size: 11px;
}
/* Show filters: one joined group, the height and corners of the other toolbar buttons. */
.seg {
  flex: none;
  display: inline-flex;
  height: 30px;
  box-sizing: border-box;
  padding: 2px;
  gap: 2px;
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid #3a3a3a;
  border-radius: 6px;
}
.seg button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: #9c9c9c;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}
.seg button:hover {
  color: #f2f2f2;
}
.seg button.on {
  background: #3a3a3a;
  color: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}
.seg button:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px #0a84ff;
}
.seg svg {
  display: none;
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.seg-count {
  color: #9c9c9c;
  font-variant-numeric: tabular-nums;
}
.seg button.on .seg-count {
  color: #ffffff;
}
/* Zero width of its own, so a long hint never widens the grid column; it takes what is left. */
.replace-hint {
  flex: 1 1 0;
  width: 0;
  overflow: hidden;
  color: #888888;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ghost {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  background: transparent;
  border: 1px solid #333333;
  border-radius: 6px;
  color: #aeaeae;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}
.ghost:hover:not(:disabled) {
  border-color: #555555;
  background: #1f1f1f;
  color: #ffffff;
}
.ghost.active {
  border-color: #0a84ff;
  background: rgba(10, 132, 255, 0.15);
  color: #ffffff;
}
.ghost:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.ghost:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.ghost svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* Raised toolbar buttons (a modifier, so the other .ghost buttons stay flat): a light fill that
   stands out from the see-through background. */
.ghost.raised,
.ghost.pick {
  background: rgba(255, 255, 255, 0.06);
  border-color: #3a3a3a;
  color: #d4d4d4;
}
.ghost.raised svg {
  color: #aeaeae;
}
.ghost.raised:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  border-color: #555555;
  color: #ffffff;
}
.ghost.raised:hover:not(:disabled) svg {
  color: #ffffff;
}
.ghost.raised.active,
.ghost.raised.active:hover:not(:disabled) {
  background: rgba(10, 132, 255, 0.15);
  border-color: #0a84ff;
  color: #ffffff;
}
.ghost.raised.playhead svg,
.ghost.raised.playhead:hover:not(:disabled) svg {
  color: #34c759;
}
/* Selection actions: blue tint. */
.ghost.pick {
  background: rgba(10, 132, 255, 0.12);
  border-color: rgba(10, 132, 255, 0.45);
  color: #ffffff;
}
.ghost.pick svg {
  color: #0a84ff;
}
.ghost.pick:hover:not(:disabled) {
  background: rgba(10, 132, 255, 0.22);
  border-color: #0a84ff;
  color: #ffffff;
}
.table-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 16px 12px;
}
/* Room for the selection bar, so it never covers the last rows. */
.table-wrap.has-bar {
  padding-bottom: 64px;
}
/* Fixed layout: widths come from the header, so editing a cell never moves the columns. */
.section-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.section-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  /* Nearly solid: rows scrolling under the sticky header must not show through. */
  background: rgba(26, 26, 26, 0.92);
  color: #888888;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid #2e2e2e;
}
.section-table td {
  height: 32px;
  padding: 0 10px;
  border-bottom: 1px solid #222222;
  white-space: nowrap;
}
.section-table tbody tr {
  transition: background 0.15s ease;
}
/* Row tints are translucent, so the window background shows through them. */
.section-table tbody tr:hover {
  background: rgba(255, 255, 255, 0.05);
}
.section-table tbody tr.selected {
  background: rgba(10, 132, 255, 0.1);
}
/* The row under the playhead: a green edge and time, apart from the blue selection and the
   yellow edits. */
.section-table tbody tr.playhead > td.check {
  box-shadow: inset 3px 0 0 #34c759;
}
.section-table tbody tr.playhead > td.time {
  color: #34c759;
}
.section-table tbody tr.flash {
  animation: row-flash 1.2s ease-out;
}
@keyframes row-flash {
  from {
    background: rgba(52, 199, 89, 0.25);
  }
}
.section-table .check {
  width: 36px;
  padding: 0 4px 0 10px;
}
/* The whole cell starts a drag selection, not only the 16px box. */
.section-table td.check {
  cursor: pointer;
  user-select: none;
}
.check > * {
  vertical-align: middle;
}
.num {
  width: 64px;
  color: #9c9c9c;
}
.col-time,
.col-duration {
  width: 104px;
}
.col-cue {
  width: 110px;
}
/* Fits the widest pair: CUE CONFLICT in the Cue slot and NOTE CONFLICT. */
.col-changes {
  width: 200px;
}
.col-tools {
  width: 56px;
}
.col-layers {
  width: 88px;
}
/* The Layers header is a button: it expands or collapses every section. Looks like the header
   text, with a chevron. */
.th-btn {
  display: inline-flex;
  align-items: center;
  /* Icon only in a narrow table: on the baseline it made the header (and every row) 2px lower. */
  vertical-align: middle;
  gap: 4px;
  padding: 2px 4px;
  margin: -2px -4px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  transition: all 0.2s ease;
}
.th-btn:hover,
.th-btn.active {
  color: #ffffff;
}
.th-btn:hover {
  background: #1f1f1f;
}
.th-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.th-btn svg {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.th-chevron {
  width: 10px;
  height: 10px;
}
.th-icon {
  width: 13px;
  height: 13px;
}
/* Centred: the header sits over the buttons, which differ in width (count, chevron). */
.section-table td.layers-cell,
.section-table th.col-layers {
  padding-left: 8px;
  padding-right: 8px;
  text-align: center;
}
.section-table tbody tr.open {
  background: rgba(255, 255, 255, 0.03);
}
.section-table tbody tr.open.selected {
  background: rgba(10, 132, 255, 0.14);
}
.section-table tbody tr.layers-row,
.section-table tbody tr.layers-row:hover {
  background: transparent;
}
.section-table tr.layers-row > td {
  height: auto;
  padding: 0;
  white-space: normal;
}
.layers-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  background: transparent;
  border: 1px solid #333333;
  border-radius: 6px;
  color: #aeaeae;
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: all 0.2s ease;
}
.layers-btn:hover {
  border-color: #555555;
  background: #1f1f1f;
  color: #ffffff;
}
.layers-btn.active {
  border-color: #0a84ff;
  background: rgba(10, 132, 255, 0.15);
  color: #ffffff;
}
/* No layers: a quieter text colour instead of opacity, which made the button vanish over the
   see-through window in Designer. */
.layers-btn.none:not(.active) {
  color: #888888;
}
.layers-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.layers-btn svg {
  flex: none;
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.layers-btn svg.chevron {
  width: 10px;
  height: 10px;
  stroke-width: 2;
}
.meta {
  color: #9c9c9c;
}
.time {
  cursor: default;
  user-select: none;
}
.section-table .cell {
  overflow: hidden;
}
.na {
  color: #555555;
}
.cell-value {
  display: block;
  width: calc(100% + 7px);
  height: 24px;
  margin-left: -7px;
  padding: 0 6px;
  overflow: hidden;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  color: #f2f2f2;
  font: inherit;
  font-weight: 500;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: text;
  transition: all 0.2s ease;
}
.cue-value {
  font-weight: 600;
}
.cell-value:hover {
  border-color: #3a3a3a;
  background: #181818;
}
.cell-value:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.cell-value.placeholder {
  color: #888888;
  font-weight: 400;
}
.cell-value.edited {
  color: #ffd60a;
}
.cell-value.removed {
  color: #888888;
  text-decoration: line-through;
}
.cell-value.duplicate {
  text-decoration: underline dashed #ffd60a;
  text-underline-offset: 3px;
}
.cell-value.error {
  color: #ef4444;
}
.cell-input {
  width: calc(100% + 7px);
  height: 24px;
  margin-left: -7px;
  padding: 0 6px;
  background: #181818;
  border: 1px solid #0a84ff;
  border-radius: 4px;
  color: #ffffff;
  font: inherit;
  font-weight: 500;
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.3);
}
.cell-input:focus {
  outline: none;
}
.cell-input.invalid {
  border-color: #ef4444;
  box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.25);
}
.changes {
  overflow: hidden;
}
.badge {
  display: inline-block;
  margin-right: 4px;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.3px;
}
.badge-action {
  margin-left: 4px;
}
/* The Cue slot keeps its width when empty, so Note badges line up down the column. */
.badge-slot {
  display: inline-block;
  vertical-align: middle;
}
.badge-slot.cue {
  width: 92px;
}
.part-short {
  display: none;
}
.badge.new {
  background: rgba(10, 132, 255, 0.15);
  color: #0a84ff;
}
.badge.change {
  border-color: rgba(255, 214, 10, 0.55);
  color: #ffd60a;
}
.badge.remove {
  background: #2a2a2a;
  color: #aeaeae;
}
.badge.conflict {
  border-color: #ef4444;
  color: #ef4444;
  cursor: help;
}
.tools {
  text-align: right;
}
.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-left: 2px;
  /* No browser button padding: it would push the 14px icon off centre. */
  padding: 0;
  vertical-align: middle;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #9c9c9c;
  cursor: pointer;
  transition: all 0.2s ease;
}
.icon-btn:hover:not(:disabled) {
  background: #333333;
  color: #ffffff;
}
.icon-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.icon-btn svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
  stroke-linecap: round;
}
/* Go shows on the hovered or focused row only, so the list stays calm. */
.icon-btn.hover-only {
  opacity: 0;
}
tr:hover .icon-btn.hover-only:not(:disabled),
.icon-btn.hover-only:focus-visible {
  opacity: 1;
}
tr:hover .icon-btn.hover-only:disabled {
  opacity: 0.4;
}
.label-short {
  display: none;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}
.empty-state {
  display: grid;
  place-items: center;
  height: 100%;
  min-height: 120px;
  color: #888888;
  font-size: 12px;
  text-align: center;
}
.empty-filters {
  display: flex;
  gap: 8px;
  margin: 0;
}

/* --- All tracks: a header row per track group --- */
/* Room for the collapse-all toggle and the label. */
.section-table.all-tracks .num {
  width: 100px;
}
/* 20px, the size of the group chevrons under it; the negative margins keep the header height. */
.collapse-all {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin: -4px 4px -4px 0;
  padding: 0;
  vertical-align: middle;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: #aeaeae;
  cursor: pointer;
  transition: all 0.2s ease;
}
.collapse-all:hover {
  background: #1f1f1f;
  color: #ffffff;
}
.collapse-all:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.collapse-all svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* Translucent tint: the see-through window shows through it. */
.section-table tbody tr.group-row {
  background: rgba(255, 255, 255, 0.045);
  cursor: pointer;
  transition: background 0.2s ease;
}
.section-table tbody tr.group-row:hover {
  background: rgba(255, 255, 255, 0.07);
}
.section-table tbody tr.group-row:hover .group-toggle {
  color: #ffffff;
}
.section-table tr.group-row > td.check,
.section-table tr.group-row .open-track {
  cursor: default;
}
.section-table tr.group-row > td {
  height: 36px;
  border-bottom: 1px solid #2e2e2e;
}
.section-table td.group-cell {
  overflow: hidden;
}
.group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.group-toggle {
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: #aeaeae;
  cursor: pointer;
  transition: all 0.2s ease;
}
.group-toggle:hover {
  background: #1f1f1f;
  color: #ffffff;
}
.group-toggle:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.group-toggle svg {
  width: 10px;
  height: 10px;
  fill: currentColor;
  transition: transform 0.18s ease;
}
.group-toggle.open svg {
  transform: rotate(90deg);
}
.group-name {
  min-width: 0;
  overflow: hidden;
  color: #f2f2f2;
  font-size: 12px;
  font-weight: 700;
  text-overflow: ellipsis;
}
.group-meta {
  flex: none;
  color: #9c9c9c;
  font-size: 11px;
}
.meta-short {
  display: none;
}
.tag-timeline,
.group-changes {
  flex: none;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
}
.tag-timeline {
  background: #0a84ff;
  color: #ffffff;
  letter-spacing: 0.3px;
}
.group-changes {
  background: rgba(255, 214, 10, 0.12);
  color: #ffd60a;
}
/* A small ghost button at the right end; an icon alone in a narrow window. */
.open-track {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 24px;
  margin-left: auto;
  padding: 0 8px;
  background: transparent;
  border: 1px solid #333333;
  border-radius: 6px;
  color: #aeaeae;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}
.open-track:hover {
  border-color: #555555;
  background: #1f1f1f;
  color: #ffffff;
}
.open-track:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.open-track svg {
  display: none;
  flex: none;
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.section-table tr.empty-row > td {
  color: #888888;
}
.status-tracks {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Under the selection bar (z-index 4) and its menu: a click anywhere else closes the menu. */
.menu-backdrop {
  position: absolute;
  inset: 0;
  z-index: 3;
}

/* --- Action bar --- */
.action-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 52px;
  padding: 0 16px;
  border-top: 1px solid #2a2a2a;
}
.status {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  overflow: hidden;
  color: #9c9c9c;
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.status b {
  color: #ffffff;
}
.status-sep {
  flex: none;
  width: 1px;
  height: 14px;
  background: #333333;
}
.status-error {
  color: #ef4444;
  overflow: hidden;
  text-overflow: ellipsis;
}
.status-warn {
  color: #ffd60a;
}
.status-note {
  color: #888888;
  overflow: hidden;
  text-overflow: ellipsis;
}
.link-btn {
  flex: none;
  padding: 0;
  background: none;
  border: none;
  border-radius: 4px;
  color: #d4d4d4;
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  transition: color 0.2s ease;
}
.link-btn:hover:not(:disabled) {
  color: #f2f2f2;
}
.link-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.link-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.btn-primary {
  flex: none;
  margin-left: auto;
  background: #0a84ff;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  border: none;
  border-radius: 6px;
  padding: 8px 16px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s ease;
}
.draft-links {
  flex: none;
  display: inline-flex;
  gap: 12px;
}
.btn-primary:hover:not(:disabled) {
  background: #0060d1;
}
.btn-primary:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px #0a84ff;
}
.btn-primary:disabled {
  background: #3a3a3a;
  color: #777777;
  cursor: not-allowed;
}

.scrollable::-webkit-scrollbar {
  width: 6px;
}
.scrollable::-webkit-scrollbar-track {
  background: transparent;
}
.scrollable::-webkit-scrollbar-thumb {
  background: #333333;
  border-radius: 3px;
}
.scrollable::-webkit-scrollbar-thumb:hover {
  background: #555555;
}

/* Below the width of the fully labelled toolbar (~1050px): the actions on the right keep only their
   icons and the Select label hides; the search side keeps its labels. */
@container sections (max-width: 1100px) {
  .toolbar .action .btn-label,
  .select-label {
    display: none;
  }
}

/* Medium width: every toolbar button keeps only its icon (the filters keep their count too), the
   group labels hide, and the toolbar fits one row. */
@container sections (max-width: 820px) {
  .icon-text .btn-label,
  .group-label,
  .seg-label {
    display: none;
  }
  .seg svg {
    display: block;
  }
  .seg button {
    gap: 5px;
    padding: 0 8px;
  }
}

/* Below 900px the Changes badges show the part only (the colour tells the action, the title the
   full text), so the wider Changes column does not take room from Note. */
@container sections (max-width: 900px) {
  /* The wide table has room for Duration; below 900px it would squeeze Note, so it hides. As a
     zero-width column, not display: none: a row spanning every column (a track header, a layers
     panel) would otherwise leave an empty column at the end of the other rows. */
  .section-table .col-duration {
    width: 0;
    padding: 0;
    visibility: hidden;
  }
  .col-changes {
    width: 120px;
  }
  .badge-action {
    display: none;
  }
  .badge-slot.cue {
    width: 44px;
  }
}

/* Compact table: the full columns take ~580px, so below 780px Note would be squeezed under ~170px.
   The compact ones take ~370px. The layers button keeps its size, only the chevron hides.
   Paddings around the toolbar, table and action bar stay the same at every width (down to 560px),
   so nothing shifts when a breakpoint is crossed. The selection bar and the Fill cues sheet adapt
   in their own components. */
@container sections (max-width: 780px) {
  .section-table th,
  .section-table td {
    padding-left: 6px;
    padding-right: 6px;
  }
  /* Same left padding as the full table, so the checkboxes do not move when it switches. */
  .section-table .check {
    width: 30px;
    padding: 0 2px 0 10px;
  }
  .num {
    width: 30px;
  }
  /* All tracks: the collapse-all toggle alone in place of #. */
  .section-table.all-tracks .num {
    width: 36px;
  }
  .collapse-all {
    margin-right: 0;
  }
  .meta-long,
  .open-label {
    display: none;
  }
  .meta-short {
    display: inline;
  }
  .open-track {
    width: 24px;
    padding: 0;
  }
  .open-track svg {
    display: block;
  }
  .label-long {
    display: none;
  }
  .label-short {
    display: inline;
  }
  .col-time {
    width: 84px;
  }
  .col-cue {
    width: 60px;
  }
  .col-changes {
    width: 64px;
  }
  .col-tools {
    width: 48px;
  }
  /* Fits the button without its chevron (~43px) and the cell padding. */
  .col-layers {
    width: 60px;
  }
  .layers-btn svg.chevron {
    display: none;
  }
  /* C / N: "CUE" and "NOTE" side by side do not fit the compact column. */
  .badge {
    margin-right: 0;
    padding: 2px 5px;
  }
  .part-long {
    display: none;
  }
  .part-short {
    display: inline;
  }
  .badge-slot.cue {
    width: 22px;
  }
}
</style>
