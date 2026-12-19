<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <RouterLink class="brand" to="/" aria-label="Lime Agents">
    <span class="brand-badge" aria-hidden="true">
      <img src="/app-icon.png" alt="" />
    </span>
    <b>lime</b>
    <span>agents</span>
  </RouterLink>
</template>
