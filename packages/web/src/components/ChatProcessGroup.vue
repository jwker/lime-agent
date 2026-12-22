<script setup lang="ts">
import { computed } from "vue";
import {
  processGroupAriaLabel,
  processGroupStatsText,
  summarizeProcessGroup,
  type ProcessGroup,
  type ProcessItem,
} from "../lib/process-groups.js";
import ChatProcessItem from "./ChatProcessItem.vue";

const props = defineProps<{
  group: ProcessGroup;
  items: ProcessItem[];
  expanded: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
}>();

const parts = computed(() => summarizeProcessGroup(props.group, props.items));
const statsText = computed(() => processGroupStatsText(parts.value));
const ariaLabel = computed(() =>
  processGroupAriaLabel(props.expanded, parts.value),
);
const toggleHint = computed(() =>
  props.expanded ? "收起过程明细" : "展开过程明细",
);
const hintId = computed(
  () =>
    `process-group-hint-${(props.group.itemIds[0] ?? "").replace(
      /[^a-zA-Z0-9_-]/g,
      "-",
    )}`,
);
</script>

<template>
  <section
    class="process-group"
    :data-process-group="group.itemIds[0]"
    :data-process-group-expanded="expanded ? 'true' : 'false'"
  >
    <span :id="hintId" class="process-group-hint">{{ toggleHint }}</span>
    <button
      class="process-group-summary"
      type="button"
      :aria-expanded="expanded"
      :aria-label="ariaLabel"
      :aria-describedby="hintId"
      :title="toggleHint"
      @click="emit('toggle')"
    >
      <svg
        class="process-group-chevron"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
      <span class="process-group-label">过程</span>
      <span
        v-if="statsText.length > 0"
        class="process-group-sep"
        aria-hidden="true"
        >·</span
      >
      <span v-if="statsText.length > 0" class="process-group-stats">{{
        statsText
      }}</span>
      <span v-if="parts.failure !== null" class="process-group-failure">
        <svg
          class="icon"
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
        {{ parts.failure }}
      </span>
      <span v-if="parts.active !== null" class="process-group-active">
        <i class="spinner" aria-hidden="true"></i>
        <span class="process-group-active-text">{{ parts.active }}</span>
      </span>
    </button>
    <div v-if="expanded" class="process-group-items" data-process-group-items>
      <ChatProcessItem v-for="item in items" :key="item.id" :item="item" />
    </div>
  </section>
</template>
