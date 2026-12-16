<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetailResponse,
  AgentMeta,
  CreateAgentInput,
} from "../api/types.js";
import AgentForm from "../components/AgentForm.vue";
import AppTopbar from "../components/AppTopbar.vue";
import NoticeWarn from "../components/NoticeWarn.vue";

const router = useRouter();
const meta = ref<AgentMeta | null>(null);
const status = ref<"loading" | "ready" | "error">("loading");
const loadError = ref<ErrorDescription | null>(null);
const submitting = ref(false);
const submitError = ref<ErrorDescription | null>(null);
let requestSeq = 0;

async function loadMeta(): Promise<void> {
  const seq = ++requestSeq;
  status.value = "loading";
  loadError.value = null;
  try {
    const response = await apiRequest<AgentMeta>("/api/meta");
    if (seq !== requestSeq) return;
    meta.value = response;
    status.value = "ready";
  } catch (caught) {
    if (seq !== requestSeq) return;
    meta.value = null;
    loadError.value = describeError(caught, "无法加载表单配置。");
    status.value = "error";
  }
}

async function createAgent(payload: CreateAgentInput): Promise<void> {
  if (submitting.value) return;
  submitting.value = true;
  submitError.value = null;
  try {
    const response = await apiRequest<AgentDetailResponse>("/api/agents", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await router.replace(
      `/agents/${encodeURIComponent(response.agent.config.id)}`,
    );
  } catch (caught) {
    submitError.value = describeError(caught, "创建 Agent 失败。");
  } finally {
    submitting.value = false;
  }
}

function cancel(): void {
  void router.push("/");
}

onMounted(() => {
  void loadMeta();
});

onUnmounted(() => {
  requestSeq += 1;
});
</script>

<template>
  <div class="detail-page create-page">
    <AppTopbar hide-brand>
      <button
        class="btn btn-sm topbar-back"
        type="button"
        aria-label="返回上一页"
        title="返回上一页"
        data-back
        @click="router.back()"
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
      </button>
    </AppTopbar>

    <main class="detail-container">
      <div v-if="status === 'loading'" class="detail-card detail-state" role="status">
        正在加载表单配置…
      </div>

      <div v-else-if="status === 'error'" class="detail-card">
        <NoticeWarn :message="loadError?.message ?? '无法加载表单配置。'" />
        <div v-if="loadError?.hint" class="page-hint">{{ loadError.hint }}</div>
        <div class="detail-actions">
          <button class="btn" type="button" @click="loadMeta">重试</button>
          <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
        </div>
      </div>

      <div v-else-if="meta" class="detail-card create-card">
        <header class="detail-head create-head">
          <div class="detail-heading">
            <h1 class="serif">新建 Agent</h1>
            <p class="detail-desc">填写配置后创建新的 Agent。</p>
          </div>
        </header>
        <AgentForm
          :meta="meta"
          :submitting="submitting"
          :server-error="submitError"
          @submit="createAgent"
          @cancel="cancel"
        />
      </div>
    </main>
  </div>
</template>
