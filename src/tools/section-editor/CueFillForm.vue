<script setup>
import { computed } from 'vue'
import TextField from '../../components/ui/TextField.vue'
import NumberStepper from '../../components/ui/NumberStepper.vue'
import SegmentedControl from '../../components/ui/SegmentedControl.vue'
import { parseCue, CUE_MAX_LENGTH } from './cueNumbers.js'

// The Fill cues form, shared by the popover and the full-width sheet of the narrow window.
// settings is the reactive DEFAULT_CUE_FILL object of the tool; plan is buildCueFillTracks() output,
// its groups named by the tool: { track, items, previous, name, after } (after: "after cue 3 at
// 00:00:14.00" or ''). spansTracks: the selection is on several tracks; then Across tracks shows
// and the result is given per track.
const props = defineProps({
  settings: { type: Object, required: true },
  plan: { type: Object, required: true },
  previousLabel: { type: String, default: '' },
  spansTracks: { type: Boolean, default: false },
})

const ACROSS_OPTIONS = [
  { value: 'track', label: 'Per track', title: 'Every track is numbered on its own' },
  { value: 'all', label: 'Through all tracks', title: 'One run of numbers through the selected rows in table order' },
]

const NUMBER_OPTIONS = [
  { value: 'continue', label: 'Continue', title: 'Next number after the last cue before the selection' },
  { value: 'manual', label: 'Manual', title: 'Start from the first number' },
]
const LEVEL_OPTIONS = [
  { value: 1, label: 'X', title: '4, 5, 6' },
  { value: 2, label: 'X.Y', title: '4.1, 4.2, 4.3' },
  { value: 3, label: 'X.Y.Z', title: '4.1.1, 4.1.2, 4.1.3' },
]
const LEVEL_HINTS = {
  1: 'Whole numbers: 4, 5, 6',
  2: 'Second part grows: 4.1, 4.2, 4.3',
  3: 'Third part grows: 4.1.1, 4.1.2, 4.1.3',
}
const EXISTING_OPTIONS = [
  { value: 'keep', label: 'Keep', title: 'Rows that have a cue keep it and take no number' },
  { value: 'overwrite', label: 'Overwrite', title: 'Rows that have a cue get the new number' },
]

const s = props.settings
const perTrack = computed(() => props.spansTracks && s.across !== 'all')
const firstDisabled = computed(() => !props.plan.startFromNumber)
const numberingHint = computed(() => {
  if (s.numberMode === 'manual') return perTrack.value ? 'Every track from the first number' : 'From the first number'
  if (perTrack.value) return 'Every track goes on after its own last cue before the selection'
  return props.previousLabel || 'No cue before the selection: from the first number'
})
const numbers = (items) => {
  const texts = items.map((i) => i.text)
  return texts.length > 6 ? `${texts.slice(0, 4).join(', ')}, ... ${texts.at(-1)}` : texts.join(', ')
}
const result = computed(() => numbers(props.plan.items))
// Per track: "Act 1: 4, 5, 6 - after cue 3 at 00:00:14.00".
const trackResults = computed(() =>
  props.plan.groups.map((g) => ({
    name: g.name,
    numbers: g.items.length ? numbers(g.items) : 'no rows numbered',
    after: g.after,
  })),
)
</script>

<template>
  <div class="cue-fill">
    <div v-if="spansTracks" class="block">
      <span class="label">Across tracks</span>
      <SegmentedControl v-model="s.across" :options="ACROSS_OPTIONS" />
      <p class="hint">{{ perTrack ? 'Every track is numbered on its own' : 'One run of numbers through the selected rows in table order' }}</p>
    </div>

    <div class="block">
      <span class="label">Numbering</span>
      <SegmentedControl v-model="s.numberMode" :options="NUMBER_OPTIONS" />
      <p class="hint">{{ numberingHint }}</p>
    </div>

    <div class="grid">
      <label class="label" :class="{ off: firstDisabled }">First number</label>
      <div class="field">
        <TextField
          v-model="s.startNumber"
          placeholder="1"
          :maxlength="CUE_MAX_LENGTH"
          :disabled="firstDisabled"
          :invalid="!firstDisabled && !parseCue(s.startNumber)"
          aria-label="First number"
        />
      </div>
      <span class="hint">{{ firstDisabled ? 'Manual only' : 'X, X.Y or X.Y.Z' }}</span>

      <label class="label">Count by</label>
      <div class="field">
        <NumberStepper v-model="s.step" :min="1" :invalid="!(s.step >= 1)" aria-label="Count by" />
      </div>
      <span class="hint">Added to each next cue</span>

      <label class="label">Tag every</label>
      <div class="field">
        <NumberStepper v-model="s.every" :min="1" :invalid="!(s.every >= 1)" aria-label="Tag every" />
      </div>
      <span class="hint">2 = every other row</span>
    </div>

    <div class="block">
      <span class="label">Level</span>
      <SegmentedControl v-model="s.level" :options="LEVEL_OPTIONS" />
      <p class="hint">{{ LEVEL_HINTS[s.level] }}</p>
    </div>

    <div class="block">
      <span class="label">Existing cues</span>
      <SegmentedControl v-model="s.existing" :options="EXISTING_OPTIONS" />
      <p class="hint">{{ s.existing === 'keep' ? 'Numbering goes on from a kept cue' : 'Every picked row gets a new number' }}</p>
    </div>

    <div v-if="spansTracks && !plan.errors.length && plan.items.length" class="result grouped">
      <span class="result-label">Result</span>
      <span v-for="(t, i) in trackResults" :key="i" class="result-line" :title="`${t.name}: ${t.numbers}${t.after ? ` - ${t.after}` : ''}`">
        <span class="result-track">{{ t.name }}:</span>
        <span class="result-value">{{ t.numbers }}</span>
        <span v-if="t.after" class="result-after">- {{ t.after }}</span>
      </span>
    </div>
    <div v-else class="result" :class="{ error: plan.errors.length }">
      <span class="result-label">Result</span>
      <span v-if="plan.errors.length" class="result-value" :title="plan.errors[0]">{{ plan.errors[0] }}</span>
      <span v-else-if="result" class="result-value" :title="result">{{ result }}</span>
      <span v-else class="result-value muted">Nothing to fill: every picked row keeps its cue</span>
    </div>
  </div>
</template>

<style scoped>
.cue-fill {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
}
.block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.label {
  color: #d4d4d4;
  font-size: 12px;
  font-weight: 600;
}
.label.off {
  color: #888888;
}
.hint {
  margin: 0;
  color: #9c9c9c;
  font-size: 11px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
.grid {
  display: grid;
  grid-template-columns: 92px 96px minmax(0, 1fr);
  align-items: center;
  column-gap: 10px;
  row-gap: 10px;
}
.field {
  min-width: 0;
}
/* At the bottom of the popover, as in Fill notes. */
.result {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 10px;
  background: #181818;
  border: 1px solid #2a2a2a;
  border-radius: 6px;
  font-variant-numeric: tabular-nums;
}
.result-label {
  flex: none;
  color: #888888;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.result-value {
  min-width: 0;
  overflow: hidden;
  color: #ffd60a;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.result-value.muted {
  color: #888888;
  font-weight: 400;
}
.result.error .result-value {
  color: #ef4444;
  font-weight: 400;
}
/* One line per track under the label. */
.result.grouped {
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 8px 10px;
}
.result-line {
  display: flex;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  white-space: nowrap;
}
.result-track {
  flex: none;
  color: #d4d4d4;
}
.result-line .result-value {
  flex: none;
  max-width: 60%;
}
.result-after {
  min-width: 0;
  overflow: hidden;
  color: #9c9c9c;
  text-overflow: ellipsis;
}
</style>
