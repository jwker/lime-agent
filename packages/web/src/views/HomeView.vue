<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError, apiRequest } from "../api/client.js";
import { clearToken } from "../composables/useToken.js";

const router = useRouter();
const status = ref<"loading" | "ready" | "error">("loading");
const error = ref("");

const statusLabel = computed(() => {
  if (status.value === "ready") return "已连接";
  if (status.value === "error") return "连接异常";
  return "验证中";
});

const statusTagClass = computed(() => {
  if (status.value === "ready") return "tag-green";
  if (status.value === "error") return "tag-red";
  return "tag-yellow";
});

onMounted(async () => {
  try {
    await apiRequest<{ ok: boolean }>("/api/auth/verify");
    status.value = "ready";
  } catch (caught) {
    if (caught instanceof ApiError && caught.status === 401) {
      await router.replace({ path: "/login", query: { redirect: "/" } });
      return;
    }
    status.value = "error";
    error.value = caught instanceof Error ? caught.message : "无法连接服务器。";
  }
});

async function logout(): Promise<void> {
  clearToken();
  await router.replace("/login");
}
</script>

<template>
  <div class="home">
    <header class="topbar">
      <div class="brand"><b>lime</b><span>agents</span></div>
      <div class="spacer"></div>
      <span class="tag" :class="statusTagClass">{{ statusLabel }}</span>
      <button class="btn btn-ghost btn-sm" type="button" @click="logout">退出登录</button>
    </header>

    <main class="launcher">
      <div class="launcher-head">
        <div>
          <h1 class="serif home-title">Agent 管理</h1>
          <p class="muted">令牌验证通过，管理界面正在准备中。</p>
        </div>
      </div>

      <div v-if="status === 'error'" class="notice notice-warn home-notice">
        <span>{{ error }}</span>
      </div>

      <section class="group">
        <div class="group-head">
          <h2>即将推出</h2>
          <span class="launcher-hint">Agent 列表、创建与编辑</span>
        </div>
        <div class="empty">
          <b>管理界面占位</b>
          <p>后续任务将在这里提供 Agent 列表、创建、详情编辑与同步能力。</p>
        </div>
      </section>
    </main>
  </div>
</template>
