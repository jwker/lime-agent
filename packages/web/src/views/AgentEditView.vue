<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetail,
  AgentDetailResponse,
  AgentMeta,
  AgentUpdateResponse,
  SyncErrorPayload,
  UpdateAgentInput,
} from "../api/types.js";
import AgentForm from "../components/AgentForm.vue";
import AppTopbar from "../components/AppTopbar.vue";
import NoticeWarn from "../components/NoticeWarn.vue";

const route = useRoute();
const router = useRouter();
const meta = ref<AgentMeta | null>(null);
const agent = ref<AgentDetail | null>(null);
const status = ref<"loading" | "ready" | "error">("loading");
const loadError = ref<ErrorDescription | null>(null);
const saving = ref(false);
const saveError = ref<ErrorDescription | null>(null);
const saveSuccess = ref("");
const syncing = ref(false);
const syncNotice = ref<{
  origin: "save" | "sync";
  message: string;
  hint?: string;
} | null>(null);
let requestSeq = 0;

const agentId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
});

function toSyncNotice(error: SyncErrorPayload): {
  origin: "save" | "sync";
  message: string;
  hint?: string;
} {
  return {
    origin: "save",
    message: error.message,
    ...(error.hint === undefined ? {} : { hint: error.hint }),
  };
}

async function load(): Promise<void> {
  const id = agentId.value;
  const seq = ++requestSeq;
  status.value = "loading";
  loadError.value = null;
  saveError.value = null;
  saveSuccess.value = "";
  syncNotice.value = null;
  try {
    const [metaResponse, detailResponse] = await Promise.all([
      apiRequest<AgentMeta>("/api/meta"),
      apiRequest<AgentDetailResponse>(
        `/api/agents/${encodeURIComponent(id)}`,
      ),
    ]);
    if (seq !== requestSeq) return;
    meta.value = metaResponse;
    agent.value = detailResponse.agent;
    status.value = "ready";
  } catch (caught) {
    if (seq !== requestSeq) return;
    meta.value = null;
    agent.value = null;
    loadError.value = describeError(caught, "无法加载 Agent 配置。");
    status.value = "error";
  }
}

async function save(payload: UpdateAgentInput): Promise<void> {
  if (saving.value) return;
  const id = agentId.value;
  saving.value = true;
  saveError.value = null;
  saveSuccess.value = "";
  syncNotice.value = null;
  try {
    const response = await apiRequest<AgentUpdateResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
    agent.value = response.agent;
    if (response.syncError !== undefined) {
      syncNotice.value = toSyncNotice(response.syncError);
    } else {
      saveSuccess.value = "保存成功。";
    }
  } catch (caught) {
    saveError.value = describeError(caught, "保存 Agent 失败。");
  } finally {
    saving.value = false;
  }
}

async function syncAgent(): Promise<void> {
  if (syncing.value || status.value !== "ready") return;
  const id = agentId.value;
  syncing.value = true;
  saveSuccess.value = "";
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}/sync`,
      { method: "POST" },
    );
    agent.value = response.agent;
    syncNotice.value = null;
    saveSuccess.value = "同步成功。";
  } catch (caught) {
    const described = describeError(caught, "同步失败。");
    syncNotice.value = {
      origin: syncNotice.value?.origin === "save" ? "save" : "sync",
      message: described.message,
      ...(described.hint === undefined ? {} : { hint: described.hint }),
    };
  } finally {
    syncing.value = false;
  }
}

function cancel(): void {
  void router.push(`/agents/${encodeURIComponent(agentId.value)}`);
}

watch(
  agentId,
  () => {
    void load();
  },
  { immediate: true },
);

onUnmounted(() => {
  requestSeq += 1;
});
</script>

<template>
  <div class="detail-page edit-page">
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
      <div
        v-if="status === 'loading'"
        class="detail-card detail-state"
        role="status"
      >
        正在加载 Agent 配置…
      </div>

      <div v-else-if="status === 'error'" class="detail-card">
        <NoticeWarn :message="loadError?.message ?? '无法加载 Agent 配置。'" />
        <div v-if="loadError?.hint" class="page-hint">{{ loadError.hint }}</div>
        <div class="detail-actions">
          <button class="btn" type="button" @click="load">重试</button>
          <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
        </div>
      </div>

      <div v-else-if="meta && agent" class="detail-card create-card">
        <header class="detail-head create-head">
          <div class="detail-heading">
            <h1 class="serif">编辑 Agent</h1>
            <p class="detail-desc">
              修改配置后保存，核心层会写入 agent.json 并同步生成配置。
            </p>
          </div>
        </header>

        <div v-if="saveSuccess" class="page-hint save-status" role="status">
          {{ saveSuccess }}
        </div>

        <div v-if="agent.warnings.length > 0" class="detail-notices">
          <NoticeWarn
            v-for="(warning, index) in agent.warnings"
            :key="index"
            :message="warning"
          />
        </div>

        <div v-if="syncNotice" class="create-error sync-notice" role="alert">
          <NoticeWarn
            :message="
              syncNotice.origin === 'save'
                ? '配置已保存，但同步失败'
                : '同步失败'
            "
          />
          <div class="page-hint">{{ syncNotice.message }}</div>
          <div v-if="syncNotice.hint" class="page-hint">
            {{ syncNotice.hint }}
          </div>
          <div class="detail-actions">
            <button
              class="btn btn-sm"
              type="button"
              data-resync
              :disabled="syncing"
              @click="syncAgent"
            >
              {{ syncing ? "正在同步…" : "重新同步" }}
            </button>
          </div>
        </div>

        <AgentForm
          :key="agent.config.id"
          :meta="meta"
          mode="edit"
          :initial-config="agent.config"
          :submitting="saving"
          :server-error="saveError"
          @update="save"
          @cancel="cancel"
        />
      </div>
    </main>
  </div>
</template>
