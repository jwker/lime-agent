<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentConfig,
  AgentKind,
  AgentMeta,
  AgentRuntimeKind,
  CreateAgentInput,
  ModelListResult,
  PromptMode,
  ThinkingLevel,
  UpdateAgentInput,
} from "../api/types.js";
import AgentAvatar from "./AgentAvatar.vue";
import NoticeWarn from "./NoticeWarn.vue";
import { fallbackIconFor } from "../lib/avatar.js";
import {
  AGENT_ICON_PRESET_GROUPS,
  DEFAULT_AGENT_ICON,
  validateAgentIconInput,
} from "../lib/agent-icon.js";
import {
  groupModels,
  parseModelList,
  type ModelOption,
} from "../lib/model-list.js";

const props = defineProps<{
  meta: AgentMeta;
  mode?: "create" | "edit";
  initialConfig?: AgentConfig;
  submitting?: boolean;
  serverError?: ErrorDescription | null;
}>();

const emit = defineEmits<{
  submit: [payload: CreateAgentInput];
  update: [payload: UpdateAgentInput];
  cancel: [];
}>();

const isEdit = computed(() => props.mode === "edit");
const initial = props.initialConfig;

function defaultOption<T extends string>(
  options: readonly T[],
  preferred: T,
): T {
  if (options.includes(preferred)) return preferred;
  return options[0] ?? preferred;
}

const id = ref(initial?.id ?? "");
const name = ref(initial?.name ?? "");
const description = ref(initial?.description ?? "");
const savedIcon = initial?.icon?.trim();
const icon = ref(
  savedIcon !== undefined && savedIcon.length > 0
    ? savedIcon
    : initial !== undefined
      ? fallbackIconFor(initial.id)
      : DEFAULT_AGENT_ICON,
);
const customIconInput = ref("");
const customIconTouched = ref(false);
const model = ref(initial?.model ?? props.meta.defaultModel ?? "");
const thinking = ref<ThinkingLevel>(
  initial?.thinking ?? defaultOption(props.meta.thinkingLevels, "medium"),
);
const prompt = ref(initial?.prompt ?? "");
const promptMode = ref<PromptMode>(
  initial?.promptMode ?? defaultOption(props.meta.promptModes, "append"),
);
const kind = ref<AgentKind>(
  initial?.kind ?? defaultOption(props.meta.kinds, "conversational"),
);
const runtime = ref<AgentRuntimeKind>(
  initial?.runtime ?? defaultOption(props.meta.runtimes, "pi-cli"),
);
const selectedTools = ref<string[]>(
  initial ? [...initial.tools] : [...props.meta.defaultTools],
);
const extensions = ref<string[]>(
  initial ? [...initial.extensions] : [],
);
const skills = ref<string[]>(initial ? [...initial.skills] : []);
const customToolInput = ref("");
const inputSchemaText = ref(
  initial?.inputSchema === undefined
    ? ""
    : JSON.stringify(initial.inputSchema, null, 2),
);
const outputSchemaText = ref(
  initial?.outputSchema === undefined
    ? ""
    : JSON.stringify(initial.outputSchema, null, 2),
);

const idError = ref("");
const iconError = ref("");
const previewAgentId = computed(() =>
  isEdit.value ? (initial?.id ?? "") : id.value.trim() || "new-agent",
);
const modelError = ref("");
const promptError = ref("");
const inputSchemaError = ref("");
const outputSchemaError = ref("");

const modelPickerOpen = ref(false);
const modelListLoading = ref(false);
const modelList = ref<ModelOption[]>([]);
const modelListError = ref<ErrorDescription | null>(null);
const modelQuery = ref("");
const modelSearchInput = ref<HTMLInputElement | null>(null);

function selectIconPreset(emoji: string): void {
  icon.value = emoji;
  customIconInput.value = "";
  customIconTouched.value = false;
  iconError.value = "";
}

function handlePresetKeydown(event: KeyboardEvent, emoji: string): void {
  if (event.key === "Enter" || event.key === " " || event.key === "Space") {
    event.preventDefault();
    selectIconPreset(emoji);
  }
}

function onCustomIconInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  customIconInput.value = value;
  customIconTouched.value = true;
  const result = validateAgentIconInput(value);
  if (result.ok) {
    icon.value = result.icon;
    iconError.value = "";
  } else {
    iconError.value = result.message;
  }
}

function commitCustomIcon(): void {
  if (!customIconTouched.value) return;
  const result = validateAgentIconInput(customIconInput.value);
  if (result.ok) {
    icon.value = result.icon;
    iconError.value = "";
  } else {
    iconError.value = result.message;
  }
}

async function fetchModels(): Promise<void> {
  if (modelListLoading.value) return;
  modelListLoading.value = true;
  modelListError.value = null;
  modelList.value = [];
  try {
    const result = await apiRequest<ModelListResult>("/api/models");
    if (result.ok) {
      const output = result.output ?? "";
      modelList.value = parseModelList(output);
      if (modelList.value.length === 0 && output.trim().length > 0) {
        modelListError.value = { message: "无法解析模型列表输出。" };
      }
    } else {
      modelListError.value = { message: result.message };
    }
  } catch (caught) {
    modelListError.value = describeError(caught, "无法列出模型。");
  } finally {
    modelListLoading.value = false;
  }
}

async function openModelPicker(): Promise<void> {
  modelQuery.value = "";
  modelListError.value = null;
  modelList.value = [];
  modelPickerOpen.value = true;
  void fetchModels();
  await nextTick();
  modelSearchInput.value?.focus();
}

function closeModelPicker(): void {
  modelPickerOpen.value = false;
}

function selectModel(option: ModelOption): void {
  model.value = option.id;
  modelError.value = "";
  closeModelPicker();
}

function handleModelPickerKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && modelPickerOpen.value) {
    closeModelPicker();
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleModelPickerKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleModelPickerKeydown);
});

const selectedModelId = computed(() => model.value.trim());

const filteredModelGroups = computed(() => {
  const query = modelQuery.value.trim().toLowerCase();
  const matched =
    query.length === 0
      ? modelList.value
      : modelList.value.filter(
          (option) =>
            option.provider.toLowerCase().includes(query) ||
            option.model.toLowerCase().includes(query),
        );
  return groupModels(matched);
});

const customTools = computed(() =>
  selectedTools.value.filter(
    (tool) => !props.meta.builtinTools.includes(tool),
  ),
);

function isToolSelected(tool: string): boolean {
  return selectedTools.value.includes(tool);
}

function toggleTool(tool: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  if (checked) {
    if (!selectedTools.value.includes(tool)) {
      selectedTools.value = [...selectedTools.value, tool];
    }
  } else {
    selectedTools.value = selectedTools.value.filter((item) => item !== tool);
  }
}

function addCustomTool(): void {
  const value = customToolInput.value.trim();
  if (value.length === 0) return;
  if (!selectedTools.value.includes(value)) {
    selectedTools.value = [...selectedTools.value, value];
  }
  customToolInput.value = "";
}

function addExtension(): void {
  extensions.value = [...extensions.value, ""];
}

function removeExtension(index: number): void {
  extensions.value = extensions.value.filter((_, itemIndex) => itemIndex !== index);
}

function addSkill(): void {
  skills.value = [...skills.value, ""];
}

function removeSkill(index: number): void {
  skills.value = skills.value.filter((_, itemIndex) => itemIndex !== index);
}

type ParsedSchema =
  | { ok: true; value?: Record<string, unknown> }
  | { ok: false; message: string };

function parseSchema(text: string): ParsedSchema {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return { ok: false, message: "必须是 JSON 对象。" };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "格式错误";
    return { ok: false, message: `JSON 解析失败：${detail}` };
  }
}

function handleSubmit(): void {
  const trimmedId = id.value.trim();
  const trimmedModel = model.value.trim();
  const trimmedPrompt = prompt.value.trim();

  idError.value =
    !isEdit.value && trimmedId.length === 0 ? "id 不能为空。" : "";
  modelError.value = trimmedModel.length === 0 ? "模型不能为空。" : "";
  promptError.value = trimmedPrompt.length === 0 ? "提示词不能为空。" : "";

  let iconInvalid = false;
  if (customIconTouched.value) {
    const customResult = validateAgentIconInput(customIconInput.value);
    if (!customResult.ok) {
      iconError.value = customResult.message;
      iconInvalid = true;
    } else {
      icon.value = customResult.icon;
      iconError.value = "";
    }
  }
  const selectedResult = validateAgentIconInput(icon.value);
  if (!selectedResult.ok) {
    iconError.value = selectedResult.message;
    iconInvalid = true;
  }

  const inputParsed = parseSchema(inputSchemaText.value);
  const outputParsed = parseSchema(outputSchemaText.value);
  inputSchemaError.value = inputParsed.ok ? "" : inputParsed.message;
  outputSchemaError.value = outputParsed.ok ? "" : outputParsed.message;

  if (
    idError.value.length > 0 ||
    iconInvalid ||
    modelError.value.length > 0 ||
    promptError.value.length > 0 ||
    inputSchemaError.value.length > 0 ||
    outputSchemaError.value.length > 0
  ) {
    return;
  }

  const nameValue = name.value.trim() || trimmedId;

  if (isEdit.value) {
    const payload: UpdateAgentInput = {
      name: nameValue,
      description: description.value.trim(),
      icon: icon.value,
      model: trimmedModel,
      thinking: thinking.value,
      tools: [...selectedTools.value],
      prompt: trimmedPrompt,
      promptMode: promptMode.value,
      extensions: extensions.value
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
      skills: skills.value
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
      kind: kind.value,
      runtime: runtime.value,
      inputSchema:
        inputParsed.ok && inputParsed.value !== undefined
          ? inputParsed.value
          : null,
      outputSchema:
        outputParsed.ok && outputParsed.value !== undefined
          ? outputParsed.value
          : null,
    };
    emit("update", payload);
    return;
  }

  const payload: CreateAgentInput = {
    id: trimmedId,
    name: nameValue,
    description: description.value.trim(),
    icon: icon.value,
    model: trimmedModel,
    thinking: thinking.value,
    tools: [...selectedTools.value],
    prompt: trimmedPrompt,
    promptMode: promptMode.value,
    kind: kind.value,
    runtime: runtime.value,
    ...(inputParsed.ok && inputParsed.value !== undefined
      ? { inputSchema: inputParsed.value }
      : {}),
    ...(outputParsed.ok && outputParsed.value !== undefined
      ? { outputSchema: outputParsed.value }
      : {}),
  };
  emit("submit", payload);
}
</script>

<template>
  <form class="agent-form" novalidate @submit.prevent="handleSubmit">
    <div v-if="serverError" class="create-error">
      <NoticeWarn :message="serverError.message" />
      <div v-if="serverError.hint" class="page-hint">{{ serverError.hint }}</div>
    </div>

    <div class="form-section">
      <h3>基础</h3>
      <div class="field">
        <label for="id">id</label>
        <div>
          <input
            id="id"
            v-model="id"
            name="id"
            class="input mono"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            placeholder="小写字母、数字和连字符"
            :readonly="isEdit"
            @input="idError = ''"
          />
          <div class="hint" :class="{ 'is-error': idError.length > 0 }">
            {{ idError }}
          </div>
        </div>
      </div>
      <div class="field">
        <label for="name">名称</label>
        <div>
          <input id="name" v-model="name" name="name" class="input" type="text" />
        </div>
      </div>
      <div class="field">
        <label for="description">描述</label>
        <div>
          <input
            id="description"
            v-model="description"
            name="description"
            class="input"
            type="text"
          />
        </div>
      </div>
      <div class="field" data-icon-field>
        <label id="icon-field-label" for="icon-custom-input">图标</label>
        <div class="agent-icon-picker">
          <div class="agent-icon-picker-top">
            <div class="agent-icon-preview" data-icon-preview>
              <AgentAvatar
                :id="previewAgentId"
                :icon="icon"
                :size="52"
              />
            </div>
            <div class="agent-icon-current-wrap">
              <span
                class="agent-icon-current"
                data-current-icon
                role="status"
                aria-live="polite"
              >
                当前图标：{{ icon }}
              </span>
              <span class="hint agent-icon-tip">
                点击预设或输入单个 Emoji 作为 Agent 图标。
              </span>
            </div>
          </div>
          <div
            class="agent-icon-presets"
            role="group"
            aria-labelledby="icon-field-label"
          >
            <div
              v-for="group in AGENT_ICON_PRESET_GROUPS"
              :key="group.label"
              class="agent-icon-group"
              role="group"
              :aria-label="`${group.label}预设图标`"
              data-icon-group
            >
              <span class="agent-icon-group-label" aria-hidden="true">
                {{ group.label }}
              </span>
              <div class="agent-icon-grid">
                <button
                  v-for="emoji in group.icons"
                  :key="emoji"
                  class="agent-icon-option"
                  :class="{ 'is-selected': icon === emoji }"
                  type="button"
                  :aria-label="`${group.label}：${emoji}`"
                  :aria-pressed="icon === emoji ? 'true' : 'false'"
                  :data-icon-option="emoji"
                  @click="selectIconPreset(emoji)"
                  @keydown="handlePresetKeydown($event, emoji)"
                >
                  {{ emoji }}
                </button>
              </div>
            </div>
          </div>
          <div class="agent-icon-custom">
            <span class="agent-icon-custom-label" aria-hidden="true">
              自定义 Emoji
            </span>
            <input
              id="icon-custom-input"
              name="icon"
              class="input agent-icon-input"
              type="text"
              autocomplete="off"
              autocapitalize="off"
              placeholder="输入或粘贴单个 Emoji"
              aria-label="自定义图标（单个 Emoji）"
              :aria-invalid="iconError.length > 0 ? 'true' : undefined"
              aria-describedby="icon-error-hint"
              :value="customIconInput"
              @input="onCustomIconInput"
              @keydown.enter.prevent="commitCustomIcon"
            />
          </div>
          <div
            id="icon-error-hint"
            class="hint icon-error-hint"
            :class="{ 'is-error': iconError.length > 0 }"
            :role="iconError.length > 0 ? 'alert' : undefined"
            aria-live="polite"
          >
            {{
              iconError || "支持组合 Emoji、国旗和肤色修饰，只能输入一个 Emoji。"
            }}
          </div>
        </div>
      </div>
      <div class="field">
        <label for="model">模型</label>
        <div>
          <div class="field-row">
            <input
              id="model"
              v-model="model"
              name="model"
              class="input mono"
              type="text"
              autocomplete="off"
              placeholder="provider/modelId"
              @input="modelError = ''"
            />
            <button
              class="btn model-picker-trigger"
              type="button"
              data-list-models
              aria-label="选择模型"
              title="选择模型"
              aria-haspopup="dialog"
              :aria-expanded="modelPickerOpen ? 'true' : 'false'"
              @click="openModelPicker"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M8 6h12M8 12h12M8 18h12" />
                <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
                <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
                <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
              </svg>
            </button>
          </div>
          <div class="hint" :class="{ 'is-error': modelError.length > 0 }">
            {{ modelError }}
          </div>
        </div>
      </div>
      <div class="field">
        <label for="thinking">推理强度</label>
        <div>
          <select
            id="thinking"
            v-model="thinking"
            name="thinking"
            class="select"
          >
            <option
              v-for="level in meta.thinkingLevels"
              :key="level"
              :value="level"
            >
              {{ level }}
            </option>
          </select>
        </div>
      </div>
    </div>

    <div class="form-section">
      <h3>提示词</h3>
      <div class="field">
        <label for="prompt">提示词</label>
        <div>
          <textarea
            id="prompt"
            v-model="prompt"
            name="prompt"
            class="textarea"
            rows="7"
            @input="promptError = ''"
          ></textarea>
          <div class="hint" :class="{ 'is-error': promptError.length > 0 }">
            {{ promptError }}
          </div>
        </div>
      </div>
      <div class="field">
        <label>提示词模式</label>
        <div>
          <div class="radios">
            <label v-for="mode in meta.promptModes" :key="mode">
              <input
                v-model="promptMode"
                type="radio"
                name="promptMode"
                :value="mode"
              />
              {{ mode }}
            </label>
          </div>
          <div class="hint">
            append 追加到 pi 默认系统提示末尾；replace 替换默认系统提示正文。
          </div>
        </div>
      </div>
    </div>

    <div class="form-section">
      <h3>工具</h3>
      <div class="field">
        <label>内置工具</label>
        <div>
          <div class="checks">
            <label
              v-for="tool in meta.builtinTools"
              :key="tool"
              class="check"
              :class="{ 'is-on': isToolSelected(tool) }"
            >
              <input
                type="checkbox"
                name="tools"
                :value="tool"
                :checked="isToolSelected(tool)"
                @change="toggleTool(tool, $event)"
              />
              {{ tool }}
            </label>
            <label
              v-for="tool in customTools"
              :key="tool"
              class="check is-on"
            >
              <input
                type="checkbox"
                name="tools"
                :value="tool"
                checked
                @change="toggleTool(tool, $event)"
              />
              {{ tool }}
            </label>
          </div>
        </div>
      </div>
      <div class="field">
        <label for="customTool">自定义工具</label>
        <div>
          <div class="field-row">
            <input
              id="customTool"
              v-model="customToolInput"
              name="customTool"
              class="input mono"
              type="text"
              autocomplete="off"
              placeholder="工具名称"
              @keydown.enter.prevent="addCustomTool"
            />
            <button class="btn btn-sm" type="button" @click="addCustomTool">
              添加
            </button>
          </div>
          <div class="hint">内置工具以外的名称按自定义工具保留。</div>
        </div>
      </div>
    </div>

    <div v-if="isEdit" class="form-section">
      <h3>扩展与技能</h3>
      <div class="field">
        <label>扩展路径</label>
        <div>
          <ul v-if="extensions.length > 0" class="pathlist">
            <li v-for="(_entry, index) in extensions" :key="index">
              <input
                v-model="extensions[index]"
                name="extensions"
                class="input mono"
                type="text"
                placeholder="extensions/tool.ts"
                :aria-label="`扩展路径 ${index + 1}`"
              />
              <button
                class="btn btn-sm btn-ghost"
                type="button"
                :aria-label="`移除扩展 ${index + 1}`"
                @click="removeExtension(index)"
              >
                移除
              </button>
            </li>
          </ul>
          <button class="btn btn-sm" type="button" @click="addExtension">
            添加扩展
          </button>
          <div class="hint">
            扩展路径必须是相对 Agent 目录的路径，且位于 extensions/ 目录内。
          </div>
        </div>
      </div>
      <div class="field">
        <label>技能路径</label>
        <div>
          <ul v-if="skills.length > 0" class="pathlist">
            <li v-for="(_entry, index) in skills" :key="index">
              <input
                v-model="skills[index]"
                name="skills"
                class="input mono"
                type="text"
                placeholder="skills/helper/SKILL.md"
                :aria-label="`技能路径 ${index + 1}`"
              />
              <button
                class="btn btn-sm btn-ghost"
                type="button"
                :aria-label="`移除技能 ${index + 1}`"
                @click="removeSkill(index)"
              >
                移除
              </button>
            </li>
          </ul>
          <button class="btn btn-sm" type="button" @click="addSkill">
            添加技能
          </button>
          <div class="hint">
            技能路径必须是相对 Agent 目录的路径，且位于 skills/ 目录内。
          </div>
        </div>
      </div>
    </div>

    <div class="form-section">
      <h3>高级</h3>
      <div class="field">
        <label for="kind">Agent 类型</label>
        <div>
          <select id="kind" v-model="kind" name="kind" class="select">
            <option v-for="value in meta.kinds" :key="value" :value="value">
              {{ value }}
            </option>
          </select>
        </div>
      </div>
      <div class="field">
        <label for="runtime">运行方式</label>
        <div>
          <select id="runtime" v-model="runtime" name="runtime" class="select">
            <option v-for="value in meta.runtimes" :key="value" :value="value">
              {{ value }}
            </option>
          </select>
        </div>
      </div>
      <p v-if="!isEdit" class="form-note">
        扩展和技能创建后可在编辑页配置。
      </p>
      <div class="field">
        <label for="inputSchema">输入模式</label>
        <div>
          <textarea
            id="inputSchema"
            v-model="inputSchemaText"
            name="inputSchema"
            class="textarea mono"
            rows="5"
            placeholder="留空表示没有"
            @input="inputSchemaError = ''"
          ></textarea>
          <div
            class="hint"
            :class="{ 'is-error': inputSchemaError.length > 0 }"
          >
            {{ inputSchemaError || "留空表示没有；填写 JSON 对象。" }}
          </div>
        </div>
      </div>
      <div class="field">
        <label for="outputSchema">输出模式</label>
        <div>
          <textarea
            id="outputSchema"
            v-model="outputSchemaText"
            name="outputSchema"
            class="textarea mono"
            rows="5"
            placeholder="留空表示没有"
            @input="outputSchemaError = ''"
          ></textarea>
          <div
            class="hint"
            :class="{ 'is-error': outputSchemaError.length > 0 }"
          >
            {{ outputSchemaError || "留空表示没有；填写 JSON 对象。" }}
          </div>
        </div>
      </div>
    </div>

    <div class="form-actions">
      <button class="btn btn-ghost" type="button" @click="emit('cancel')">
        取消
      </button>
      <button class="btn btn-primary" type="submit" :disabled="submitting">
        {{
          submitting
            ? isEdit
              ? "正在保存…"
              : "正在创建…"
            : isEdit
              ? "保存 Agent"
              : "创建 Agent"
        }}
      </button>
    </div>

    <template v-if="modelPickerOpen">
      <div
        class="overlay is-open model-picker-overlay"
        @click.self="closeModelPicker"
      ></div>
      <div
        class="dialog is-open model-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-picker-title"
        data-model-picker
      >
        <div class="dialog-head">
          <h2 id="model-picker-title">选择模型</h2>
          <button
            class="btn btn-sm btn-ghost dialog-close"
            type="button"
            aria-label="关闭"
            @click="closeModelPicker"
          >
            ×
          </button>
        </div>
        <div class="model-picker-search">
          <input
            ref="modelSearchInput"
            v-model="modelQuery"
            class="input"
            type="search"
            name="model-search"
            autocomplete="off"
            autocapitalize="off"
            placeholder="搜索模型或 Provider"
            aria-label="搜索模型或 Provider"
            data-model-search
            @keydown.enter.prevent
          />
        </div>
        <div class="model-picker-body">
          <div
            v-if="modelListLoading"
            class="hint model-picker-status"
            role="status"
          >
            正在加载模型列表…
          </div>
          <div
            v-else-if="modelListError"
            class="model-picker-error"
            role="alert"
          >
            <div>{{ modelListError.message }}</div>
            <div v-if="modelListError.hint" class="page-hint">
              {{ modelListError.hint }}
            </div>
            <button
              class="btn btn-sm"
              type="button"
              data-retry-models
              :disabled="modelListLoading"
              @click="fetchModels"
            >
              重试
            </button>
          </div>
          <div
            v-else-if="modelList.length === 0"
            class="hint model-picker-status"
          >
            没有可用模型。
          </div>
          <div
            v-else-if="filteredModelGroups.length === 0"
            class="hint model-picker-status"
          >
            没有匹配的模型。
          </div>
          <template v-else>
            <section
              v-for="group in filteredModelGroups"
              :key="group.provider"
              class="model-picker-group"
            >
              <div class="model-picker-group-head">
                <span>{{ group.provider }}</span>
                <span class="model-picker-count">{{ group.options.length }}</span>
              </div>
              <button
                v-for="option in group.options"
                :key="option.id"
                class="model-picker-option"
                :class="{ 'is-selected': option.id === selectedModelId }"
                type="button"
                :data-model-option="option.id"
                @click="selectModel(option)"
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
                    v-if="option.id === selectedModelId"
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
  </form>
</template>
