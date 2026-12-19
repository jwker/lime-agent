<script setup lang="ts">
import { computed } from "vue";
import { fallbackIconFor } from "../lib/avatar.js";

const props = withDefaults(
  defineProps<{ id: string; icon?: string; size?: number }>(),
  {
    size: 40,
  },
);

const emoji = computed(() => {
  const icon = props.icon?.trim();
  return icon !== undefined && icon.length > 0
    ? icon
    : fallbackIconFor(props.id);
});
</script>

<template>
  <span
    class="avatar"
    :style="{ '--size': `${size}px` }"
    aria-hidden="true"
  >
    <span class="avatar-emoji">{{ emoji }}</span>
  </span>
</template>
