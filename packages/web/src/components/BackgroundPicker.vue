<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import {
  BACKGROUND_PRESETS,
  useBackground,
  type BackgroundKey,
} from "../composables/useBackground.js";

const { current, setBackground } = useBackground();
const open = ref(false);
const root = ref<HTMLElement | null>(null);

function toggle(event: MouseEvent): void {
  event.stopPropagation();
  open.value = !open.value;
}

function choose(key: BackgroundKey): void {
  setBackground(key);
  open.value = false;
}

function onDocumentPointerDown(event: Event): void {
  if (!open.value) return;
  const target = event.target;
  if (root.value !== null && target instanceof Node && root.value.contains(target)) {
    return;
  }
  open.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") open.value = false;
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div ref="root" class="bg-picker-wrap">
    <button
      class="icon-btn swatch-trigger"
      type="button"
      :data-current="current"
      aria-label="更换背景"
      aria-haspopup="dialog"
      :aria-expanded="open"
      title="更换背景"
      @click="toggle"
    >
      <svg
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 3a9 9 0 0 0 0 18" />
        <path d="M12 3v18" />
      </svg>
      <span
        class="swatch-trigger-dot"
        :class="`bg-${current}`"
        aria-hidden="true"
      ></span>
    </button>

    <div v-if="open" class="bg-picker" role="dialog" aria-label="选择背景">
      <h4>选择背景</h4>
      <div class="swatches">
        <button
          v-for="preset in BACKGROUND_PRESETS"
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
</template>
