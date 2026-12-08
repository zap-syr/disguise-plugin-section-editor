<script setup>
import { computed } from 'vue'
import MenuSelect from '../ui/MenuSelect.vue'
import { useTimeline, ALL_TRACKS } from '../../composables/useTimeline.js'
import { usePlayhead } from '../../composables/usePlayhead.js'
import { formatTimecode } from '../../utils/timecode.js'
import { sectionIndexAt } from '../../utils/sections.js'
import { byTrackName } from '../../utils/tracks.js'

// Injected from package.json by Vite (see vite.config.js).
const APP_VERSION = __APP_VERSION__

const { snapshot, loading, error, trackPath, updatedAt, refresh } = useTimeline()
const { playhead, inTimeline, live } = usePlayhead()

const trackOptions = computed(() => {
  const s = snapshot.value
  const tracks = [...(s?.tracks ?? [])].sort(byTrackName)
  const guiTrack = tracks.find((t) => t.path === s?.guiTrackPath)
  const options = [
    { value: ALL_TRACKS, label: 'All tracks', meta: s ? `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}` : '' },
    { value: '', label: guiTrack ? `Timeline track: ${guiTrack.name}` : 'Timeline track', separatorAfter: true },
    ...tracks.map((t) => ({ value: t.path, label: t.name, meta: t.path === s?.guiTrackPath ? 'in timeline' : '' })),
  ]
  // Keep a remembered track that is gone visible, so the picker never looks empty.
  if (trackPath.value && trackPath.value !== ALL_TRACKS && !tracks.some((t) => t.path === trackPath.value)) {
    options.push({ value: trackPath.value, label: `${trackPath.value} (not found)` })
  }
  return options
})

// Local time of the last successful read, HH:MM:SS.
const updatedText = computed(() => {
  const d = updatedAt.value
  if (!d) return ''
  const two = (n) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
})

// The stats of the shown track; in All tracks mode the totals of every track, and the playhead and
// selection of the track open in the timeline.
const info = computed(() => {
  const s = snapshot.value
  const all = s?.trackSnapshots
  if (!all && !s?.track) return null
  const shown = all ?? [s]
  const sum = (get) => shown.reduce((n, t) => n + get(t).length, 0)
  const p = playhead.value
  const at = p && shown.find((t) => t.track.path === p.track)
  const section = at?.sections.length ? sectionIndexAt(at.sections, p.beat) + 1 : 0
  return {
    tracks: all ? all.length : null,
    sections: sum((t) => t.sections),
    cues: sum((t) => t.cues),
    notes: sum((t) => t.notes),
    playhead: at
      ? `${formatTimecode(p.seconds, s.fps)}${all ? `, ${at.track.name}` : ''}, section ${section}`
      : inTimeline.value ? '-' : 'not in timeline',
    playheadTitle: p?.live ? `Live from transport ${live.value.transport}` : 'Read with the track; updates on focus and Refresh',
    selection: !shown.some((t) => t.track.isGui)
      ? '-'
      : !s.selection
        ? 'none'
        : s.selection.source === 'timeline'
          ? `range ${formatTimecode(s.selection.startSeconds, s.fps)} - ${formatTimecode(s.selection.endSeconds, s.fps)}`
          : `${s.selection.count} layers`,
  }
})

function onRefresh() {
  refresh().catch(() => {})
}
</script>

<template>
  <header class="track-bar">
    <div class="track-picker">
      <MenuSelect v-model="trackPath" :options="trackOptions" aria-label="Track" />
    </div>

    <div v-if="error && !snapshot" class="track-error" role="alert">{{ error }}</div>
    <template v-else-if="info">
      <dl class="track-stats">
        <!-- All tracks mode: the track count, and totals in the stats after it. -->
        <div v-if="info.tracks !== null"><dt>Tracks</dt><dd>{{ info.tracks }}</dd></div>
        <div><dt>Sections</dt><dd>{{ info.sections }}</dd></div>
        <div><dt>Cues</dt><dd>{{ info.cues }}</dd></div>
        <div><dt>Notes</dt><dd>{{ info.notes }}</dd></div>
        <div class="optional-narrow" :title="info.playheadTitle"><dt>Playhead</dt><dd>{{ info.playhead }}</dd></div>
        <div class="optional"><dt>Selected</dt><dd>{{ info.selection }}</dd></div>
      </dl>
      <span v-if="error" class="stale" :title="error">not updated</span>
    </template>
    <div v-else-if="snapshot" class="track-error">Track not found in Designer</div>
    <div v-else class="track-empty">Loading track data...</div>

    <div class="refresh-group">
      <span
        v-if="updatedText"
        class="updated"
        title="Last read from Designer; reads again on focus, Refresh and track change"
      >Updated {{ updatedText }}</span>
      <button
        type="button"
        class="ghost refresh"
        :disabled="loading"
        aria-label="Refresh track data"
        title="Read the track from Designer again"
        @click="onRefresh"
      >
        <svg viewBox="0 0 24 24" :class="{ spinning: loading }" aria-hidden="true">
          <path d="M20 12a8 8 0 1 1-2.34-5.66 M20 4v5h-5" />
        </svg>
        <span class="refresh-label">Refresh</span>
      </button>
    </div>

    <span class="app-version" :title="`Section Editor ${APP_VERSION}`">v{{ APP_VERSION }}</span>
  </header>
</template>

<style scoped>
.track-bar {
  container-type: inline-size;
  display: flex;
  align-items: center;
  gap: 16px;
  height: 44px;
  /* The tool's side padding, so the track picker lines up with the search field below. */
  padding: 0 16px;
  border-bottom: 1px solid #2a2a2a;
  white-space: nowrap;
}
.track-picker {
  flex: none;
  display: flex;
  width: 240px;
}
.track-picker > :deep(.dropdown-trigger) {
  flex: 1;
}
.track-stats {
  display: flex;
  gap: 16px;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 11px;
}
.track-stats div {
  display: flex;
  gap: 5px;
}
.track-stats dt {
  color: #888888;
}
.track-stats dd {
  margin: 0;
  color: #d4d4d4;
  font-variant-numeric: tabular-nums;
}
.track-error {
  color: #ef4444;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track-empty {
  color: #888888;
  font-size: 12px;
}
.stale {
  color: #ffd60a;
  font-size: 11px;
}
.refresh-group {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.updated {
  color: #888888;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.app-version {
  flex: none;
  color: #888888;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.ghost {
  display: flex;
  align-items: center;
  gap: 6px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid #3a3a3a;
  color: #d4d4d4;
  border-radius: 6px;
  padding: 5px 10px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.ghost:hover:not(:disabled) {
  border-color: #555555;
  color: #ffffff;
  background: rgba(255, 255, 255, 0.12);
}
.ghost:hover:not(:disabled) svg {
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
  color: #aeaeae;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.spinning {
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}

@container (max-width: 700px) {
  .track-picker {
    width: 180px;
  }
  .track-stats .optional,
  .updated,
  .app-version,
  .refresh-label {
    display: none;
  }
}
/* Minimum window: track picker, section and cue counts, refresh. */
@container (max-width: 600px) {
  .track-stats .optional-narrow {
    display: none;
  }
}
</style>
