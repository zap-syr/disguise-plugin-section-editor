<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import TextField from '../../components/ui/TextField.vue'
import NumberStepper from '../../components/ui/NumberStepper.vue'
import SegmentedControl from '../../components/ui/SegmentedControl.vue'
import { normalizeNote, FILL_TOKENS } from './sectionPlan.js'

// The Fill notes form. settings is the reactive DEFAULT_FILL object of the tool; plan is buildFill()
// output and errors fillErrors() output for it; rows are the selected rows. Enter applies.
// media: { loading, error } of the {media} read while the template uses it, else null.
// Paste list mode (settings.mode 'paste'): pasteText is the pasted list, pastePlan buildPasteFill()
// output for it. Ctrl+Enter applies there, since Enter starts a new line.
const props = defineProps({
  settings: { type: Object, required: true },
  plan: { type: Array, required: true },
  errors: { type: Array, required: true },
  rows: { type: Array, required: true },
  media: { type: Object, default: null },
  pasteText: { type: String, default: '' },
  pastePlan: { type: Object, required: true },
})
const emit = defineEmits(['submit', 'retry-media', 'update:pasteText'])

const MODE_OPTIONS = [
  { value: 'template', label: 'Template', title: 'Build the notes from a template with a counter and tokens' },
  { value: 'paste', label: 'Paste list', title: 'Paste a list, one line per selected row, e.g. a column copied from a spreadsheet' },
]

const EXISTING_OPTIONS = [
  { value: 'overwrite', label: 'Overwrite', title: 'Replace notes that already have text' },
  { value: 'skip', label: 'Skip', title: 'Keep notes that already have text; they do not take a number' },
]

const s = props.settings
const root = ref(null)
const focusTemplate = () =>
  nextTick(() => root.value?.querySelector(s.mode === 'paste' ? '.paste-list' : '.fill-template input')?.focus())
onMounted(focusTemplate)
watch(() => s.mode, focusTemplate)

// Line count against the selected rows, and what happens to the difference.
const pasteStatus = computed(() => {
  const p = props.pastePlan
  const n = props.rows.length
  if (!p.lines) return { text: `Paste one line per selected row (${n}), in order. Ctrl+V into the box`, warn: false }
  const counts = `${p.lines} ${p.lines === 1 ? 'line' : 'lines'} for ${n} ${n === 1 ? 'row' : 'rows'}`
  if (p.extra) return { text: `${counts}: ${p.extra === 1 ? 'the last line is' : `the last ${p.extra} lines are`} left out`, warn: true }
  if (p.short) return { text: `${counts}: ${p.short === 1 ? 'the last row stays as it is' : `the last ${p.short} rows stay as they are`}`, warn: true }
  return { text: counts, warn: false }
})
const pastePreview = computed(() => {
  const texts = props.pastePlan.items.map((f) => f.text)
  return texts.length > 4 ? `${texts.slice(0, 3).join(', ')}, ... ${texts.at(-1)}` : texts.join(', ')
})

function insertToken(token) {
  s.template += token
  focusTemplate()
}

const usesCounter = computed(() => s.template.includes('{n}'))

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
    <div class="block">
      <SegmentedControl v-model="s.mode" :options="MODE_OPTIONS" />
      <p class="hint">{{ s.mode === 'paste' ? 'One pasted line per selected row, in order' : 'Every selected row gets a note from the template' }}</p>
    </div>

    <template v-if="s.mode === 'paste'">
      <div class="block grow">
      <label class="label" for="paste-list">List</label>
      <textarea
        id="paste-list"
        class="paste-list scrollable"
        :value="pasteText"
        placeholder="One note per line"
        spellcheck="false"
        autocomplete="off"
        @input="emit('update:pasteText', $event.target.value)"
        @keydown.ctrl.enter.prevent="$emit('submit')"
      />
      <p class="preview" :class="{ warn: pasteStatus.warn }">{{ pasteStatus.text }}</p>
      </div>
      <div class="result">
        <span class="result-label">Result</span>
        <span v-if="pastePlan.items.length" class="result-value" :title="pastePreview">{{ pastePreview }}</span>
        <span v-else-if="pastePlan.lines" class="result-value muted">Nothing to fill: the lines match the notes</span>
        <span v-else class="result-value muted">Nothing pasted yet</span>
      </div>
    </template>

    <template v-else>
    <div class="block">
    <label class="label">Template</label>
    <div class="fill-template" @keydown.enter.prevent="$emit('submit')">
      <TextField v-model="s.template" placeholder="Panel {n}" :invalid="!normalizeNote(s.template)" aria-label="Template" />
    </div>
    <div class="tokens">
      <button v-for="t in FILL_TOKENS" :key="t.token" type="button" class="token" :title="t.title" @click="insertToken(t.token)">
        {{ t.token }}
      </button>
    </div>
    <p class="hint">Click a token to add it to the template</p>
    </div>
    <!-- The counter of {n}: dimmed (still editable) while the template has no {n}. -->
    <div class="block">
    <div class="grid" :class="{ off: !usesCounter }" :title="usesCounter ? '' : 'Used by {n}, which the template does not have'">
      <div>
        <label class="label">Start</label>
        <NumberStepper v-model="s.start" :invalid="!Number.isInteger(s.start)" aria-label="Start" />
        <p class="hint">First number</p>
      </div>
      <div>
        <label class="label">Step</label>
        <NumberStepper v-model="s.step" :invalid="!Number.isInteger(s.step)" aria-label="Step" />
        <p class="hint">Added per note</p>
      </div>
      <div>
        <label class="label">Digits</label>
        <NumberStepper v-model="s.digits" :min="1" :max="6" :invalid="!(s.digits >= 1 && s.digits <= 6)" aria-label="Digits" />
        <p class="hint">3 = 001, 002</p>
      </div>
    </div>
    <p v-if="!usesCounter" class="hint">Start, Step and Digits set the {n} counter; add {n} to use them</p>
    </div>
    <div class="block">
    <label class="label">Rows with a note</label>
    <SegmentedControl v-model="s.existing" :options="EXISTING_OPTIONS" />
    <p class="hint">{{ s.existing === 'skip' ? 'Rows with a note keep it and take no number' : 'Notes already there are replaced' }}</p>
    </div>
    <!-- At the bottom, as in Fill cues. -->
    <div class="result" :class="{ error: errors.length || media?.error }">
      <span class="result-label">Result</span>
      <span v-if="errors.length" class="result-value" :title="errors[0]">{{ errors[0] }}</span>
      <template v-else-if="media?.error">
        <span class="result-value" :title="media.error">Media not read: {{ media.error }}</span>
        <button type="button" class="link-btn" @click="$emit('retry-media')">Retry</button>
      </template>
      <span v-else-if="media?.loading" class="result-value muted">Reading media from Designer...</span>
      <span v-else-if="plan.length" class="result-value" :title="preview">{{ preview }}</span>
      <span v-else class="result-value muted" :title="emptyReason">{{ emptyReason }}</span>
    </div>
    </template>
  </div>
</template>

<style scoped>
/* Groups of label + control, 12px apart, as in Fill cues. */
.note-fill {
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
.block.grow {
  flex: 1;
  min-height: 0;
}
.grid .label {
  margin-bottom: 6px;
}
.grid .hint {
  margin-top: 6px;
}
.label {
  display: block;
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
  transition: opacity 0.2s ease;
}
.grid.off {
  opacity: 0.45;
}
.hint {
  margin: 0;
  color: #9c9c9c;
  font-size: 11px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
.preview {
  margin: 4px 0 0;
  overflow: hidden;
  color: #9c9c9c;
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.preview.warn {
  color: #ffd60a;
}
/* Result: the same box as in Fill cues, at the bottom of the popover. */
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
/* Takes the free height of the popover. */
.paste-list {
  flex: 1 1 140px;
  box-sizing: border-box;
  width: 100%;
  min-height: 100px;
  padding: 8px 10px;
  resize: none;
  background: #181818;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  color: #eeeeee;
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre;
  overflow: auto;
  transition: border-color 0.2s ease;
}
.paste-list::placeholder {
  color: #888888;
}
.paste-list:focus {
  outline: none;
  border-color: #0a84ff;
}
.scrollable::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.scrollable::-webkit-scrollbar-thumb {
  background: #333333;
  border-radius: 3px;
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
