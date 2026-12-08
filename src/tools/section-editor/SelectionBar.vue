<script setup>
// The bar that floats over the list while rows are selected: Fill cues, Fill notes, the Remove menu
// and Deselect. open is the action whose popover or menu is open: 'cues' | 'notes' | 'remove' | ''.
// The tool closes the Remove menu on a click outside (a backdrop it owns: this bar is transformed,
// so a fixed backdrop here would not cover the window).
defineProps({
  count: { type: Number, required: true },
  // Tracks the selected rows are on (All tracks mode): "5 selected on 2 tracks".
  tracks: { type: Number, default: 1 },
  open: { type: String, default: '' },
  removeCounts: { type: Object, required: true }, // { cues, notes, both }
})
defineEmits(['toggle', 'remove', 'deselect'])
</script>

<template>
  <div class="sel-bar">
    <span class="sel-count">{{ count }}</span>
    <!-- Hidden in a narrow window with the track count: the pill keeps the number. -->
    <span class="sel-label">selected{{ tracks > 1 ? ` on ${tracks} tracks` : '' }}</span>
    <span class="bar-sep" />
    <button type="button" class="bar-btn pick" :class="{ active: open === 'cues' }" title="Fill the cues of the selected rows with numbers" @click="$emit('toggle', 'cues')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4L7 20 M17 4l-2 16 M4 9h16 M3 15h16" /></svg>
      <span>Fill cues</span>
    </button>
    <button type="button" class="bar-btn pick" :class="{ active: open === 'notes' }" title="Fill the notes of the selected rows from a template" @click="$emit('toggle', 'notes')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z M13 7l4 4" /></svg>
      <span>Fill notes</span>
    </button>
    <div class="menu-anchor">
      <button
        type="button"
        class="bar-btn remove"
        :class="{ active: open === 'remove' }"
        aria-haspopup="menu"
        :aria-expanded="open === 'remove'"
        aria-label="Remove"
        title="Remove cues, notes or both from the selected rows"
        @click="$emit('toggle', 'remove')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16 M10 7V4h4v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5" /></svg>
        <span class="btn-label">Remove</span>
        <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
      </button>
      <div v-if="open === 'remove'" class="menu" role="menu" aria-label="Remove from the selected rows">
        <div class="menu-title">Remove from {{ count }} {{ count === 1 ? 'row' : 'rows' }}</div>
        <button type="button" role="menuitem" class="menu-item" :disabled="!removeCounts.cues" @click="$emit('remove', 'cues')">
          <span>Cues only</span><span class="menu-count">{{ removeCounts.cues }}</span>
        </button>
        <button type="button" role="menuitem" class="menu-item" :disabled="!removeCounts.notes" @click="$emit('remove', 'notes')">
          <span>Notes only</span><span class="menu-count">{{ removeCounts.notes }}</span>
        </button>
        <div class="menu-sep" />
        <button type="button" role="menuitem" class="menu-item danger" :disabled="!removeCounts.both" @click="$emit('remove', 'both')">
          <span>Cues and notes</span><span class="menu-count">{{ removeCounts.both }}</span>
        </button>
        <div class="menu-hint">Goes to the draft, then Apply</div>
      </div>
    </div>
    <span class="bar-sep" />
    <button type="button" class="bar-btn neutral deselect-text" title="Clear the selection, the rows stay as they are (Esc)" @click="$emit('deselect')">Deselect</button>
    <button type="button" class="bar-btn neutral deselect-icon" aria-label="Deselect" title="Clear the selection, the rows stay as they are (Esc)" @click="$emit('deselect')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18" /></svg>
    </button>
  </div>
</template>

<style scoped>
/* Floats bottom centre over the list, above the action bar. */
.sel-bar {
  position: absolute;
  left: 50%;
  bottom: 64px;
  z-index: 4;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 12px;
  background: #242424;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  white-space: nowrap;
}
.sel-count {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #0a84ff;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sel-label {
  color: #d4d4d4;
  font-size: 12px;
}
.bar-sep {
  width: 1px;
  height: 20px;
  background: #3a3a3a;
}
.bar-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  background: transparent;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  color: #d4d4d4;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}
.bar-btn:hover {
  background: #2a2a2a;
  border-color: #555555;
  color: #ffffff;
}
.bar-btn.active {
  border-color: #0a84ff;
  background: rgba(10, 132, 255, 0.15);
  color: #ffffff;
}
.bar-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.bar-btn svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.bar-btn svg.chevron {
  width: 10px;
  height: 10px;
  stroke-width: 2;
}
/* Neutral raised button (Deselect). */
.bar-btn.neutral {
  background: rgba(255, 255, 255, 0.06);
  border-color: #3a3a3a;
  color: #d4d4d4;
}
.bar-btn.neutral:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: #555555;
  color: #ffffff;
}
.bar-btn.neutral svg {
  color: #aeaeae;
}
.bar-btn.neutral:hover svg {
  color: #ffffff;
}
/* Main actions on the selection: blue tint, like From timeline / From playhead. */
.bar-btn.pick {
  background: rgba(10, 132, 255, 0.12);
  border-color: rgba(10, 132, 255, 0.45);
  color: #ffffff;
}
.bar-btn.pick svg {
  color: #0a84ff;
}
.bar-btn.pick:hover {
  background: rgba(10, 132, 255, 0.22);
  border-color: #0a84ff;
  color: #ffffff;
}
.bar-btn.pick.active {
  background: rgba(10, 132, 255, 0.30);
  border-color: #0a84ff;
}
/* Destructive menu: red tint; open looks like hover. */
.bar-btn.remove {
  background: rgba(239, 68, 68, 0.10);
  border-color: rgba(239, 68, 68, 0.45);
  color: #ffffff;
}
.bar-btn.remove svg {
  color: #ef4444;
}
.bar-btn.remove:hover,
.bar-btn.remove.active {
  background: rgba(239, 68, 68, 0.20);
  border-color: #ef4444;
  color: #ffffff;
}
.deselect-icon {
  display: none;
}

/* --- Remove menu: opens upwards from its button --- */
.menu-anchor {
  position: relative;
  display: flex;
}
.menu {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 14px);
  z-index: 5;
  transform: translateX(-50%);
  width: 230px;
  padding: 6px;
  background: #1e1e1e;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
}
.menu-title {
  padding: 4px 8px 6px;
  color: #888888;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: #f2f2f2;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease;
}
.menu-item > :first-child {
  flex: 1;
}
.menu-item:hover:not(:disabled) {
  background: #2a2a2a;
  color: #ffffff;
}
.menu-item:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px #0a84ff;
}
.menu-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.menu-item.danger {
  color: #ef4444;
}
.menu-count {
  color: #9c9c9c;
  font-variant-numeric: tabular-nums;
}
.menu-sep {
  height: 1px;
  margin: 6px 0;
  background: #2a2a2a;
}
.menu-hint {
  padding: 6px 8px 2px;
  color: #888888;
  font-size: 11px;
}

/* Narrow window: Remove keeps its icons, Deselect becomes an x. */
@container sections (max-width: 600px) {
  .sel-bar {
    gap: 6px;
    padding: 0 8px;
  }
  .sel-label,
  .bar-btn .btn-label,
  .deselect-text {
    display: none;
  }
  .deselect-icon {
    display: inline-flex;
  }
  .bar-btn {
    padding: 0 8px;
  }
}
</style>
