<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { ModelListResult } from "../api/types.js";
import {
  groupModels,
  parseModelList,
  type ModelOption,
} from "../lib/model-list.js";

const props = withDefaults(
  defineProps<{
    model: string | null;
    disabled?: boolean;
    busy?: boolean;
  }>(),
  {
    disabled: false,
    busy: false,
  },
);

const emit = defineEmits<{
  select: [model: string];
}>();

const open = ref(false);
const triggerRef = ref<HTMLButtonElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const loading = ref(false);
const error = ref<ErrorDescription | null>(null);
const options = ref<ModelOption[]>([]);
const query = ref("");
const activeIndex = ref(0);
let fetchSeq = 0;

const filteredOptions = computed(() => {
  const normalized = query.value.trim().toLowerCase();
  if (normalized.length === 0) return options.value;
  return options.value.filter(
    (option) =>
      option.id.toLowerCase().includes(normalized) ||
      option.provider.toLowerCase().includes(normalized) ||
      option.model.toLowerCase().includes(normalized),
  );
});

const filteredGroups = computed(() => groupModels(filteredOptions.value));

const optionIndexById = computed(() => {
  const indexes = new Map<string, number>();
  filteredOptions.value.forEach((option, index) => {
    indexes.set(option.id, index);
  });
  return indexes;
});

let pendingFocusRestore = false;
let unmounted = false;

watch(filteredOptions, (next) => {
  activeIndex.value = next.length > 0 ? 0 : -1;
});

watch(
  () => props.disabled || props.busy,
  (blocked) => {
    if (!blocked) void nextTick(restoreFocusIfPossible);
  },
);

async function fetchModels(): Promise<void> {
  const seq = ++fetchSeq;
  loading.value = true;
  error.value = null;
  options.value = [];
  try {
    const result = await apiRequest<ModelListResult>("/api/models");
    if (seq !== fetchSeq) return;
    if (result.ok) {
      const output = result.output ?? "";
      options.value = parseModelList(output);
      if (options.value.length === 0 && output.trim().length > 0) {
        error.value = { message: "无法解析模型列表输出。" };
      }
    } else {
      error.value = { message: result.message };
    }
  } catch (caught) {
    if (seq !== fetchSeq) return;
    error.value = describeError(caught, "无法列出模型。");
  } finally {
    if (seq === fetchSeq) {
      loading.value = false;
    }
  }
}

async function openPicker(): Promise<void> {
  if (props.disabled || props.busy || open.value) return;
  query.value = "";
  error.value = null;
  options.value = [];
  activeIndex.value = -1;
  pendingFocusRestore = false;
  open.value = true;
  void fetchModels();
  await nextTick();
  searchInput.value?.focus();
}

function restoreFocusIfPossible(): void {
  if (!pendingFocusRestore || open.value || unmounted) return;
  const trigger = triggerRef.value;
  if (trigger === null || trigger.disabled) return;
  pendingFocusRestore = false;
  trigger.focus();
}

function closePicker(): void {
  if (!open.value) return;
  open.value = false;
  fetchSeq += 1;
  loading.value = false;
  pendingFocusRestore = true;
  void nextTick(restoreFocusIfPossible);
}

function selectOption(option: ModelOption): void {
  emit("select", option.id);
  closePicker();
}

function optionIndex(option: ModelOption): number {
  return optionIndexById.value.get(option.id) ?? -1;
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePicker();
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (filteredOptions.value.length === 0) return;
    activeIndex.value =
      activeIndex.value < 0
        ? 0
        : Math.min(activeIndex.value + 1, filteredOptions.value.length - 1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (filteredOptions.value.length === 0) return;
    activeIndex.value =
      activeIndex.value <= 0
        ? filteredOptions.value.length - 1
        : activeIndex.value - 1;
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const option =
      filteredOptions.value[activeIndex.value] ?? filteredOptions.value[0];
    if (option !== undefined) {
      selectOption(option);
    }
  }
}

function onOptionKeydown(event: KeyboardEvent, option: ModelOption): void {
  if (event.key === "Enter" || event.key === " " || event.key === "Space") {
    event.preventDefault();
    selectOption(option);
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    event.preventDefault();
    closePicker();
  }
}

onMounted(() => {
  window.addEventListener("keydown", onWindowKeydown);
});

onBeforeUnmount(() => {
  unmounted = true;
  fetchSeq += 1;
  window.removeEventListener("keydown", onWindowKeydown);
});
</script>

<template>
  <div class="direct-model-picker">
    <button
      ref="triggerRef"
      class="btn direct-model-picker-trigger"
      type="button"
      data-model-picker-trigger
      aria-haspopup="dialog"
      aria-controls="direct-model-picker-dialog"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-label="model ? `当前模型：${model}，点击选择模型` : '选择模型'"
      :disabled="disabled || busy"
      @click="openPicker"
    >
      <span class="direct-model-picker-label">模型</span>
      <span class="direct-model-picker-value mono" data-current-model>
        {{ model ?? "选择模型" }}
      </span>
      <span class="direct-model-picker-caret" aria-hidden="true">▾</span>
    </button>

    <template v-if="open">
      <div
        class="overlay is-open model-picker-overlay"
        @click.self="closePicker"
      ></div>
      <div
        id="direct-model-picker-dialog"
        class="dialog is-open model-picker-dialog direct-model-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="direct-model-picker-title"
        data-direct-model-picker
      >
        <div class="dialog-head">
          <h2 id="direct-model-picker-title">选择模型</h2>
          <button
            class="btn btn-sm btn-ghost dialog-close"
            type="button"
            aria-label="关闭模型选择器"
            @click="closePicker"
          >
            ×
          </button>
        </div>
        <div class="model-picker-search">
          <input
            ref="searchInput"
            v-model="query"
            class="input"
            type="search"
            name="direct-model-search"
            autocomplete="off"
            autocapitalize="off"
            placeholder="搜索模型或 Provider"
            aria-label="搜索模型或 Provider"
            aria-controls="direct-model-picker-options"
            :aria-activedescendant="
              activeIndex >= 0 && filteredOptions[activeIndex]
                ? `direct-model-picker-option-${activeIndex}`
                : undefined
            "
            data-direct-model-search
            @keydown="onSearchKeydown"
          />
        </div>
        <div
          id="direct-model-picker-options"
          class="model-picker-body"
          role="listbox"
          aria-label="模型列表"
        >
          <div
            v-if="loading"
            class="hint model-picker-status"
            role="status"
          >
            正在加载模型列表…
          </div>
          <div
            v-else-if="error"
            class="model-picker-error"
            role="alert"
            data-model-list-error
          >
            <div>{{ error.message }}</div>
            <div v-if="error.hint" class="page-hint">{{ error.hint }}</div>
            <button
              class="btn btn-sm"
              type="button"
              data-retry-models
              :disabled="loading"
              @click="fetchModels"
            >
              重试
            </button>
          </div>
          <div
            v-else-if="options.length === 0"
            class="hint model-picker-status"
          >
            没有可用模型。
          </div>
          <div
            v-else-if="filteredOptions.length === 0"
            class="hint model-picker-status"
          >
            没有匹配的模型。
          </div>
          <template v-else>
            <section
              v-for="group in filteredGroups"
              :key="group.provider"
              class="model-picker-group"
            >
              <div class="model-picker-group-head">
                <span>{{ group.provider }}</span>
                <span class="model-picker-count">{{ group.options.length }}</span>
              </div>
              <button
                v-for="option in group.options"
                :id="`direct-model-picker-option-${optionIndex(option)}`"
                :key="option.id"
                class="model-picker-option"
                :class="{ 'is-selected': option.id === model }"
                type="button"
                role="option"
                :aria-selected="option.id === model ? 'true' : 'false'"
                :data-model-option="option.id"
                @click="selectOption(option)"
                @keydown="onOptionKeydown($event, option)"
              >
                <span class="model-picker-option-main">
                  <span class="model-picker-option-name mono">
                    {{ option.model }}
                  </span>
                  <span class="model-picker-option-meta">
                    上下文 {{ option.context }} · 最大输出 {{ option.maxOut }}
                  </span>
                </span>
                <span class="model-picker-option-tags">
                  <span v-if="option.supportsThinking" class="model-picker-tag">
                    思考
                  </span>
                  <span v-if="option.supportsImages" class="model-picker-tag">
                    图像
                  </span>
                  <span
                    v-if="option.id === model"
                    class="model-picker-check"
                    aria-hidden="true"
                  >
                    ✓
                  </span>
                </span>
              </button>
            </section>
          </template>
        </div>
      </div>
    </template>
  </div>
</template>
