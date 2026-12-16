<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <RouterLink class="brand" to="/" aria-label="Lime Agents">
    <span class="brand-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path
          d="M12 3.4c.66 5.3 4.3 8.94 9.6 9.6-5.3.66-8.94 4.3-9.6 9.6-.66-5.3-4.3-8.94-9.6-9.6 5.3-.66 8.94-4.3 9.6-9.6Z"
          fill="currentColor"
        />
      </svg>
    </span>
    <b>lime</b>
    <span>agents</span>
  </RouterLink>
</template>
