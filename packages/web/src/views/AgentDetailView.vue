<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentDetail, AgentDetailResponse } from "../api/types.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import AppTopbar from "../components/AppTopbar.vue";
import ArchiveAgentDialog from "../components/ArchiveAgentDialog.vue";
import CopyAgentDialog from "../components/CopyAgentDialog.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useCopyArchiveActions } from "../composables/useCopyArchiveActions.js";

const KIND_LABELS: Record<string, string> = {
  conversational: "对话型",
  tool: "工具型",
  program: "程序型",
};

const route = useRoute();
const router = useRouter();
const agent = ref<AgentDetail | null>(null);
const status = ref<"loading" | "ready" | "error">("loading");
const error = ref<ErrorDescription | null>(null);
const syncing = ref(false);
const syncError = ref<ErrorDescription | null>(null);
const syncSuccess = ref("");
let requestSeq = 0;

const agentId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
});

const unknownKeys = computed(() => Object.keys(agent.value?.unknownFields ?? {}));
const unknownJson = computed(() =>
  JSON.stringify(agent.value?.unknownFields ?? {}, null, 2),
);

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

function jsonText(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

async function load(): Promise<void> {
  const id = agentId.value;
  const seq = ++requestSeq;
  status.value = "loading";
  error.value = null;
  syncError.value = null;
  syncSuccess.value = "";
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
    );
    if (seq !== requestSeq) return;
    agent.value = response.agent;
    status.value = "ready";
  } catch (caught) {
    if (seq !== requestSeq) return;
    agent.value = null;
    error.value = describeError(caught, "无法加载 Agent 详情。");
    status.value = "error";
  }
}

async function syncAgent(): Promise<void> {
  if (syncing.value) return;
  const id = agentId.value;
  syncing.value = true;
  syncError.value = null;
  syncSuccess.value = "";
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}/sync`,
      { method: "POST" },
    );
    if (id !== agentId.value) return;
    agent.value = response.agent;
    syncSuccess.value = "同步成功。";
  } catch (caught) {
    if (id !== agentId.value) return;
    syncError.value = describeError(caught, "同步失败。");
  } finally {
    syncing.value = false;
  }
}

const {
  copyTarget,
  copying,
  copyError,
  archiveTarget,
  archiving,
  archiveError,
  openCopy,
  closeCopy,
  submitCopy,
  openArchive,
  closeArchive,
  confirmArchive,
} = useCopyArchiveActions({
  async onCopySuccess(copied) {
    await router.replace(
      `/agents/${encodeURIComponent(copied.config.id)}`,
    );
  },
  async onArchiveSuccess() {
    await router.replace("/");
  },
});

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
  <div class="detail-page">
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
        正在加载 Agent 详情…
      </div>

      <div v-else-if="status === 'error'" class="detail-card">
        <NoticeWarn :message="error?.message ?? '无法加载 Agent 详情。'" />
        <div v-if="error?.hint" class="page-hint">{{ error.hint }}</div>
        <div class="detail-actions">
          <button class="btn" type="button" @click="load">重试</button>
          <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
        </div>
      </div>

      <article v-else-if="agent" class="detail-card">
        <header class="detail-head">
          <AgentAvatar :id="agent.config.id" :size="64" />
          <div class="detail-heading">
            <h1 class="serif">{{ agent.config.name }}</h1>
            <div class="detail-meta">
              <span class="mono faint">{{ agent.config.id }}</span>
              <span class="tag tag-outline mono">{{ agent.config.model }}</span>
            </div>
            <p class="detail-desc">{{ agent.config.description }}</p>
          </div>
          <div class="detail-head-actions">
            <RouterLink
              class="btn btn-sm btn-primary"
              :to="`/agents/${encodeURIComponent(agent.config.id)}/chat`"
              data-chat-agent
            >
              对话
            </RouterLink>
            <a
              class="btn btn-sm"
              :href="`/agents/${encodeURIComponent(agent.config.id)}/files`"
              target="_blank"
              rel="noopener"
              data-files-link
            >
              文件
            </a>
            <button
              class="btn btn-sm"
              type="button"
              data-sync-agent
              :disabled="syncing"
              @click="syncAgent"
            >
              {{ syncing ? "同步中…" : "同步" }}
            </button>
            <button
              class="btn btn-sm"
              type="button"
              data-copy-agent
              :disabled="copying || archiving"
              @click="
                openCopy({ id: agent.config.id, name: agent.config.name })
              "
            >
              复制
            </button>
            <RouterLink
              class="btn btn-sm"
              :to="`/agents/${encodeURIComponent(agent.config.id)}/edit`"
            >
              编辑
            </RouterLink>
            <button
              class="btn btn-sm btn-ghost"
              type="button"
              data-archive-agent
              :disabled="copying || archiving"
              @click="
                openArchive({ id: agent.config.id, name: agent.config.name })
              "
            >
              归档
            </button>
          </div>
        </header>

        <div v-if="syncSuccess" class="page-hint sync-status" role="status">
          {{ syncSuccess }}
        </div>

        <div v-if="syncError" class="detail-notices">
          <NoticeWarn
            :message="syncError.message"
          />
          <div v-if="syncError.hint" class="page-hint">{{ syncError.hint }}</div>
        </div>

        <div v-if="agent.warnings.length > 0" class="detail-notices">
          <NoticeWarn
            v-for="(warning, index) in agent.warnings"
            :key="index"
            :message="warning"
          />
        </div>

        <div class="detail-sections">
          <div class="form-section">
            <h3>基础信息</h3>
            <div class="field">
              <label>id</label>
              <div class="detail-value mono">{{ agent.config.id }}</div>
            </div>
            <div class="field">
              <label>名称</label>
              <div class="detail-value">{{ agent.config.name }}</div>
            </div>
            <div class="field">
              <label>描述</label>
              <div class="detail-value">{{ agent.config.description || "无" }}</div>
            </div>
            <div class="field">
              <label>模型</label>
              <div class="detail-value mono">{{ agent.config.model }}</div>
            </div>
            <div class="field">
              <label>推理强度</label>
              <div class="detail-value">
                <span class="tag tag-outline mono">{{ agent.config.thinking }}</span>
              </div>
            </div>
            <div class="field">
              <label>Agent 类型</label>
              <div class="detail-value">
                <span class="tag tag-blue">{{ kindLabel(agent.config.kind) }}</span>
                <span class="mono faint">{{ agent.config.kind }}</span>
              </div>
            </div>
            <div class="field">
              <label>运行方式</label>
              <div class="detail-value mono">{{ agent.config.runtime }}</div>
            </div>
          </div>

          <div class="form-section">
            <h3>提示词</h3>
            <div class="field">
              <label>提示词</label>
              <div>
                <pre v-if="agent.config.prompt.length > 0" class="code detail-prompt">{{
                  agent.config.prompt
                }}</pre>
                <span v-else class="faint">无</span>
              </div>
            </div>
            <div class="field">
              <label>提示词模式</label>
              <div class="detail-value mono">{{ agent.config.promptMode }}</div>
            </div>
          </div>

          <div class="form-section">
            <h3>工具</h3>
            <div class="field">
              <label>工具</label>
              <div class="detail-value">
                <template v-if="agent.config.tools.length > 0">
                  <span
                    v-for="tool in agent.config.tools"
                    :key="tool"
                    class="tag tag-outline mono"
                  >
                    {{ tool }}
                  </span>
                </template>
                <span v-else class="faint">无</span>
              </div>
            </div>
          </div>

          <div class="form-section">
            <h3>扩展与技能</h3>
            <div class="field">
              <label>扩展</label>
              <div>
                <ul v-if="agent.config.extensions.length > 0" class="pathlist">
                  <li v-for="extension in agent.config.extensions" :key="extension">
                    <span class="mono truncate">{{ extension }}</span>
                  </li>
                </ul>
                <span v-else class="faint">无</span>
              </div>
            </div>
            <div class="field">
              <label>技能</label>
              <div>
                <ul v-if="agent.config.skills.length > 0" class="pathlist">
                  <li v-for="skill in agent.config.skills" :key="skill">
                    <span class="mono truncate">{{ skill }}</span>
                  </li>
                </ul>
                <span v-else class="faint">无</span>
              </div>
            </div>
          </div>

          <div class="form-section">
            <h3>输入输出模式</h3>
            <div class="field">
              <label>输入模式</label>
              <div>
                <pre v-if="agent.config.inputSchema" class="code">{{
                  jsonText(agent.config.inputSchema)
                }}</pre>
                <span v-else class="faint">未设置</span>
              </div>
            </div>
            <div class="field">
              <label>输出模式</label>
              <div>
                <pre v-if="agent.config.outputSchema" class="code">{{
                  jsonText(agent.config.outputSchema)
                }}</pre>
                <span v-else class="faint">未设置</span>
              </div>
            </div>
          </div>
        </div>

        <div v-if="unknownKeys.length > 0" class="form-section">
          <h3>未知配置字段</h3>
          <pre class="code">{{ unknownJson }}</pre>
          <div class="page-hint">这些字段页面不认识，保存时会原样保留。</div>
        </div>
      </article>
    </main>

    <CopyAgentDialog
      :agent="copyTarget"
      :submitting="copying"
      :server-error="copyError"
      @submit="submitCopy"
      @close="closeCopy"
    />
    <ArchiveAgentDialog
      :agent="archiveTarget"
      :submitting="archiving"
      :server-error="archiveError"
      @confirm="confirmArchive"
      @close="closeArchive"
    />
  </div>
</template>
