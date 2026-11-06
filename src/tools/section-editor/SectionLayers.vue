<script setup>
import { computed } from 'vue'
import { sectionIndexAt } from '../../utils/sections.js'
import { layerBar, layerSummary, moduleLabel } from './sectionPlan.js'

// The layers playing in one section, shown under its row. entry: { loading, error, layers, truncated }
// from readSectionsLayers(); range: { startBeat, endBeat } of the section.
const props = defineProps({
  entry: { type: Object, required: true },
  range: { type: Object, required: true },
  section: { type: Number, required: true },
  startSeconds: { type: Number, required: true },
  endSeconds: { type: Number, required: true },
  sections: { type: Array, required: true },
  tc: { type: Function, required: true },
  // Designer reports layer mute only for the track open in the timeline (verified r34.2).
  muteKnown: { type: Boolean, default: true },
})
defineEmits(['retry', 'use-as-note'])

const KIND = {
  VIDEO: 'video',
  BITMAP: 'bitmap',
  NOTCH: 'notch',
  LOOK: 'look',
  AUDIO: 'audio',
}
const STATE = ['', 'muted', 'disabled']

const rows = computed(() =>
  (props.entry.layers ?? []).map((l, i) => {
    const type = l.group ? 'GROUP' : moduleLabel(l.type)
    const bar = layerBar(l, props.range)
    return {
      id: i,
      group: !!l.group,
      name: l.name,
      type,
      kind: l.group ? 'group' : KIND[type] ?? 'other',
      media: l.group ? '' : l.media || '-',
      noteText: l.media || l.name,
      depth: l.depth,
      state: STATE[l.state] ?? '',
      bar,
      span: spanText(l, bar),
    }
  }),
)

const count = computed(() => {
  const leaves = (props.entry.layers ?? []).filter((l) => !l.group)
  return {
    total: leaves.length,
    muted: leaves.filter((l) => l.state === 1).length,
    disabled: leaves.filter((l) => l.state === 2).length,
  }
})

const sectionOf = (beat) => sectionIndexAt(props.sections, beat) + 1

function spanText(l, bar) {
  if (bar.before && bar.after) return `Started in section ${sectionOf(l.tStart)}, goes on into section ${props.section + 1}`
  if (bar.before) return `Started in section ${sectionOf(l.tStart)}, ends at ${props.tc(l.tEndSec)}`
  if (bar.after) return `From ${props.tc(l.tStartSec)}, goes on into section ${props.section + 1}`
  if (bar.left < 0.01 && bar.width > 99.99) return 'Whole section'
  return `${props.tc(l.tStartSec)} - ${props.tc(l.tEndSec)}`
}

const barStyle = (bar) => ({
  left: `${bar.left}%`,
  width: `${bar.width}%`,
  borderTopLeftRadius: bar.before ? 0 : '3px',
  borderBottomLeftRadius: bar.before ? 0 : '3px',
  borderTopRightRadius: bar.after ? 0 : '3px',
  borderBottomRightRadius: bar.after ? 0 : '3px',
})
</script>

<template>
  <div class="layers">
    <div class="head">
      <span class="title">Section {{ section }}</span>
      <span class="meta">{{ tc(startSeconds) }} - {{ tc(endSeconds) }}</span>
      <span v-if="entry.layers" class="meta">{{ layerSummary(count) }}, top to bottom as on the timeline</span>
      <span v-if="entry.truncated" class="warn">Too many layers, the list is partial</span>
      <span v-if="!muteKnown" class="meta" title="Designer reports mute only for the track open in the timeline">Mute shows only for the track in the timeline</span>
    </div>

    <div v-if="entry.loading && !entry.layers" class="state">Reading layers from Designer...</div>
    <div v-else-if="entry.error" class="state error">
      <span>{{ entry.error }}</span>
      <button type="button" class="link-btn" @click="$emit('retry')">Retry</button>
    </div>
    <div v-else-if="!rows.length" class="state">No layers play in this section</div>
    <template v-else>
      <div class="grid grid-head">
        <span />
        <span>Layer</span>
        <span class="col-media">Media</span>
        <span class="ruler"><span>{{ tc(startSeconds) }}</span><span>{{ tc(endSeconds) }}</span></span>
        <span />
      </div>
      <div v-for="r in rows" :key="r.id" class="grid layer" :class="[r.state, { group: r.group }]">
        <span><span class="tag" :class="r.kind">{{ r.type }}</span></span>
        <span class="name-cell" :style="{ paddingLeft: `${r.depth * 16}px` }">
          <span class="name-line">
            <span class="name" :title="r.name">{{ r.name }}</span>
            <span v-if="r.state" class="state-badge" :class="r.state">{{ r.state }}</span>
          </span>
          <span v-if="!r.group" class="media-inline" :title="r.media">{{ r.media }}</span>
        </span>
        <span class="col-media media" :title="r.media">{{ r.media }}</span>
        <span class="track" :title="r.span">
          <span class="bar" :class="r.kind" :style="barStyle(r.bar)" />
        </span>
        <span>
          <button
            v-if="!r.group"
            type="button"
            class="icon-btn"
            aria-label="Use as note"
            :title="`Use as note: ${r.noteText}`"
            @click="$emit('use-as-note', r.noteText)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z M13 7l4 4" /></svg>
          </button>
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.layers {
  margin: 6px 0 8px 36px;
  padding: 10px 12px 8px;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid #2a2a2a;
  border-radius: 6px;
  white-space: normal;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 10px;
  margin-bottom: 6px;
}
.title {
  color: #f2f2f2;
  font-size: 12px;
  font-weight: 700;
}
.meta {
  color: #9c9c9c;
  font-size: 11px;
}
.warn {
  color: #ffd60a;
  font-size: 11px;
}
.state {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 28px;
  color: #888888;
  font-size: 12px;
}
.state.error {
  color: #ef4444;
}
.grid {
  display: grid;
  grid-template-columns: 64px minmax(120px, 1.2fr) minmax(0, 1fr) minmax(80px, 1.4fr) 28px;
  align-items: center;
  column-gap: 10px;
}
.grid-head {
  height: 18px;
  color: #888888;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}
.ruler {
  display: flex;
  justify-content: space-between;
  padding: 0 4px;
  border-left: 1px solid #3a3a3a;
  border-right: 1px solid #3a3a3a;
  font-weight: 400;
  letter-spacing: 0;
  text-transform: none;
}
.layer {
  min-height: 28px;
  border-top: 1px solid #202020;
}
.layer.muted {
  opacity: 0.75;
}
.layer.disabled {
  opacity: 0.55;
}
.tag {
  display: inline-block;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.3px;
  background: #2a2a2a;
  color: #d4d4d4;
}
.tag.video {
  background: rgba(10, 132, 255, 0.15);
  color: #0a84ff;
}
.tag.bitmap {
  background: rgba(48, 209, 88, 0.12);
  color: #30d158;
}
.tag.notch {
  background: rgba(192, 132, 252, 0.14);
  color: #c4a1f7;
}
.tag.look {
  background: rgba(255, 159, 10, 0.14);
  color: #ff9f0a;
}
.tag.audio {
  background: rgba(255, 214, 10, 0.12);
  color: #ffd60a;
}
.tag.group {
  background: transparent;
  border-color: #444444;
  color: #aeaeae;
}
.name-cell {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}
.name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.name {
  overflow: hidden;
  color: #f2f2f2;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.group .name {
  color: #d4d4d4;
  font-weight: 700;
}
.disabled .name {
  color: #9c9c9c;
  text-decoration: line-through;
}
.state-badge {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.3px;
  text-transform: uppercase;
}
.state-badge.muted {
  background: rgba(255, 214, 10, 0.12);
  color: #ffd60a;
}
.state-badge.disabled {
  background: #2a2a2a;
  color: #9c9c9c;
}
.media,
.media-inline {
  overflow: hidden;
  color: #aeaeae;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.media-inline {
  display: none;
  font-size: 11px;
}
.track {
  position: relative;
  height: 12px;
  background: #222222;
  border-radius: 3px;
}
/* The bar colour is the border colour; muted hatches it, disabled keeps only the dashed outline. */
.bar {
  position: absolute;
  top: 0;
  bottom: 0;
  box-sizing: border-box;
  border: 1px solid #5a5a5a;
  background-color: #5a5a5a;
}
.bar.video {
  border-color: #2f6fb8;
  background-color: #2f6fb8;
}
.bar.bitmap {
  border-color: #2b8a45;
  background-color: #2b8a45;
}
.bar.notch {
  border-color: #6e5296;
  background-color: #6e5296;
}
.bar.look {
  border-color: #9a6514;
  background-color: #9a6514;
}
.bar.audio {
  border-color: #9a8318;
  background-color: #9a8318;
}
.bar.group {
  border-color: #444444;
  background-color: #444444;
}
.muted .bar {
  background-image: repeating-linear-gradient(135deg, transparent 0 4px, #222222 4px 8px);
}
.disabled .bar {
  border-style: dashed;
  background-color: transparent;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #9c9c9c;
  cursor: pointer;
  transition: all 0.2s ease;
}
.icon-btn:hover {
  background: #333333;
  color: #ffffff;
}
.icon-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.icon-btn svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.link-btn {
  padding: 0;
  background: none;
  border: none;
  color: #d4d4d4;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.link-btn:hover {
  color: #f2f2f2;
}

/* Narrow window: no bar and no Media column, the media goes under the layer name. */
@container sections (max-width: 600px) {
  .layers {
    margin-left: 0;
    padding: 8px;
  }
  .grid {
    grid-template-columns: 56px minmax(0, 1fr) 24px;
    column-gap: 8px;
  }
  .col-media,
  .track,
  .grid-head {
    display: none;
  }
  .media-inline {
    display: block;
  }
  .layer {
    padding: 3px 0;
  }
}
</style>
