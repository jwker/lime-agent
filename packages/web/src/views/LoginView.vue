<script setup lang="ts">
import { ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { ApiError, verifyServerToken } from "../api/client.js";
import { getToken, setToken } from "../composables/useToken.js";

const route = useRoute();
const router = useRouter();

const token = ref("");
const error = ref("");
const submitting = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);

function resolveTarget(raw: unknown): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/login")) {
    return "/";
  }
  return value;
}

function errorText(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  if (caught instanceof Error) return caught.message;
  return "验证失败，请重试。";
}

async function submit(): Promise<void> {
  const candidate = token.value.trim();
  error.value = "";
  if (candidate.length === 0) {
    error.value = "令牌不能为空。";
    inputRef.value?.focus();
    return;
  }

  submitting.value = true;
  try {
    await verifyServerToken(candidate);
    setToken(candidate);
    if (getToken() !== candidate) {
      error.value = "浏览器无法保存令牌，请检查站点存储权限。";
      return;
    }
    await router.replace(resolveTarget(route.query.redirect));
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <main class="login">
    <div class="login-card">
      <RouterLink class="brand" to="/"><b>lime</b><span>agents</span></RouterLink>
      <h1>输入访问令牌</h1>
      <p>
        令牌在运行 <span class="mono">lime serve</span> 的终端输出里，或者在数据根目录下的
        <span class="mono">server-token</span> 文件里。
      </p>
      <form novalidate @submit.prevent="submit">
        <label for="token">访问令牌</label>
        <input
          ref="inputRef"
          v-model="token"
          id="token"
          class="input mono"
          type="password"
          autocomplete="off"
          placeholder="粘贴令牌"
          :disabled="submitting"
          @input="error = ''"
        />
        <div class="hint" :class="{ 'is-error': error.length > 0 }" aria-live="polite">
          {{ submitting ? "正在验证…" : error }}
        </div>
        <button class="btn btn-primary" type="submit" :disabled="submitting">
          {{ submitting ? "正在验证…" : "进入" }}
        </button>
      </form>
      <p class="foot">
        令牌只保存在这台设备的浏览器里。局域网使用普通 HTTP，令牌和 Agent
        配置在网络上明文传输，只在可信网络里使用。
      </p>
    </div>
  </main>
</template>
