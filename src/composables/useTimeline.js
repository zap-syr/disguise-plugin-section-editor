import { ref, watch } from 'vue'
import { getTimelineSnapshot, updateTimelineTrack, ALL_TRACKS } from '../services/timelineService.js'
import { loadValue, saveValue } from './useToolSettings.js'

export { ALL_TRACKS }

// One shared snapshot for the whole app. Refreshed on demand (button, window focus, track change,
// before Apply): the execute endpoint must not be polled.
const snapshot = ref(null)
const loading = ref(false)
const error = ref('')
// When the snapshot was last read successfully (a Date, null before the first read).
const updatedAt = ref(null)
// '' follows the track open in the Designer timeline; ALL_TRACKS ('*') shows every track (the
// snapshot then has trackSnapshots instead of track); otherwise a track path.
const trackPath = ref(loadValue('track-path', ''))
let pending = null
let queued = false

function refresh() {
  return run(() => getTimelineSnapshot(trackPath.value))
}

// The operator opened another track in the timeline. In All tracks mode only that track is read
// again, not every track; otherwise (or while a read runs) a normal refresh.
function refreshTimelineTrack() {
  const s = snapshot.value
  if (trackPath.value !== ALL_TRACKS || !s?.trackSnapshots || pending) return refresh()
  return run(() => updateTimelineTrack(s))
}

// Reads are serialized: load() runs when no other read is pending.
async function run(load) {
  if (pending) {
    // A refresh started before a track change must not win, so run once more after it.
    queued = true
    return pending
  }
  loading.value = true
  pending = load()
    .then((data) => {
      snapshot.value = data
      error.value = ''
      updatedAt.value = new Date()
      return data
    })
    .catch((e) => {
      error.value = e.message
      throw e
    })
    .finally(() => {
      loading.value = false
      pending = null
      if (queued) {
        queued = false
        refresh().catch(() => {})
      }
    })
  return pending
}

watch(trackPath, (path) => {
  saveValue('track-path', path)
  refresh().catch(() => {})
})

export function useTimeline() {
  return { snapshot, loading, error, trackPath, updatedAt, refresh, refreshTimelineTrack }
}
