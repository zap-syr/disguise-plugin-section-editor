<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import TextField from '../../components/ui/TextField.vue'
import NumberStepper from '../../components/ui/NumberStepper.vue'
import SegmentedControl from '../../components/ui/SegmentedControl.vue'
import { normalizeNote, FILL_TOKENS } from './sectionPlan.js'

// The Fill notes form. settings is the reactive DEFAULT_FILL object of the tool; plan is buildFill()
// output and errors fillErrors() output for it; rows are the selected rows. Enter applies.
// media: { loading, error } of the {media} read while the template uses it, else null.
const props = defineProps({
  settings: { type: Object, required: true },
  plan: { type: Array, required: true },
  errors: { type: Array, required: true },
  rows: { type: Array, required: true },
  media: { type: Object, default: null },
})
defineEmits(['submit', 'retry-media'])

const EXISTING_OPTIONS = [
  { value: 'overwrite', label: 'Overwrite', title: 'Replace notes that already have text' },
  { value: 'skip', label: 'Skip', title: 'Keep notes that already have text; they do not take a number' },
]

const s = props.settings
const root = ref(null)
const focusTemplate = () => nextTick(() => root.value?.querySelector('.fill-template input')?.focus())
onMounted(focusTemplate)

function insertToken(token) {
  s.template += token
  focusTemplate()
}

const preview = computed(() => {
  const texts = props.plan.map((f) => f.text)
  return texts.length > 4 ? `${texts.slice(0, 3).join(', ')}, ... ${texts.at(-1)}` : texts.join(', ')
})
const emptyReason = computed(() =>
  s.existing === 'skip' && props.rows.every((r) => r.text && r.action !== 'remove')
    ? 'Nothing to fill: every selected row has a note and Skip is on'
    : props.media
      ? 'Nothing to fill: no media in the selected sections, or {cue} / {text} is empty'
      : 'Nothing to fill: {cue} or {text} is empty in the selected rows',
)
</script>

<template>
  <div ref="root" class="note-fill">
    <label class="label">Template</label>
    <div class="fill-template" @keydown.enter.prevent="$emit('submit')">
      <TextField v-model="s.template" placeholder="Panel {n}" :invalid="!normalizeNote(s.template)" aria-label="Template" />
    </div>
    <div class="tokens">
      <button v-for="t in FILL_TOKENS" :key="t.token" type="button" class="token" :title="t.title" @click="insertToken(t.token)">
        {{ t.token }}
      </button>
    </div>
    <div class="grid">
      <div>
        <label class="label">Start</label>
        <NumberStepper v-model="s.start" :invalid="!Number.isInteger(s.start)" aria-label="Start" />
      </div>
      <div>
        <label class="label">Step</label>
        <NumberStepper v-model="s.step" :invalid="!Number.isInteger(s.step)" aria-label="Step" />
      </div>
      <div>
        <label class="label">Digits</label>
        <NumberStepper v-model="s.digits" :min="1" :max="6" :invalid="!(s.digits >= 1 && s.digits <= 6)" aria-label="Digits" />
      </div>
    </div>
    <label class="label">Rows with a note</label>
    <SegmentedControl v-model="s.existing" :options="EXISTING_OPTIONS" />
    <p v-if="errors.length" class="error">{{ errors[0] }}</p>
    <p v-else-if="media?.error" class="error media-error" :title="media.error">
      <span class="error-text">Media not read: {{ media.error }}</span>
      <button type="button" class="link-btn" @click="$emit('retry-media')">Retry</button>
    </p>
    <p v-else-if="media?.loading" class="preview">Reading media from Designer...</p>
    <p v-else class="preview" :title="preview">{{ plan.length ? preview : emptyReason }}</p>
  </div>
</template>

<style scoped>
.note-fill {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
}
.label {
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
.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.preview,
.error {
  margin: 4px 0 0;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.preview {
  color: #9c9c9c;
}
.error {
  color: #ef4444;
}
.media-error {
  display: flex;
  gap: 8px;
}
.error-text {
  min-width: 0;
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
</style>
