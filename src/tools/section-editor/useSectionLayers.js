import { computed, reactive, watch } from 'vue'
import { buildSectionList, sectionRange, countLayers, layerSummary, beatToSeconds } from './sectionPlan.js'
import { readSectionsLayers, readSectionsMedia } from './sectionEditorService.js'
import { slotOf } from './useSectionDraft.js'

// Layers of a section: counts from the snapshot's layer spans, details read on demand when a row
// is opened, per track. list is the computed row list of the tool.
export function useSectionLayers(snapshot, trackKey, list) {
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

  // Reads the layers of one row or several, in one bounded script per chunk of sections.
  async function loadLayers(rowOrRows) {
    const s = snapshot.value
    if (!s?.track) return
    const todo = [rowOrRows].flat().map((row) => ({ row, range: sectionRange(s, row) })).filter((t) => t.range)
    if (!todo.length) return
    const track = s.track.path
    const entries = slotOf(layersByTrack, track)
    // Old details stay on screen while they are re-read, so the panels do not jump.
    for (const { row } of todo) entries[row.key] = { ...entries[row.key], loading: true, error: '' }
    try {
      const { layers, truncated } = await readSectionsLayers(track, todo.map((t) => [t.range.startBeat, t.range.endBeat]))
      todo.forEach(({ row }, i) => (entries[row.key] = { loading: false, error: '', layers: layers[i], truncated }))
    } catch (e) {
      for (const { row } of todo) entries[row.key] = { loading: false, error: e.message, layers: null }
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

  // Expand / collapse the layers of every section row (rows with a layer count).
  const sectionRows = computed(() => list.value.rows.filter((r) => layerCounts.value[r.key]))
  const allLayersOpen = computed(() => sectionRows.value.length > 0 && sectionRows.value.every((r) => openLayers.value[r.key]))

  function toggleAllLayers() {
    if (allLayersOpen.value) {
      delete openByTrack[trackKey.value]
      return
    }
    const open = slotOf(openByTrack, trackKey.value)
    for (const row of sectionRows.value) open[row.key] = true
    loadLayers(sectionRows.value.filter((r) => !layerEntries.value[r.key]))
  }

  // --- Media of the top playing layer per section, for the {media} token of Fill notes ---

  const mediaByTrack = reactive({}) // track -> row key -> { media } | { loading } | { error }
  const mediaEntries = computed(() => mediaByTrack[trackKey.value] ?? {})

  // Reads the media of the given section rows that are not read yet, in one bounded script (chunked).
  async function loadMedia(rows) {
    const s = snapshot.value
    if (!s?.track) return
    const track = s.track.path
    const entries = slotOf(mediaByTrack, track)
    const todo = rows.map((row) => ({ row, range: sectionRange(s, row) })).filter((t) => t.range && !entries[t.row.key])
    if (!todo.length) return
    for (const t of todo) entries[t.row.key] = { loading: true }
    try {
      const { media } = await readSectionsMedia(track, todo.map((t) => [t.range.startBeat, t.range.endBeat]))
      todo.forEach((t, i) => (entries[t.row.key] = { media: media[i] ?? '' }))
    } catch (e) {
      for (const t of todo) entries[t.row.key] = { error: e.message }
    }
  }

  // Drops failed reads, so they are read again.
  function retryMedia() {
    const entries = mediaByTrack[trackKey.value] ?? {}
    for (const [key, e] of Object.entries(entries)) if (e.error) delete entries[key]
  }

  // A refresh (focus, button, track change, Apply) may follow changes on the timeline: the cached
  // details and media are dropped and the open sections read again.
  watch(snapshot, (s) => {
    if (s?.track && mediaByTrack[s.track.path]) mediaByTrack[s.track.path] = {}
    const entries = s?.track && layersByTrack[s.track.path]
    if (!entries) return
    const open = openByTrack[s.track.path] ?? {}
    for (const key of Object.keys(entries)) if (!open[key]) delete entries[key]
    loadLayers(buildSectionList(s).rows.filter((row) => open[row.key]))
  })

  // Props of the layers panel of a row.
  function layerPanel(row) {
    const range = sectionRange(snapshot.value, row)
    return {
      range,
      startSeconds: row.seconds,
      endSeconds: beatToSeconds(snapshot.value, range.endBeat),
    }
  }

  // Layer names and media of the sections already read, for the filter.
  function layerText(row) {
    return (layerEntries.value[row.key]?.layers ?? []).map((l) => `${l.name}\n${l.media ?? ''}`).join('\n')
  }

  return {
    layerEntries, openLayers, layerCounts, layerButtonTitle, loadLayers, toggleLayers, layerPanel, layerText,
    allLayersOpen, toggleAllLayers, mediaEntries, loadMedia, retryMedia,
  }
}
