<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import { avatarFor, fallbackIconFor } from "../lib/avatar.js";

const props = withDefaults(
  defineProps<{ id: string; icon?: string; size?: number }>(),
  {
    size: 40,
  },
);

const mark = computed(() => avatarFor(props.id));
const emoji = computed(() => {
  const icon = props.icon?.trim();
  return icon !== undefined && icon.length > 0
    ? icon
    : fallbackIconFor(props.id);
});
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
    <span class="avatar-emoji">{{ emoji }}</span>
  </span>
</template>
