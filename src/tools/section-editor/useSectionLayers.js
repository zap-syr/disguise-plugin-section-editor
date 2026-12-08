import { computed, reactive, watch } from 'vue'
import {
  buildTrackGroups, sectionRange, sectionRanges, countLayers, layerSummary, beatToSeconds, rowId,
} from './sectionPlan.js'
import { readSectionsLayers, readSectionsMedia } from './sectionEditorService.js'
import { slotOf } from './useSectionDraft.js'

// Layers of a section: counts from the snapshot's layer spans, details read on demand when a row
// is opened, per track. groups are the shown track groups of the tool (buildTrackGroups); layerRows
// the rows that Expand / collapse all works on.
export function useSectionLayers(snapshot, groups, layerRows) {
  const layersByTrack = reactive({}) // track -> row key -> { loading, error, layers, truncated }
  const openByTrack = reactive({}) // track -> row key -> true
  const layerEntry = (row) => layersByTrack[row.track]?.[row.key]
  const isOpen = (row) => !!openByTrack[row.track]?.[row.key]

  // The shown track snapshots by path.
  const views = computed(() => Object.fromEntries(groups.value.map((g) => [g.path, g.snapshot])))

  // Counts by row id. From the snapshot only, so an edit in the draft does not count them again.
  const layerCounts = computed(() => {
    const counts = {}
    for (const { path, snapshot: s } of groups.value) {
      if (!s.track) continue
      for (const range of sectionRanges(s)) counts[rowId(path, range.key)] = countLayers(s.layerSpans, range)
    }
    return counts
  })

  function layerButtonTitle(row) {
    const c = layerCounts.value[row.id]
    return `${layerSummary(c)} in this section${views.value[row.track]?.layersTruncated ? ' (partial: too many layers)' : ''}`
  }

  // Reads the layers of one row or several (of one or more tracks), in one bounded script per chunk
  // of sections of a track; tracks one after the other.
  async function loadLayers(rowOrRows) {
    const byTrack = groupByTrack([rowOrRows].flat())
    for (const [track, rows] of byTrack) {
      const s = views.value[track]
      if (!s?.track) continue
      const todo = rows.map((row) => ({ row, range: sectionRange(s, row) })).filter((t) => t.range)
      if (!todo.length) continue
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
  }

  function toggleLayers(row) {
    const open = slotOf(openByTrack, row.track)
    if (open[row.key]) {
      delete open[row.key]
      return
    }
    open[row.key] = true
    if (!layerEntry(row)) loadLayers(row)
  }

  // Expand / collapse the layers of every section row (rows with a layer count).
  const sectionRows = computed(() => layerRows.value.filter((r) => layerCounts.value[r.id]))
  const allLayersOpen = computed(() => sectionRows.value.length > 0 && sectionRows.value.every(isOpen))

  function toggleAllLayers() {
    if (allLayersOpen.value) {
      for (const row of sectionRows.value) delete openByTrack[row.track][row.key]
      return
    }
    for (const row of sectionRows.value) slotOf(openByTrack, row.track)[row.key] = true
    loadLayers(sectionRows.value.filter((r) => !layerEntry(r)))
  }

  // --- Media of the top playing layer per section, for the {media} token of Fill notes ---

  const mediaByTrack = reactive({}) // track -> row key -> { media } | { loading } | { error }
  const mediaOf = (row) => mediaByTrack[row.track]?.[row.key]

  // Reads the media of the given section rows that are not read yet, in one bounded script (chunked)
  // per track.
  async function loadMedia(rows) {
    for (const [track, trackRows] of groupByTrack(rows)) {
      const s = views.value[track]
      if (!s?.track) continue
      const entries = slotOf(mediaByTrack, track)
      const todo = trackRows.map((row) => ({ row, range: sectionRange(s, row) })).filter((t) => t.range && !entries[t.row.key])
      if (!todo.length) continue
      for (const t of todo) entries[t.row.key] = { loading: true }
      try {
        const { media } = await readSectionsMedia(track, todo.map((t) => [t.range.startBeat, t.range.endBeat]))
        todo.forEach((t, i) => (entries[t.row.key] = { media: media[i] ?? '' }))
      } catch (e) {
        for (const t of todo) entries[t.row.key] = { error: e.message }
      }
    }
  }

  // Drops failed reads, so they are read again.
  function retryMedia() {
    for (const entries of Object.values(mediaByTrack)) {
      for (const [key, e] of Object.entries(entries)) if (e.error) delete entries[key]
    }
  }

  // A refresh (focus, button, track change, Apply) may follow changes on the timeline: the cached
  // details and media of the shown tracks are dropped and their open sections read again.
  watch(snapshot, (s) => {
    const reopen = []
    for (const { path, list } of buildTrackGroups(s)) {
      if (mediaByTrack[path]) mediaByTrack[path] = {}
      const entries = layersByTrack[path]
      if (!entries) continue
      const open = openByTrack[path] ?? {}
      for (const key of Object.keys(entries)) if (!open[key]) delete entries[key]
      reopen.push(...list.rows.filter((row) => open[row.key]))
    }
    loadLayers(reopen)
  })

  // Props of the layers panel of a row.
  function layerPanel(row) {
    const s = views.value[row.track]
    const range = sectionRange(s, row)
    return {
      range,
      startSeconds: row.seconds,
      endSeconds: beatToSeconds(s, range.endBeat),
      sections: s.sections,
    }
  }

  // Layer names and media of the sections already read, for the filter.
  function layerText(row) {
    return (layerEntry(row)?.layers ?? []).map((l) => `${l.name}\n${l.media ?? ''}`).join('\n')
  }

  return {
    layerEntry, isOpen, layerCounts, layerButtonTitle, loadLayers, toggleLayers, layerPanel, layerText,
    allLayersOpen, toggleAllLayers, mediaOf, loadMedia, retryMedia,
  }
}

// [[track, rows]] in the order the tracks first come.
function groupByTrack(rows) {
  const byTrack = new Map()
  for (const row of rows) {
    if (!byTrack.has(row.track)) byTrack.set(row.track, [])
    byTrack.get(row.track).push(row)
  }
  return byTrack
}
