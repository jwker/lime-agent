<script setup lang="ts">
import { computed, ref } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentKind,
  AgentMeta,
  AgentRuntimeKind,
  CreateAgentInput,
  ModelListResult,
  PromptMode,
  ThinkingLevel,
} from "../api/types.js";
import NoticeWarn from "./NoticeWarn.vue";

const props = defineProps<{
  meta: AgentMeta;
  submitting?: boolean;
  serverError?: ErrorDescription | null;
}>();

const emit = defineEmits<{
  submit: [payload: CreateAgentInput];
  cancel: [];
}>();

function defaultOption<T extends string>(
  options: readonly T[],
  preferred: T,
): T {
  if (options.includes(preferred)) return preferred;
  return options[0] ?? preferred;
}

const id = ref("");
const name = ref("");
const description = ref("");
const model = ref(props.meta.defaultModel ?? "");
const thinking = ref<ThinkingLevel>(
  defaultOption(props.meta.thinkingLevels, "medium"),
);
const prompt = ref("");
const promptMode = ref<PromptMode>(
  defaultOption(props.meta.promptModes, "append"),
);
const kind = ref<AgentKind>(
  defaultOption(props.meta.kinds, "conversational"),
);
const runtime = ref<AgentRuntimeKind>(
  defaultOption(props.meta.runtimes, "pi-cli"),
);
const selectedTools = ref<string[]>([...props.meta.defaultTools]);
const customToolInput = ref("");
const inputSchemaText = ref("");
const outputSchemaText = ref("");

const idError = ref("");
const modelError = ref("");
const promptError = ref("");
const inputSchemaError = ref("");
const outputSchemaError = ref("");

const modelListLoading = ref(false);
const modelListOutput = ref("");
const modelListError = ref<ErrorDescription | null>(null);

async function loadModels(): Promise<void> {
  if (modelListLoading.value) return;
  const keyword = model.value.trim();
  modelListLoading.value = true;
  modelListError.value = null;
  modelListOutput.value = "";
  try {
    const result = await apiRequest<ModelListResult>(
      `/api/models?keyword=${encodeURIComponent(keyword)}`,
    );
    if (result.ok) {
      modelListOutput.value = result.output;
    } else {
      modelListError.value = { message: result.message };
    }
  } catch (caught) {
    modelListError.value = describeError(caught, "无法列出模型。");
  } finally {
    modelListLoading.value = false;
  }
}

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

  idError.value = trimmedId.length === 0 ? "id 不能为空。" : "";
  modelError.value = trimmedModel.length === 0 ? "模型不能为空。" : "";
  promptError.value = trimmedPrompt.length === 0 ? "提示词不能为空。" : "";

  const inputParsed = parseSchema(inputSchemaText.value);
  const outputParsed = parseSchema(outputSchemaText.value);
  inputSchemaError.value = inputParsed.ok ? "" : inputParsed.message;
  outputSchemaError.value = outputParsed.ok ? "" : outputParsed.message;

  if (
    idError.value.length > 0 ||
    modelError.value.length > 0 ||
    promptError.value.length > 0 ||
    inputSchemaError.value.length > 0 ||
    outputSchemaError.value.length > 0
  ) {
    return;
  }

  const payload: CreateAgentInput = {
    id: trimmedId,
    name: name.value.trim() || trimmedId,
    description: description.value.trim(),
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
              class="btn btn-sm"
              type="button"
              data-list-models
              :disabled="modelListLoading"
              @click="loadModels"
            >
              {{ modelListLoading ? "正在加载…" : "列出模型" }}
            </button>
          </div>
          <div class="hint" :class="{ 'is-error': modelError.length > 0 }">
            {{ modelError }}
          </div>
          <div
            v-if="modelListLoading"
            class="hint model-list-status"
            role="status"
          >
            正在加载模型列表…
          </div>
          <div
            v-else-if="modelListError"
            class="hint is-error model-list-error"
            role="alert"
          >
            <div>{{ modelListError.message }}</div>
            <div v-if="modelListError.hint" class="page-hint">
              {{ modelListError.hint }}
            </div>
          </div>
          <details
            v-if="modelListOutput.length > 0"
            class="model-output"
            open
          >
            <summary>模型列表</summary>
            <pre class="code model-output-text">{{ modelListOutput }}</pre>
          </details>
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
      <p class="form-note">扩展和技能创建后可在编辑页配置。</p>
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
        {{ submitting ? "正在创建…" : "创建 Agent" }}
      </button>
    </div>
  </form>
</template>
