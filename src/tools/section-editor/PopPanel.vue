<script setup>
// A popover above the selection bar: title, row count, close, a scrolling body (default slot) and a
// footer with Cancel and the apply button. Every popover has the same size, so Fill cues and Fill
// notes open alike; a form fills the body and keeps its result at the bottom. sheet: in the narrow
// window it becomes a full-width sheet under the track bar with a back arrow instead of the close
// button.
defineProps({
  title: { type: String, required: true },
  count: { type: Number, required: true },
  sheet: { type: Boolean, default: false },
  applyLabel: { type: String, required: true },
  applyDisabled: { type: Boolean, default: false },
})
defineEmits(['close', 'apply'])
</script>

<template>
  <div class="pop" :class="{ sheet }" role="dialog" :aria-label="title">
    <div class="pop-head">
      <button v-if="sheet" type="button" class="icon-btn pop-back" aria-label="Back" title="Back to the list" @click="$emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <span class="pop-title">{{ title }}</span>
      <span class="pop-tag">{{ count }} {{ count === 1 ? 'row' : 'rows' }}</span>
      <button type="button" class="icon-btn pop-close" aria-label="Close" title="Close (Esc)" @click="$emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18" /></svg>
      </button>
    </div>
    <div class="pop-scroll scrollable">
      <slot />
    </div>
    <div class="pop-foot">
      <span class="pop-hint">Goes to the draft, then Apply</span>
      <button type="button" class="btn-secondary" @click="$emit('close')">Cancel</button>
      <button type="button" class="btn-primary" :disabled="applyDisabled" @click="$emit('apply')">{{ applyLabel }}</button>
    </div>
  </div>
</template>

<style scoped>
/* Above the selection bar, with the glowing frame of floating windows. */
.pop {
  position: absolute;
  left: 50%;
  bottom: 116px;
  z-index: 5;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  /* The natural size of Fill cues, the larger form; a low window scrolls the body. */
  width: min(380px, calc(100% - 24px));
  height: min(530px, calc(100% - 128px));
  background: #1e1e1e;
  border: 1px solid rgba(10, 132, 255, 0.55);
  border-radius: 6px;
  box-shadow: 0 0 0 1px rgba(10, 132, 255, 0.12), 0 0 14px rgba(10, 132, 255, 0.22), 0 10px 28px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}
.pop-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 8px 0 12px;
  background: #242424;
}
.pop-title {
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
}
.pop-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: #0a84ff;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pop-close {
  margin-left: auto;
}
/* Under .pop-head: .icon-btn comes later and would show the arrow outside the narrow sheet. */
.pop-head .pop-back {
  display: none;
  margin: 0 -2px 0 -4px;
}
/* A flex column, so the form inside can fill the height and push its result to the bottom. */
.pop-scroll {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}
.pop-scroll > :deep(*) {
  flex: 1 0 auto;
}
.pop-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: #1a1a1a;
  border-top: 1px solid #2a2a2a;
  white-space: nowrap;
}
.pop-hint {
  min-width: 0;
  margin-right: auto;
  overflow: hidden;
  color: #888888;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  /* No browser button padding: it would push the 14px icon off centre. */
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
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.btn-secondary {
  flex: none;
  padding: 8px 14px;
  background: #2a2a2a;
  border: none;
  border-radius: 6px;
  color: #aeaeae;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.2s ease;
}
.btn-secondary:hover {
  background: #333333;
}
.btn-secondary:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.btn-primary {
  flex: none;
  background: #0a84ff;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  border: none;
  border-radius: 6px;
  padding: 8px 16px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s ease;
}
.btn-primary:hover:not(:disabled) {
  background: #0060d1;
}
.btn-primary:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px #0a84ff;
}
.btn-primary:disabled {
  background: #3a3a3a;
  color: #777777;
  cursor: not-allowed;
}
.scrollable::-webkit-scrollbar {
  width: 6px;
}
.scrollable::-webkit-scrollbar-track {
  background: transparent;
}
.scrollable::-webkit-scrollbar-thumb {
  background: #333333;
  border-radius: 3px;
}
.scrollable::-webkit-scrollbar-thumb:hover {
  background: #555555;
}

/* Narrow window: a sheet takes the full width under the track bar, above the action bar. */
@container sections (max-width: 600px) {
  .pop.sheet {
    top: 0;
    left: 0;
    right: 0;
    bottom: 52px;
    width: auto;
    height: auto;
    transform: none;
    border: none;
    border-bottom: 1px solid #2a2a2a;
    border-radius: 0;
    box-shadow: none;
  }
  .sheet .pop-head .pop-back {
    display: inline-grid;
  }
  .sheet .pop-close {
    display: none;
  }
  .sheet .pop-tag {
    margin-right: auto;
  }
}
</style>
