<script setup lang="ts">
import { watchEffect } from "vue";
import { BACKGROUND_PRESETS, useBackground } from "../composables/useBackground.js";

const { current } = useBackground();

watchEffect(() => {
  document.documentElement.dataset.background = current.value;
});
</script>

<template>
  <div class="bg-stack" aria-hidden="true">
    <div
      v-for="preset in BACKGROUND_PRESETS"
      :key="preset.key"
      class="bg-layer"
      :class="[`bg-${preset.key}`, { 'is-active': current === preset.key }]"
      :data-bg="preset.key"
    ></div>
  </div>
</template>
