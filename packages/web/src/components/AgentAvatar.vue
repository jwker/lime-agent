<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import { avatarFor } from "../lib/avatar.js";

const props = withDefaults(defineProps<{ id: string; size?: number }>(), {
  size: 40,
});

const mark = computed(() => avatarFor(props.id));
const avatarStyle = computed(
  () =>
    ({
      "--size": `${props.size}px`,
      "--mk-bg": mark.value.background,
      "--mk-fg": mark.value.foreground,
    }) as CSSProperties,
);
</script>

<template>
  <span class="avatar" :style="avatarStyle" aria-hidden="true">
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle v-if="mark.variant === 0" cx="12" cy="12" r="6.5" />
      <template v-else-if="mark.variant === 1">
        <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
        <circle cx="16" cy="8" r="2" fill="currentColor" stroke="none" />
        <circle cx="8" cy="16" r="2" fill="currentColor" stroke="none" />
        <circle cx="16" cy="16" r="2" fill="currentColor" stroke="none" />
      </template>
      <template v-else-if="mark.variant === 2">
        <circle cx="12" cy="12" r="6.5" />
        <path d="M12 5.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" stroke="none" />
      </template>
      <path v-else-if="mark.variant === 3" d="M12 6l6 10.5H6z" />
      <template v-else-if="mark.variant === 4">
        <rect x="6" y="6" width="12" height="12" rx="2" />
        <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" />
      </template>
      <template v-else-if="mark.variant === 5">
        <rect x="7" y="6" width="3.4" height="12" rx="1.7" fill="currentColor" stroke="none" />
        <rect x="13.6" y="9" width="3.4" height="9" rx="1.7" fill="currentColor" stroke="none" />
      </template>
      <path v-else-if="mark.variant === 6" d="M4 13c2.6-4.2 5.4-4.2 8 0s5.4 4.2 8 0" />
      <path v-else d="M12 6v12M6 12h12" />
    </svg>
  </span>
</template>
