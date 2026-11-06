import { computed, onBeforeUnmount, onDeactivated, reactive } from 'vue'
import { slotOf } from './useSectionDraft.js'

// Row selection, per track and keyed like the draft. Actions use the selected rows that are shown
// (rows is the filtered list). tableWrap is the scrolling element around the table.
export function useRowSelection(trackKey, rows, tableWrap) {
  const selectedByTrack = reactive({})
  const selected = computed(() => selectedByTrack[trackKey.value] ?? {})
  const selectedRows = computed(() => rows.value.filter((r) => selected.value[r.key]))
  const allSelected = computed(() => rows.value.length > 0 && selectedRows.value.length === rows.value.length)

  const editable = () => slotOf(selectedByTrack, trackKey.value)

  // Shift+click selects every row between the last clicked one and this one.
  let lastToggled = null
  function toggleRow(row, value, event) {
    const list = rows.value
    const index = list.indexOf(row)
    const anchor = event?.shiftKey && lastToggled !== null ? list.findIndex((r) => r.key === lastToggled) : -1
    const [from, to] = anchor >= 0 ? [Math.min(anchor, index), Math.max(anchor, index)] : [index, index]
    const s = editable()
    for (let i = from; i <= to; i++) {
      if (value) s[list[i].key] = true
      else delete s[list[i].key]
    }
    lastToggled = row.key
  }

  // With any row selected, the first click clears the selection; with none it selects all shown rows.
  function toggleAll() {
    const s = editable()
    const select = selectedRows.value.length === 0
    for (const row of rows.value) {
      if (select) s[row.key] = true
      else delete s[row.key]
    }
  }

  function clearSelection() {
    delete selectedByTrack[trackKey.value]
    lastToggled = null
  }

  function selectRows(list) {
    clearSelection()
    const s = editable()
    for (const row of list) s[row.key] = true
  }

  // Mouse clicks are handled on pointerdown; this keeps Space / Enter on a focused checkbox working.
  function onCheckToggle(row, value, event) {
    if (event.detail === 0) toggleRow(row, value, event)
  }

  // Drag over the checkboxes: the first row sets the mode (select or clear) and every row between it
  // and the row under the pointer follows, so a fast move skips nothing and moving back shrinks the
  // range. Near the list edges it scrolls. The row is found by position on every frame, because rows
  // scrolling under a still pointer fire no pointer events.
  let drag = null // { mode, from, base, last, x, y, t }
  let dragFrame = 0
  const DRAG_EDGE = 36

  function onCheckDown(row, event) {
    if (event.button !== 0) return
    // No focus or text selection while dragging; the checkbox click that follows is ignored.
    event.preventDefault()
    if (event.shiftKey) {
      toggleRow(row, !selected.value[row.key], event)
      return
    }
    drag = {
      mode: !selected.value[row.key],
      from: rows.value.indexOf(row),
      base: { ...selected.value },
      last: null,
      x: event.clientX,
      y: event.clientY,
    }
    dragTo(row.key)
    window.addEventListener('pointermove', onDragMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    window.addEventListener('blur', endDrag)
    dragFrame = requestAnimationFrame(dragTick)
  }

  // Hit-tests right away too: a quick flick can end before the next frame.
  function onDragMove(event) {
    drag.y = event.clientY
    dragHitTest()
  }

  function dragTo(key) {
    const list = rows.value
    const to = list.findIndex((r) => r.key === key)
    if (to < 0) return
    const s = editable()
    for (const k of Object.keys(s)) if (!drag.base[k]) delete s[k]
    for (const k of Object.keys(drag.base)) s[k] = true
    for (let i = Math.min(drag.from, to); i <= Math.max(drag.from, to); i++) {
      if (drag.mode) s[list[i].key] = true
      else delete s[list[i].key]
    }
    drag.last = key
  }

  // The visible part of the list body: below the sticky header, above the floating selection bar.
  function listBounds(wrap) {
    const box = wrap.getBoundingClientRect()
    return {
      top: box.top + (wrap.querySelector('thead')?.offsetHeight ?? 0),
      bottom: box.bottom - (selectedRows.value.length ? 64 : 0),
    }
  }

  function dragHitTest() {
    const wrap = tableWrap.value
    if (!drag || !wrap) return
    const { top, bottom } = listBounds(wrap)
    const y = Math.min(Math.max(drag.y, top + 1), bottom - 1)
    const tr = document.elementFromPoint(drag.x, y)?.closest('tr[data-key]')
    if (tr && tr.dataset.key !== drag.last) dragTo(tr.dataset.key)
  }

  // Scroll speed grows with the depth into the edge zone, up to ~1.5 px/ms. It is time-based, so a
  // low frame rate does not slow it down; long frames are capped so the list never jumps far.
  function dragTick(now) {
    if (!drag) return
    const wrap = tableWrap.value
    const dt = Math.min(100, drag.t ? now - drag.t : 16)
    drag.t = now
    if (wrap) {
      const { top, bottom } = listBounds(wrap)
      const depth = drag.y < top + DRAG_EDGE ? drag.y - top - DRAG_EDGE : drag.y > bottom - DRAG_EDGE ? drag.y - bottom + DRAG_EDGE : 0
      if (depth) wrap.scrollTop += Math.sign(depth) * Math.min(1.5, Math.abs(depth) / 48) * dt
      dragHitTest()
    }
    dragFrame = requestAnimationFrame(dragTick)
  }

  function endDrag() {
    cancelAnimationFrame(dragFrame)
    window.removeEventListener('pointermove', onDragMove)
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('pointercancel', endDrag)
    window.removeEventListener('blur', endDrag)
    if (drag) lastToggled = drag.last
    drag = null
  }

  // The tool is kept alive between tool switches: a drag must not outlive it being hidden.
  onDeactivated(endDrag)
  onBeforeUnmount(endDrag)

  return { selected, selectedRows, allSelected, toggleAll, clearSelection, selectRows, onCheckDown, onCheckToggle }
}
