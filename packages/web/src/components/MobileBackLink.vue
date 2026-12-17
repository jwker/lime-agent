<script setup lang="ts">
import { useRouter } from "vue-router";
import { goBackOr } from "../lib/navigation.js";

const props = defineProps<{
  to: string;
  label: string;
}>();

const router = useRouter();

function handleClick(event: MouseEvent): void {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  goBackOr(router, props.to);
}
</script>

<template>
  <a
    class="mobile-back-button"
    :href="to"
    :aria-label="label"
    data-mobile-back
    @click="handleClick"
  >
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  </a>
</template>
