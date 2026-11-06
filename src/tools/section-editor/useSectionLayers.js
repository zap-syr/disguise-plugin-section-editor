import { computed, reactive, watch } from 'vue'
import { buildSectionList, sectionRange, countLayers, layerSummary, beatToSeconds } from './sectionPlan.js'
import { readSectionLayers } from './sectionEditorService.js'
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

  return { layerEntries, openLayers, layerCounts, layerButtonTitle, loadLayers, toggleLayers, layerPanel, layerText }
}
