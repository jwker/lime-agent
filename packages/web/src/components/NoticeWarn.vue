<script setup lang="ts">
defineProps<{ message: string }>();
</script>

<template>
  <div class="notice notice-warn">
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17.2v.3" />
    </svg>
    <span>{{ message }}</span>
  </div>
</template>
