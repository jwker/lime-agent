<script setup lang="ts">
import {
  useBackground,
  type BackgroundKey,
} from "../composables/useBackground.js";

const emit = defineEmits<{
  select: [key: BackgroundKey];
}>();

const { current, gradients, solids, setBackground } = useBackground();

function choose(key: BackgroundKey): void {
  setBackground(key);
  emit("select", key);
}
</script>

<template>
  <div
    class="bg-picker"
    role="dialog"
    aria-label="选择背景"
    data-background-picker
  >
    <h4>渐变</h4>
    <div class="swatches">
      <button
        v-for="preset in gradients"
        :key="preset.key"
        type="button"
        class="swatch-item"
        :aria-label="`${preset.name} · ${preset.rule}`"
        :title="`${preset.name} · ${preset.rule}`"
        :aria-pressed="current === preset.key"
        @click="choose(preset.key)"
      >
        <span
          class="swatch"
          :class="[`bg-${preset.key}`, { 'is-active': current === preset.key }]"
        ></span>
        <span class="swatch-name">{{ preset.name }}</span>
      </button>
    </div>

    <h4 class="swatches-heading">纯色</h4>
    <div class="swatches">
      <button
        v-for="preset in solids"
        :key="preset.key"
        type="button"
        class="swatch-item"
        :aria-label="`${preset.name} · ${preset.rule}`"
        :title="`${preset.name} · ${preset.rule}`"
        :aria-pressed="current === preset.key"
        @click="choose(preset.key)"
      >
        <span
          class="swatch"
          :class="[`bg-${preset.key}`, { 'is-active': current === preset.key }]"
        ></span>
        <span class="swatch-name">{{ preset.name }}</span>
      </button>
    </div>
  </div>
</template>
