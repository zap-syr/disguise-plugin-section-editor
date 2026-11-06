<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, reactive, ref, watch } from 'vue'
import TextField from '../../components/ui/TextField.vue'
import CheckBox from '../../components/ui/CheckBox.vue'
import NumberStepper from '../../components/ui/NumberStepper.vue'
import SegmentedControl from '../../components/ui/SegmentedControl.vue'
import CueFillForm from './CueFillForm.vue'
import SectionLayers from './SectionLayers.vue'
import { useTimeline } from '../../composables/useTimeline.js'
import { useToast } from '../../composables/useToast.js'
import { useToolSettings } from '../../composables/useToolSettings.js'
import { formatTimecode } from '../../utils/timecode.js'
import { BEAT_EPS, sectionIndexAt } from '../../utils/sections.js'
import {
  buildSectionList, buildNoteOps, buildCueOps, summarize, settledParts, normalizeNote, normalizeCue, shownCue, NO_DRAFT,
  buildFill, fillErrors, buildReplace, DEFAULT_FILL, FILL_TOKENS, buildCueFill, DEFAULT_CUE_FILL,
  sectionRange, countLayers, layerSummary, beatToSeconds,
} from './sectionPlan.js'
import { isValidCue, CUE_MAX_LENGTH } from './cueNumbers.js'
import { migrateSettings } from './migrate.js'
import { writeNotes, writeCues, jumpToBeat, readSectionLayers } from './sectionEditorService.js'

migrateSettings()

const { snapshot, loading, refresh } = useTimeline()
const { show: showToast } = useToast()
const applying = ref(false)
const filter = ref('')

const isGuiTrack = computed(() => !!snapshot.value?.track?.isGui)
const GUI_ONLY = 'Only for the track open in the timeline'

// --- Draft: per track, for this session only ---

const draftsByTrack = reactive({})
const trackKey = computed(() => snapshot.value?.track?.path ?? '')
const draft = computed(() => draftsByTrack[trackKey.value] ?? NO_DRAFT)

// The per-track object of a reactive map, created when missing. Read back through the map:
// `map[k] ??= {}` returns the plain object, and changes to it would not update the view.
function slotOf(map, key) {
  if (!map[key]) map[key] = {}
  return map[key]
}

function editableDraft() {
  return slotOf(draftsByTrack, trackKey.value)
}

const list = computed(() => buildSectionList(snapshot.value, draft.value))
const counts = computed(() => summarize(list.value))
const hasDraft = computed(() => Object.keys(draft.value).length > 0)

// Every refresh drops edits that Designer already matches (after Apply, or the same text typed there).
watch(snapshot, (s) => {
  const d = s?.track && draftsByTrack[s.track.path]
  if (!d) return
  for (const { key, part } of settledParts(buildSectionList(s, d), d)) {
    delete d[key][part]
    if (!d[key].note && !d[key].cue) delete d[key]
  }
})

// --- Layers of a section: counts from the snapshot, details read on demand when a row is opened ---

const layersByTrack = reactive({}) // track -> row key -> { loading, error, layers, truncated }
const openByTrack = reactive({}) // track -> row key -> true
const layerEntries = computed(() => layersByTrack[trackKey.value] ?? {})
const openLayers = computed(() => openByTrack[trackKey.value] ?? {})

const layerCounts = computed(() => {
  const s = snapshot.value
  const counts = {}
  for (const row of list.value.rows) {
    const range = sectionRange(s, row)
    if (range) counts[row.key] = countLayers(s.layerSpans, range)
  }
  return counts
})

function layerButtonTitle(row) {
  const c = layerCounts.value[row.key]
  return `${layerSummary(c)} in this section${snapshot.value?.layersTruncated ? ' (partial: too many layers)' : ''}`
}

async function loadLayers(row) {
  const s = snapshot.value
  const range = sectionRange(s, row)
  if (!range) return
  const track = s.track.path
  const entries = slotOf(layersByTrack, track)
  // Old details stay on screen while they are re-read, so the panel does not jump.
  entries[row.key] = { ...entries[row.key], loading: true, error: '' }
  try {
    const result = await readSectionLayers(track, range.startBeat, range.endBeat)
    entries[row.key] = { loading: false, error: '', ...result }
  } catch (e) {
    entries[row.key] = { loading: false, error: e.message, layers: null }
  }
}

function toggleLayers(row) {
  const open = slotOf(openByTrack, trackKey.value)
  if (open[row.key]) {
    delete open[row.key]
    return
  }
  open[row.key] = true
  if (!layerEntries.value[row.key]) loadLayers(row)
}

// A refresh (focus, button, track change, Apply) may follow changes on the timeline: the cached
// details are dropped and the open sections read again.
watch(snapshot, (s) => {
  const entries = s?.track && layersByTrack[s.track.path]
  if (!entries) return
  const open = openByTrack[s.track.path] ?? {}
  for (const key of Object.keys(entries)) if (!open[key]) delete entries[key]
  for (const row of buildSectionList(s).rows) if (open[row.key]) loadLayers(row)
})

function layerPanel(row) {
  const range = sectionRange(snapshot.value, row)
  return {
    range,
    startSeconds: row.seconds,
    endSeconds: beatToSeconds(snapshot.value, range.endBeat),
  }
}

function useAsNote(row, text) {
  setNote(row, text)
}

// Filtering hides rows with neither a cue nor a note: only text can match. Layer names and media
// count too, for the sections whose layers were already read.
const visibleRows = computed(() => {
  const q = filter.value.trim().toLowerCase()
  if (!q) return list.value.rows
  return list.value.rows.filter((r) => {
    const layers = (layerEntries.value[r.key]?.layers ?? []).map((l) => `${l.name}\n${l.media ?? ''}`).join('\n')
    if (r.action === 'empty' && r.cue.action === 'empty' && !layers) return false
    return `${r.text}\n${r.current ?? ''}\n${r.cue.text}\n${r.cue.current ?? ''}\n${layers}`.toLowerCase().includes(q)
  })
})

// The original text is kept from the first edit: it is what Designer had when editing started.
function setPart(row, part, value, current) {
  const d = editableDraft()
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
  const d = editableDraft()
  if (!d[row.key]) return
  delete d[row.key][part]
  if (!d[row.key].note && !d[row.key].cue) delete d[row.key]
}

function revertRow(row) {
  delete editableDraft()[row.key]
}

// Conflict: the value changed in Designer meanwhile. Keep mine writes over the new Designer value.
function keepMine(row) {
  const entry = editableDraft()[row.key]
  if (entry?.note && row.action === 'conflict') entry.note.original = row.current ?? ''
  if (entry?.cue && row.cue.action === 'conflict') entry.cue.original = row.cue.current ?? ''
}

function discard() {
  delete draftsByTrack[trackKey.value]
  editing.value = null
}

const hasConflict = (row) => row.action === 'conflict' || row.cue.action === 'conflict'
const isEdited = (row) => row.edited || row.cue.edited

// --- Selection: per track, keyed like the draft. Actions use the selected rows the filter shows ---

const selectedByTrack = reactive({})
const selected = computed(() => selectedByTrack[trackKey.value] ?? {})
const selectedRows = computed(() => visibleRows.value.filter((r) => selected.value[r.key]))

function editableSelection() {
  return slotOf(selectedByTrack, trackKey.value)
}

// Shift+click selects every row between the last clicked one and this one.
let lastToggled = null
function toggleRow(row, value, event) {
  const rows = visibleRows.value
  const index = rows.indexOf(row)
  const anchor = event?.shiftKey && lastToggled !== null ? rows.findIndex((r) => r.key === lastToggled) : -1
  const [from, to] = anchor >= 0 ? [Math.min(anchor, index), Math.max(anchor, index)] : [index, index]
  const s = editableSelection()
  for (let i = from; i <= to; i++) {
    if (value) s[rows[i].key] = true
    else delete s[rows[i].key]
  }
  lastToggled = row.key
}

// Drag over the checkboxes: the first row sets the mode (select or clear) and every row between it
// and the row under the pointer follows, so a fast move skips nothing and moving back shrinks the
// range. Near the list edges it scrolls. The row is found by position on every frame, because rows
// scrolling under a still pointer fire no pointer events.
const tableWrap = ref(null)
let drag = null // { mode, from, base, last, x, y, t }
let dragFrame = 0
const DRAG_EDGE = 36

function onCheckDown(row, event) {
  if (event.button !== 0) return
  // No focus or text selection while dragging; the checkbox click that follows is ignored.
  event.preventDefault()
  if (event.shiftKey) {
    toggleRow(row, !selected.value[row.key], event)
    return
  }
  drag = {
    mode: !selected.value[row.key],
    from: visibleRows.value.indexOf(row),
    base: { ...selected.value },
    last: null,
    x: event.clientX,
    y: event.clientY,
  }
  dragTo(row.key)
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)
  window.addEventListener('blur', endDrag)
  dragFrame = requestAnimationFrame(dragTick)
}

// Hit-tests right away too: a quick flick can end before the next frame.
function onDragMove(event) {
  drag.y = event.clientY
  dragHitTest()
}

function dragTo(key) {
  const rows = visibleRows.value
  const to = rows.findIndex((r) => r.key === key)
  if (to < 0) return
  const s = editableSelection()
  for (const k of Object.keys(s)) if (!drag.base[k]) delete s[k]
  for (const k of Object.keys(drag.base)) s[k] = true
  for (let i = Math.min(drag.from, to); i <= Math.max(drag.from, to); i++) {
    if (drag.mode) s[rows[i].key] = true
    else delete s[rows[i].key]
  }
  drag.last = key
}

// The visible part of the list body: below the sticky header, above the floating selection bar.
function listBounds(wrap) {
  const box = wrap.getBoundingClientRect()
  return {
    top: box.top + (wrap.querySelector('thead')?.offsetHeight ?? 0),
    bottom: box.bottom - (selectedRows.value.length ? 64 : 0),
  }
}

function dragHitTest() {
  const wrap = tableWrap.value
  if (!drag || !wrap) return
  const { top, bottom } = listBounds(wrap)
  const y = Math.min(Math.max(drag.y, top + 1), bottom - 1)
  const tr = document.elementFromPoint(drag.x, y)?.closest('tr[data-key]')
  if (tr && tr.dataset.key !== drag.last) dragTo(tr.dataset.key)
}

// Scroll speed grows with the depth into the edge zone, up to ~1.5 px/ms. It is time-based, so a
// low frame rate does not slow it down; long frames are capped so the list never jumps far.
function dragTick(now) {
  if (!drag) return
  const wrap = tableWrap.value
  const dt = Math.min(100, drag.t ? now - drag.t : 16)
  drag.t = now
  if (wrap) {
    const { top, bottom } = listBounds(wrap)
    const depth = drag.y < top + DRAG_EDGE ? drag.y - top - DRAG_EDGE : drag.y > bottom - DRAG_EDGE ? drag.y - bottom + DRAG_EDGE : 0
    if (depth) wrap.scrollTop += Math.sign(depth) * Math.min(1.5, Math.abs(depth) / 48) * dt
    dragHitTest()
  }
  dragFrame = requestAnimationFrame(dragTick)
}

function endDrag() {
  cancelAnimationFrame(dragFrame)
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', endDrag)
  window.removeEventListener('pointercancel', endDrag)
  window.removeEventListener('blur', endDrag)
  if (drag) lastToggled = drag.last
  drag = null
}

// Mouse clicks are handled on pointerdown; this keeps Space / Enter on a focused checkbox working.
function onCheckToggle(row, value, event) {
  if (event.detail === 0) toggleRow(row, value, event)
}

const allSelected = computed(() => visibleRows.value.length > 0 && selectedRows.value.length === visibleRows.value.length)
// With any row selected, the first click clears the selection; with none it selects all shown rows.
function toggleAll() {
  const s = editableSelection()
  const select = selectedRows.value.length === 0
  for (const row of visibleRows.value) {
    if (select) s[row.key] = true
    else delete s[row.key]
  }
}

function clearSelection() {
  delete selectedByTrack[trackKey.value]
  lastToggled = null
}

function selectRows(rows) {
  clearSelection()
  const s = editableSelection()
  for (const row of rows) s[row.key] = true
}

// Both re-read the track first: the operator has just worked on the Designer timeline.
async function freshSnapshot() {
  try {
    return await refresh()
  } catch (e) {
    showToast(e.message, 'error')
    return null
  }
}

async function selectFromTimeline() {
  const fresh = await freshSnapshot()
  if (!fresh) return
  const range = fresh.selection
  if (!range) {
    showToast('Select a range or layers on the timeline first', 'error')
    return
  }
  const rows = visibleRows.value.filter((r) => r.beat >= range.startBeat - BEAT_EPS && r.beat < range.endBeat - BEAT_EPS)
  if (!rows.length) {
    showToast('No rows inside the timeline selection', 'error')
    return
  }
  selectRows(rows)
}

async function selectFromPlayhead() {
  const fresh = await freshSnapshot()
  if (!fresh?.track?.isGui) return
  const start = fresh.sections.length ? fresh.sections[sectionIndexAt(fresh.sections, fresh.playheadBeat)].beat : 0
  const rows = visibleRows.value.filter((r) => r.beat >= start - BEAT_EPS)
  if (!rows.length) {
    showToast('No rows from the playhead to the end', 'error')
    return
  }
  selectRows(rows)
}

// --- Remove: cues, notes or both of the selected rows ---

const removeOpen = ref(false)
const cueRows = computed(() => selectedRows.value.filter((r) => shownCue(r)))
const noteRows = computed(() => selectedRows.value.filter((r) => r.action !== 'remove' && r.text))
const bothCount = computed(() => selectedRows.value.filter((r) => shownCue(r) || (r.action !== 'remove' && r.text)).length)

function removeCues() {
  for (const row of cueRows.value) {
    if (row.cue.current !== null) setCue(row, '')
    else revertPart(row, 'cue')
  }
}

function removeNotes() {
  for (const row of noteRows.value) {
    if (row.current !== null) setNote(row, '')
    else revertPart(row, 'note')
  }
}

// what: 'cues' | 'notes' | 'both'
function removeSelected(what) {
  if (what !== 'cues') removeNotes()
  if (what !== 'notes') removeCues()
  removeOpen.value = false
}

// --- Fill the notes of the selected rows from a template ---

const fill = useToolSettings('section-editor', DEFAULT_FILL)
const fillOpen = ref(false)
const fillErrorList = computed(() => fillErrors(fill))
const fillPlan = computed(() => buildFill(selectedRows.value, fill))
const fillPreview = computed(() => {
  const texts = fillPlan.value.map((f) => f.text)
  return texts.length > 4 ? `${texts.slice(0, 3).join(', ')}, ... ${texts.at(-1)}` : texts.join(', ')
})
const fillEmptyReason = computed(() =>
  fill.existing === 'skip' && selectedRows.value.every((r) => r.text && r.action !== 'remove')
    ? 'Nothing to fill: every selected row has a note and Skip is on'
    : 'Nothing to fill: {cue} or {text} is empty in the selected rows',
)
const EXISTING_OPTIONS = [
  { value: 'overwrite', label: 'Overwrite', title: 'Replace notes that already have text' },
  { value: 'skip', label: 'Skip', title: 'Keep notes that already have text; they do not take a number' },
]

function openFill() {
  closePopups()
  fillOpen.value = true
  nextTick(() => document.querySelector('.fill-template input')?.focus())
}

function insertToken(token) {
  fill.template += token
  nextTick(() => document.querySelector('.fill-template input')?.focus())
}

function applyFill() {
  if (fillErrorList.value.length || !fillPlan.value.length) return
  for (const { row, text } of fillPlan.value) setNote(row, text)
  fillOpen.value = false
}

// --- Fill the cues of the selected rows with numbers ---

const cueFill = useToolSettings('section-editor-cues', DEFAULT_CUE_FILL)
const cueFillOpen = ref(false)
const cuePlan = computed(() => buildCueFill(selectedRows.value, list.value.rows, cueFill))
const previousLabel = computed(() => {
  const prev = cuePlan.value.previous
  return prev ? `After tag ${prev.text} at ${tc(prev.seconds)}` : ''
})
const canFillCues = computed(() => !cuePlan.value.errors.length && cuePlan.value.items.length > 0)

function openCueFill() {
  closePopups()
  cueFillOpen.value = true
}

function applyCueFill() {
  if (!canFillCues.value) return
  for (const { row, text } of cuePlan.value.items) setCue(row, text)
  cueFillOpen.value = false
}

function closePopups() {
  fillOpen.value = false
  cueFillOpen.value = false
  removeOpen.value = false
}

watch(() => selectedRows.value.length, (n) => {
  if (!n) closePopups()
})

// --- Find (the filter text) and replace in notes, in the selected rows or else in all filtered rows ---

const replaceOpen = ref(false)
const replacement = ref('')
const replaceScope = computed(() => (selectedRows.value.length ? selectedRows.value : visibleRows.value))
const replacePlan = computed(() => buildReplace(replaceScope.value, filter.value, replacement.value))

function applyReplace() {
  for (const { row, text } of replacePlan.value) setNote(row, text)
}

// --- Inline editing: Enter or leaving the cell saves, Tab / Shift+Tab move to the next / previous
// row in the same column, Esc cancels, an empty text removes the note / cue ---

const editing = ref(null) // { key, part: 'note' | 'cue' }
const editText = ref('')
const editInvalid = computed(() => {
  if (editing.value?.part !== 'cue') return false
  const text = normalizeCue(editText.value)
  return text !== '' && !isValidCue(text)
})

const isEditing = (row, part) => editing.value?.key === row.key && editing.value?.part === part
const canEdit = (row, part) => part === 'note' || row.cue.editable

function startEdit(row, part) {
  if (!canEdit(row, part)) return
  editing.value = { key: row.key, part }
  editText.value = part === 'note' ? row.text : shownCue(row)
  nextTick(() => {
    const input = document.querySelector(part === 'note' ? '.note-input' : '.cue-input')
    input?.focus()
    input?.select()
  })
}

function commitEdit(row, part) {
  if (!isEditing(row, part) || editInvalid.value) return
  if (part === 'note') setNote(row, editText.value)
  else setCue(row, editText.value)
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
  const rows = visibleRows.value
  for (let i = rows.findIndex((r) => r.key === row.key) + step; i >= 0 && i < rows.length; i += step) {
    if (canEdit(rows[i], part)) {
      startEdit(rows[i], part)
      return
    }
  }
}

// --- Esc: closes the open popover or menu, else clears the selection. Only reaches the plugin in
// a browser, inside Designer the buttons do the same ---

function onKeydown(event) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (editing.value) return
  if (removeOpen.value || fillOpen.value || cueFillOpen.value) closePopups()
  else if (selectedRows.value.length) clearSelection()
  else return
  event.preventDefault()
}

onActivated(() => window.addEventListener('keydown', onKeydown))
onDeactivated(() => {
  window.removeEventListener('keydown', onKeydown)
  endDrag()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  endDrag()
})

// --- Go to a row: moves the Designer playhead, so only on an explicit action ---

async function goTo(row) {
  if (!isGuiTrack.value) return
  try {
    await jumpToBeat(snapshot.value.track.path, row.beat)
  } catch (e) {
    showToast(e.message, 'error')
  }
}

const fps = computed(() => snapshot.value?.fps ?? 30)
const tc = (seconds) => formatTimecode(seconds, fps.value)

// --- Changes column ---

const ACTION_LABELS = { new: 'new', change: 'change', remove: 'remove', conflict: 'conflict' }

function badges(row) {
  const out = []
  for (const [part, p] of [['Cue', row.cue], ['Note', row]]) {
    if (!ACTION_LABELS[p.action]) continue
    const title = p.action === 'conflict'
      ? `${part} changed in Designer to: ${p.current ?? '(none)'}`
      : `${part} ${ACTION_LABELS[p.action]}`
    out.push({ part, action: p.action, label: ACTION_LABELS[p.action], title })
  }
  return out
}

function statusParts(c) {
  return [['new', c.create], ['change', c.change], ['remove', c.remove]].filter(([, n]) => n)
}

// --- Apply: cues first, then notes, each in chunks ---

const canApply = computed(() =>
  !!snapshot.value?.track && counts.value.toWrite > 0 && !counts.value.invalidCues && !applying.value && !loading.value,
)

function ops(l) {
  return { cues: buildCueOps(l), notes: buildNoteOps(l) }
}

async function apply() {
  applying.value = true
  const shown = JSON.stringify(ops(list.value))
  const done = []
  try {
    // Re-read the track right before writing: cues and notes may have changed in Designer since.
    const fresh = await refresh()
    const freshList = buildSectionList(fresh, draft.value)
    const next = ops(freshList)
    if (JSON.stringify(next) !== shown || summarize(freshList).invalidCues) {
      showToast('The track changed in Designer. Check the list and press again', 'error')
      return
    }
    const path = fresh.track.path
    if (next.cues.length) {
      const r = await writeCues(path, next.cues)
      done.push(`Cues ${[r.set && `written: ${r.set}`, r.removed && `removed: ${r.removed}`].filter(Boolean).join(', ')}`)
    }
    if (next.notes.length) {
      const r = await writeNotes(path, next.notes)
      done.push(`Notes ${[r.set && `written: ${r.set}`, r.removed && `removed: ${r.removed}`].filter(Boolean).join(', ')}`)
    }
    showToast(`${done.join('. ')}. Undo with Ctrl+Z in Designer`)
  } catch (e) {
    // What was written stays written; the refresh below drops it from the draft.
    showToast(done.length ? `${done.join('. ')}. Then failed: ${e.message}` : e.message, 'error', 6000)
  } finally {
    await refresh().catch(() => {})
    applying.value = false
  }
}
</script>

<template>
  <div class="section-editor">
    <div class="toolbar">
      <div class="filter">
        <TextField v-model="filter" clearable :placeholder="replaceOpen ? 'Find in notes' : 'Filter cues and notes'" :aria-label="replaceOpen ? 'Find' : 'Filter'" />
      </div>
      <button
        type="button"
        class="ghost icon-text"
        :class="{ active: replaceOpen }"
        title="Find and replace in the notes"
        aria-label="Find and replace"
        @click="replaceOpen = !replaceOpen"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11l-3-3 M20 17H9l3 3" /></svg>
        <span class="btn-label">Replace</span>
      </button>
      <template v-if="replaceOpen">
        <div class="filter">
          <TextField v-model="replacement" clearable placeholder="Replace with" aria-label="Replace with" />
        </div>
        <button
          type="button"
          class="ghost"
          :disabled="!replacePlan.length"
          :title="filter.trim() ? `Replace in ${selectedRows.length ? 'the selected' : 'the filtered'} notes; check and press Apply` : 'Type the text to find first'"
          @click="applyReplace"
        >
          Replace all ({{ replacePlan.length }})
        </button>
      </template>
      <span class="select-label">Select:</span>
      <button
        type="button"
        class="ghost icon-text"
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
        class="ghost icon-text"
        :disabled="!isGuiTrack"
        :title="isGuiTrack ? 'Select from the section under the playhead to the end of the track' : GUI_ONLY"
        aria-label="Select from playhead"
        @click="selectFromPlayhead"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18 M7 3h10l-5 5z" /></svg>
        <span class="btn-label">From playhead</span>
      </button>
      <span v-if="snapshot?.track" class="count">{{ counts.cues }} cues, {{ counts.notes }} notes</span>
    </div>

    <div ref="tableWrap" class="table-wrap scrollable" :class="{ 'has-bar': selectedRows.length }">
      <table v-if="visibleRows.length" class="section-table">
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
            <th class="num"><span class="label-long">Section</span><span class="label-short" title="Section">#</span></th>
            <th class="col-time">Time</th>
            <th class="col-cue">Cue</th>
            <th>Note</th>
            <th class="col-changes"><span class="label-long">Changes</span><span class="label-short" title="Changes">Chg</span></th>
            <th class="col-tools"><span class="sr-only">Row actions</span></th>
            <th class="col-layers" :title="snapshot?.layersTruncated ? 'Too many layers on the track: counts are partial' : 'Layers playing in the section'">Layers</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row in visibleRows" :key="row.key">
          <tr :data-key="row.key" :class="{ selected: selected[row.key], open: openLayers[row.key] }">
            <td class="check" @pointerdown="onCheckDown(row, $event)">
              <CheckBox
                :model-value="!!selected[row.key]"
                :aria-label="`Select the row at ${tc(row.seconds)}`"
                title="Select. Drag over the boxes or Shift+click for a range"
                @toggle="(value, event) => onCheckToggle(row, value, event)"
              />
            </td>
            <td class="num">{{ row.atSectionStart ? row.section : '' }}</td>
            <td class="meta time" :title="isGuiTrack ? 'Double-click to move the playhead here' : ''" @dblclick="goTo(row)">
              {{ tc(row.seconds) }}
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
            <td class="changes">
              <span v-for="b in badges(row)" :key="b.part" class="badge" :class="b.action" :title="b.title">
                {{ b.part }}<span class="badge-action">{{ b.label }}</span>
              </span>
            </td>
            <td class="tools">
              <button
                v-if="hasConflict(row)"
                type="button"
                class="icon-btn"
                title="Keep my text and write it over the Designer one"
                aria-label="Keep my text"
                @click="keepMine(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              </button>
              <button
                v-if="isEdited(row)"
                type="button"
                class="icon-btn"
                :title="hasConflict(row) ? 'Take the Designer values' : 'Revert to the Designer values'"
                aria-label="Revert the row"
                @click="revertRow(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.34-5.66 M4 4v5h5" /></svg>
              </button>
              <button
                type="button"
                class="icon-btn hover-only"
                :disabled="!isGuiTrack"
                :title="isGuiTrack ? 'Move the playhead here' : GUI_ONLY"
                aria-label="Move the playhead here"
                @click="goTo(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18 M7 3h10l-5 5z" /></svg>
              </button>
            </td>
            <td class="layers-cell">
              <button
                v-if="layerCounts[row.key]"
                type="button"
                class="layers-btn"
                :class="{ active: openLayers[row.key], none: !layerCounts[row.key].total }"
                :aria-expanded="!!openLayers[row.key]"
                :aria-label="`Layers in section ${row.section}`"
                :title="layerButtonTitle(row)"
                @click="toggleLayers(row)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l8 4.5-8 4.5-8-4.5z M4 13l8 4.5 8-4.5" /></svg>
                <span>{{ layerCounts[row.key].total }}</span>
                <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path :d="openLayers[row.key] ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'" /></svg>
              </button>
            </td>
          </tr>
          <tr v-if="openLayers[row.key] && layerCounts[row.key]" class="layers-row">
            <td colspan="8">
              <SectionLayers
                :entry="layerEntries[row.key] ?? { loading: true }"
                :section="row.section"
                v-bind="layerPanel(row)"
                :sections="snapshot.sections"
                :tc="tc"
                :mute-known="isGuiTrack"
                @retry="loadLayers(row)"
                @use-as-note="(text) => useAsNote(row, text)"
              />
            </td>
          </tr>
          </template>
        </tbody>
      </table>

      <div v-else class="empty-state">
        <template v-if="!snapshot">No track data</template>
        <template v-else-if="list.errors.length">{{ list.errors[0] }}</template>
        <template v-else-if="filter.trim()">No cues or notes match the filter</template>
        <template v-else>No sections, cues or notes on this track</template>
      </div>
    </div>

    <!-- Floats over the list, so nothing moves when it appears. -->
    <div v-if="selectedRows.length" class="sel-bar">
      <span class="sel-count">{{ selectedRows.length }}</span>
      <span class="sel-label">selected</span>
      <span class="bar-sep" />
      <button type="button" class="bar-btn" :class="{ active: cueFillOpen }" title="Fill the cues of the selected rows with numbers" @click="cueFillOpen ? (cueFillOpen = false) : openCueFill()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4L7 20 M17 4l-2 16 M4 9h16 M3 15h16" /></svg>
        <span>Fill cues</span>
      </button>
      <button type="button" class="bar-btn" :class="{ active: fillOpen }" title="Fill the notes of the selected rows from a template" @click="fillOpen ? (fillOpen = false) : openFill()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z M13 7l4 4" /></svg>
        <span>Fill notes</span>
      </button>
      <div class="menu-anchor">
        <button
          type="button"
          class="bar-btn"
          :class="{ active: removeOpen }"
          aria-haspopup="menu"
          :aria-expanded="removeOpen"
          aria-label="Remove"
          title="Remove cues, notes or both from the selected rows"
          @click="removeOpen ? (removeOpen = false) : (closePopups(), (removeOpen = true))"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16 M10 7V4h4v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5" /></svg>
          <span class="btn-label">Remove</span>
          <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        </button>
        <div v-if="removeOpen" class="menu" role="menu" aria-label="Remove from the selected rows">
          <div class="menu-title">Remove from {{ selectedRows.length }} {{ selectedRows.length === 1 ? 'row' : 'rows' }}</div>
          <button type="button" role="menuitem" class="menu-item" :disabled="!cueRows.length" @click="removeSelected('cues')">
            <span>Cues only</span><span class="menu-count">{{ cueRows.length }}</span>
          </button>
          <button type="button" role="menuitem" class="menu-item" :disabled="!noteRows.length" @click="removeSelected('notes')">
            <span>Notes only</span><span class="menu-count">{{ noteRows.length }}</span>
          </button>
          <div class="menu-sep" />
          <button type="button" role="menuitem" class="menu-item danger" :disabled="!bothCount" @click="removeSelected('both')">
            <span>Cues and notes</span><span class="menu-count">{{ bothCount }}</span>
          </button>
          <div class="menu-hint">Goes to the draft, then Apply</div>
        </div>
      </div>
      <span class="bar-sep" />
      <button type="button" class="link-btn deselect-text" title="Clear the selection, the rows stay as they are (Esc)" @click="clearSelection">Deselect</button>
      <button type="button" class="icon-btn deselect-icon" aria-label="Deselect" title="Clear the selection, the rows stay as they are (Esc)" @click="clearSelection">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18" /></svg>
      </button>
    </div>
    <!-- Clicking anywhere outside the open menu closes it. -->
    <div v-if="removeOpen" class="menu-backdrop" @pointerdown="removeOpen = false" />

    <div v-if="cueFillOpen" class="pop cue-pop" role="dialog" aria-label="Fill cues">
      <div class="pop-head">
        <button type="button" class="icon-btn pop-back" aria-label="Back" title="Back to the list" @click="cueFillOpen = false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <span class="pop-title">Fill cues</span>
        <span class="pop-tag">{{ selectedRows.length }} {{ selectedRows.length === 1 ? 'row' : 'rows' }}</span>
        <button type="button" class="icon-btn pop-close" aria-label="Close" title="Close (Esc)" @click="cueFillOpen = false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18" /></svg>
        </button>
      </div>
      <div class="pop-scroll scrollable">
        <CueFillForm :settings="cueFill" :plan="cuePlan" :previous-label="previousLabel" />
      </div>
      <div class="pop-foot">
        <span class="pop-hint">Goes to the draft, then Apply</span>
        <button type="button" class="btn-secondary" @click="cueFillOpen = false">Cancel</button>
        <button type="button" class="btn-primary" :disabled="!canFillCues" @click="applyCueFill">
          Fill ({{ cuePlan.items.length }})
        </button>
      </div>
    </div>

    <div v-if="fillOpen" class="pop fill-pop" role="dialog" aria-label="Fill notes">
      <div class="pop-head">
        <span class="pop-title">Fill notes</span>
        <span class="pop-tag">{{ selectedRows.length }} {{ selectedRows.length === 1 ? 'row' : 'rows' }}</span>
        <button type="button" class="icon-btn pop-close" aria-label="Close" title="Close (Esc)" @click="fillOpen = false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18" /></svg>
        </button>
      </div>
      <div class="pop-body">
        <label class="pop-label">Template</label>
        <div class="fill-template" @keydown.enter.prevent="applyFill">
          <TextField v-model="fill.template" placeholder="Panel {n}" :invalid="!normalizeNote(fill.template)" aria-label="Template" />
        </div>
        <div class="tokens">
          <button v-for="t in FILL_TOKENS" :key="t.token" type="button" class="token" :title="t.title" @click="insertToken(t.token)">
            {{ t.token }}
          </button>
        </div>
        <div class="pop-grid">
          <div>
            <label class="pop-label">Start</label>
            <NumberStepper v-model="fill.start" :invalid="!Number.isInteger(fill.start)" aria-label="Start" />
          </div>
          <div>
            <label class="pop-label">Step</label>
            <NumberStepper v-model="fill.step" :invalid="!Number.isInteger(fill.step)" aria-label="Step" />
          </div>
          <div>
            <label class="pop-label">Digits</label>
            <NumberStepper v-model="fill.digits" :min="1" :max="6" :invalid="!(fill.digits >= 1 && fill.digits <= 6)" aria-label="Digits" />
          </div>
        </div>
        <label class="pop-label">Rows with a note</label>
        <SegmentedControl v-model="fill.existing" :options="EXISTING_OPTIONS" />
        <p v-if="fillErrorList.length" class="pop-error">{{ fillErrorList[0] }}</p>
        <p v-else class="pop-preview" :title="fillPreview">{{ fillPlan.length ? fillPreview : fillEmptyReason }}</p>
      </div>
      <div class="pop-foot">
        <span class="pop-hint">Goes to the draft, then Apply</span>
        <button type="button" class="btn-secondary" @click="fillOpen = false">Cancel</button>
        <button type="button" class="btn-primary" :disabled="!!fillErrorList.length || !fillPlan.length" @click="applyFill">
          Fill ({{ fillPlan.length }})
        </button>
      </div>
    </div>

    <footer class="action-bar">
      <div class="status">
        <span v-if="list.errors.length" class="status-error" :title="list.errors[0]">{{ list.errors[0] }}</span>
        <template v-else-if="hasDraft">
          <span v-if="statusParts(counts.cue).length">
            Cues:
            <template v-for="([label, n], i) in statusParts(counts.cue)" :key="label">{{ i ? ', ' : '' }}{{ label }} <b>{{ n }}</b></template>
          </span>
          <span v-if="statusParts(counts.cue).length && statusParts(counts.note).length" class="status-sep" />
          <span v-if="statusParts(counts.note).length">
            Notes:
            <template v-for="([label, n], i) in statusParts(counts.note)" :key="label">{{ i ? ', ' : '' }}{{ label }} <b>{{ n }}</b></template>
          </span>
          <span v-if="counts.cue.conflict + counts.note.conflict" class="status-error" title="Changed in Designer while edited: not written">
            Conflicts: {{ counts.cue.conflict + counts.note.conflict }}
          </span>
          <span v-if="counts.invalidCues" class="status-error" title="Cue format: X, X.Y or X.Y.Z, up to 11 characters">Bad cues: {{ counts.invalidCues }}</span>
          <span v-if="counts.duplicateCues" class="status-warn" title="The same cue number more than once on the track">Duplicates: {{ counts.duplicateCues }}</span>
        </template>
        <span v-else class="status-note">Click a cue or note to edit it, Tab moves to the next one</span>
        <button v-if="hasDraft" type="button" class="link-btn" title="Drop all unsaved edits" @click="discard">Discard</button>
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
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px 8px;
}
.filter {
  flex: 0 1 260px;
  min-width: 0;
}
.select-label {
  flex: none;
  margin-left: 6px;
  color: #888888;
  font-size: 11px;
}
.count {
  margin-left: auto;
  color: #9c9c9c;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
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
.ghost svg,
.bar-btn svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.bar-btn svg.chevron {
  width: 10px;
  height: 10px;
  stroke-width: 2;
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
.col-time {
  width: 104px;
}
.col-cue {
  width: 110px;
}
.col-changes {
  width: 170px;
}
.col-tools {
  width: 56px;
}
.col-layers {
  width: 76px;
}
.section-table td.layers-cell {
  padding: 0 6px;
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
.layers-btn.none:not(.active) {
  opacity: 0.5;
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

/* --- Selection bar: floats bottom centre over the list, above the action bar --- */
.sel-bar {
  position: absolute;
  left: 50%;
  bottom: 64px;
  z-index: 4;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 12px;
  background: #242424;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  white-space: nowrap;
}
.sel-count {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #0a84ff;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sel-label {
  color: #d4d4d4;
  font-size: 12px;
}
.bar-sep {
  width: 1px;
  height: 20px;
  background: #3a3a3a;
}
.bar-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  background: transparent;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  color: #d4d4d4;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}
.bar-btn:hover {
  background: #2a2a2a;
  border-color: #555555;
  color: #ffffff;
}
.bar-btn.active {
  border-color: #0a84ff;
  background: rgba(10, 132, 255, 0.15);
  color: #ffffff;
}
.bar-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.deselect-icon {
  display: none;
}

/* --- Remove menu: opens upwards from its button --- */
.menu-anchor {
  position: relative;
  display: flex;
}
.menu {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 14px);
  z-index: 5;
  transform: translateX(-50%);
  width: 230px;
  padding: 6px;
  background: #1e1e1e;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
}
.menu-backdrop {
  position: absolute;
  inset: 0;
  z-index: 3;
}
.menu-title {
  padding: 4px 8px 6px;
  color: #888888;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: #f2f2f2;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease;
}
.menu-item > :first-child {
  flex: 1;
}
.menu-item:hover:not(:disabled) {
  background: #2a2a2a;
  color: #ffffff;
}
.menu-item:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.menu-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.menu-item.danger {
  color: #ef4444;
}
.menu-count {
  color: #9c9c9c;
  font-variant-numeric: tabular-nums;
}
.menu-sep {
  height: 1px;
  margin: 6px 0;
  background: #2a2a2a;
}
.menu-hint {
  padding: 6px 8px 2px;
  color: #888888;
  font-size: 11px;
}

/* --- Popovers above the selection bar, glowing frame of floating windows --- */
.pop {
  position: absolute;
  left: 50%;
  bottom: 116px;
  z-index: 5;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  max-height: calc(100% - 128px);
  background: #1e1e1e;
  border: 1px solid rgba(10, 132, 255, 0.55);
  border-radius: 6px;
  box-shadow: 0 0 0 1px rgba(10, 132, 255, 0.12), 0 0 14px rgba(10, 132, 255, 0.22), 0 10px 28px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}
.fill-pop {
  width: min(320px, calc(100% - 24px));
}
.cue-pop {
  width: min(380px, calc(100% - 24px));
}
.pop-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 8px 0 12px;
  background: #242424;
}
.pop-title {
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
}
.pop-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: #0a84ff;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pop-close {
  margin-left: auto;
}
.pop-back {
  display: none;
  margin: 0 -2px 0 -4px;
}
.pop-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.pop-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
}
.pop-label {
  display: block;
  margin-top: 4px;
  margin-bottom: 4px;
  color: #d4d4d4;
  font-size: 12px;
  font-weight: 600;
}
.tokens {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.token {
  padding: 2px 7px;
  background: #181818;
  border: 1px solid #3a3a3a;
  border-radius: 4px;
  color: #aeaeae;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.token:hover {
  border-color: #555555;
  color: #ffffff;
}
.token:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.pop-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.pop-preview,
.pop-error {
  margin: 4px 0 0;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.pop-preview {
  color: #9c9c9c;
}
.pop-error {
  color: #ef4444;
}
.pop-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: #1a1a1a;
  border-top: 1px solid #2a2a2a;
  white-space: nowrap;
}
.pop-hint {
  min-width: 0;
  margin-right: auto;
  overflow: hidden;
  color: #888888;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.pop-foot .btn-primary {
  margin-left: 0;
}
.btn-secondary {
  flex: none;
  padding: 8px 14px;
  background: #2a2a2a;
  border: none;
  border-radius: 6px;
  color: #aeaeae;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.2s ease;
}
.btn-secondary:hover {
  background: #333333;
}
.btn-secondary:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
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
.link-btn:hover {
  color: #f2f2f2;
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

/* Medium width: the toolbar keeps only icons for Replace and the selection buttons. */
@container sections (max-width: 820px) {
  .icon-text .btn-label,
  .select-label {
    display: none;
  }
  .col-changes {
    width: 120px;
  }
  /* Changes badges show the part only; the colour tells the action, the title the full text. */
  .badge-action {
    display: none;
  }
}

/* Narrow window (down to 560x420): compact columns, icon buttons, Fill cues as a full sheet. */
@container sections (max-width: 600px) {
  .toolbar {
    gap: 8px;
    padding: 8px 12px;
  }
  .table-wrap {
    padding: 0 8px 8px;
  }
  .section-table th,
  .section-table td {
    padding-left: 6px;
    padding-right: 6px;
  }
  .section-table .check {
    width: 30px;
    padding: 0 2px 0 8px;
  }
  .num {
    width: 30px;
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
  .col-layers {
    width: 46px;
  }
  .section-table td.layers-cell {
    padding: 0 2px;
  }
  .layers-btn {
    gap: 3px;
    padding: 0 5px;
  }
  .layers-btn svg.chevron {
    display: none;
  }
  .badge {
    margin-right: 2px;
    padding: 2px 4px;
  }
  .sel-bar {
    gap: 6px;
    padding: 0 8px;
  }
  .sel-label,
  .bar-btn .btn-label,
  .deselect-text {
    display: none;
  }
  .deselect-icon {
    display: inline-grid;
  }
  .bar-btn {
    padding: 0 8px;
  }
  /* Fill cues: full width under the track bar, above the action bar. */
  .cue-pop {
    top: 0;
    left: 0;
    right: 0;
    bottom: 52px;
    width: auto;
    max-height: none;
    transform: none;
    border: none;
    border-bottom: 1px solid #2a2a2a;
    border-radius: 0;
    box-shadow: none;
  }
  .cue-pop .pop-back {
    display: inline-grid;
  }
  .cue-pop .pop-close {
    display: none;
  }
  .cue-pop .pop-tag {
    margin-right: auto;
  }
  .action-bar {
    padding: 0 12px;
  }
}
</style>
