import { computed, ref, watch } from 'vue'
import { LiveUpdateClient } from '../services/liveUpdate.js'
import { useTimeline } from './useTimeline.js'

// Live playhead of Designer's selected transport (with a multi-transport: the one whose timeline is
// selected), pushed by Live Update. The expression goes through guisystem on every evaluation, so it
// follows the operator to another transport or track without subscribing again.
// Value: [transport name, track path, playhead beat, playhead seconds], or [transport name] with no track.
const PLAYHEAD_EXPRESSION =
  '(lambda tm, t: [tm.description, str(t.path), tm.player.tRender, t.beatToTime(tm.player.tRender)] if t else [tm.description])' +
  '(guisystem.currentTransportManager, guisystem.currentTransportManager.player.track)'
// Any object Designer resolves will do as the anchor; a subsystem exists in every project.
const ANCHOR = 'subsystem:MonitoringManager'
// Enough for a row marker and a timecode, light on Designer (the value changes every frame in play).
const UPDATE_MS = 250

const live = ref(null) // { transport, trackPath, beat, seconds } while Live Update delivers
const connected = ref(false)
let client = null

function onValue(value) {
  if (!Array.isArray(value)) return
  const [transport, trackPath = '', beat = null, seconds = null] = value
  live.value = { transport: transport ?? '', trackPath, beat, seconds }
}

function onError(message) {
  console.warn('Live playhead unavailable:', message)
  live.value = null
}

function subscribe() {
  client.subscribe('playhead', ANCHOR, PLAYHEAD_EXPRESSION, onValue, { updateFrequencyMs: UPDATE_MS, onError })
}

function onVisibility() {
  // A hidden window needs no playhead: close the socket, so nothing is evaluated for it in Designer.
  if (document.hidden) client.stop()
  else client.start()
}

// Called once by the app shell.
export function startPlayhead() {
  if (client) return
  client = new LiveUpdateClient(undefined, {
    onStatus: (open) => {
      connected.value = open
      if (!open) live.value = null
    },
  })
  subscribe()
  if (!document.hidden) client.start()
  document.addEventListener('visibilitychange', onVisibility)

  // The operator opened another track (or transport) in the timeline: read the snapshot again, so
  // the "timeline track" and the in-timeline state follow at once (in All tracks mode only that
  // track is read again). An event, not polling.
  const { snapshot, refreshTimelineTrack } = useTimeline()
  watch(() => live.value?.trackPath, (path) => {
    if (path === undefined || !snapshot.value || path === snapshot.value.guiTrackPath) return
    refreshTimelineTrack().catch(() => {})
  })
}

export function stopPlayhead() {
  if (!client) return
  document.removeEventListener('visibilitychange', onVisibility)
  client.stop()
  client = null
}

// Playhead of the shown track. Live while Live Update delivers, else from the last snapshot.
// timelineTrack: path of the track open in Designer's timeline ('' when none).
// inTimeline: the shown track is that track (it has a playhead and a selection); in All tracks mode,
// that track is one of the shown ones. playhead.track is its path.
const { snapshot } = useTimeline()

const timelineTrack = computed(() => (live.value ? live.value.trackPath : snapshot.value?.guiTrackPath ?? ''))

const inTimeline = computed(() => {
  const s = snapshot.value
  const path = timelineTrack.value
  if (!path) return false
  if (s?.trackSnapshots) return s.trackSnapshots.some((t) => t.track.path === path)
  return s?.track?.path === path
})

const playhead = computed(() => {
  const s = snapshot.value
  if (!inTimeline.value) return null
  const track = timelineTrack.value
  if (live.value?.beat != null) return { beat: live.value.beat, seconds: live.value.seconds, live: true, track }
  // A snapshot read before the timeline switched tracks has the old track's playhead.
  if (s.playheadBeat == null || s.guiTrackPath !== track) return null
  return { beat: s.playheadBeat, seconds: s.playheadSeconds, live: false, track }
})

export function usePlayhead() {
  return { playhead, inTimeline, timelineTrack, live, connected }
}
