<script setup lang="ts">
import {
  useBackground,
  type BackgroundKey,
} from "../composables/useBackground.js";

const emit = defineEmits<{
  select: [key: BackgroundKey];
  close: [];
}>();

const { current, gradients, solids, setBackground } = useBackground();

function choose(key: BackgroundKey): void {
  setBackground(key);
  emit("select", key);
}

function close(): void {
  emit("close");
}
</script>

<template>
  <Teleport to="body">
    <div
      class="overlay is-open bg-picker-overlay"
      @click.self="close"
    ></div>
    <div
      class="dialog is-open bg-picker-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bg-picker-title"
      data-background-picker
    >
      <div class="dialog-head">
        <h2 id="bg-picker-title">选择背景</h2>
        <button
          class="btn btn-sm btn-ghost dialog-close"
          type="button"
          aria-label="关闭"
          @click="close"
        >
          ×
        </button>
      </div>
      <div class="bg-picker-body">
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
    </div>
  </Teleport>
</template>
