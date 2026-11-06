<script setup>
import { useToast } from '../../composables/useToast.js'

const { toast } = useToast()
</script>

<template>
  <Transition name="toast">
    <div v-if="toast" class="toast" :class="toast.kind" role="status">{{ toast.message }}</div>
  </Transition>
</template>

<style scoped>
/* Bottom right, over Apply and Undo where most messages come from, clear of the selection bar and
   the Fill popovers in the middle. Clicks pass through, so it never blocks a button under it. */
.toast {
  position: fixed;
  right: 16px;
  bottom: 64px;
  z-index: 1000;
  max-width: min(520px, calc(100vw - 32px));
  pointer-events: none;
  background: #242424;
  color: #dddddd;
  font-size: 12px;
  line-height: 1.4;
  border: 1px solid #0a84ff;
  border-radius: 6px;
  padding: 10px 14px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
}
.toast.error {
  border-color: #ef4444;
}
.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
