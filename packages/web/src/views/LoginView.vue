<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError, verifyServerToken } from "../api/client.js";
import BrandMark from "../components/BrandMark.vue";
import { getToken, setToken } from "../composables/useToken.js";

const route = useRoute();
const router = useRouter();

const token = ref("");
const error = ref("");
const submitting = ref(false);
const showToken = ref(false);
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
  <main class="login login-app">
    <span class="login-glow pink" aria-hidden="true"></span>
    <span class="login-glow lav" aria-hidden="true"></span>
    <span class="login-glow cyan" aria-hidden="true"></span>

    <div class="login-wrap">
      <div class="login-brand">
        <BrandMark />
      </div>

      <section class="login-card">
        <span class="login-emblem" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path
              d="M12 3.4c.66 5.3 4.3 8.94 9.6 9.6-5.3.66-8.94 4.3-9.6 9.6-.66-5.3-4.3-8.94-9.6-9.6 5.3-.66 8.94-4.3 9.6-9.6Z"
              fill="currentColor"
            />
          </svg>
        </span>
        <h1>输入访问令牌</h1>
        <p class="login-lead">
          令牌在运行 <span class="mono">lime serve</span> 的终端输出里，或者在数据根目录下的
          <span class="mono">server-token</span> 文件里。
        </p>
        <form class="login-form" novalidate @submit.prevent="submit">
          <label for="token">访问令牌</label>
          <div class="login-input-wrap">
            <input
              ref="inputRef"
              v-model="token"
              id="token"
              class="input mono"
              :type="showToken ? 'text' : 'password'"
              autocomplete="off"
              placeholder="粘贴令牌"
              :disabled="submitting"
              @input="error = ''"
            />
            <button
              class="login-eye"
              type="button"
              :aria-label="showToken ? '隐藏令牌' : '显示令牌'"
              :aria-pressed="showToken"
              @click="showToken = !showToken"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M2.8 12s3.3-5.5 9.2-5.5S21.2 12 21.2 12s-3.3 5.5-9.2 5.5S2.8 12 2.8 12Z" />
                <circle cx="12" cy="12" r="2.4" />
                <path v-if="showToken" d="M4 4l16 16" />
              </svg>
            </button>
          </div>
          <div class="hint" :class="{ 'is-error': error.length > 0 }" aria-live="polite">
            {{ submitting ? "正在验证…" : error }}
          </div>
          <button class="btn btn-primary login-submit" type="submit" :disabled="submitting">
            {{ submitting ? "正在验证…" : "进入" }}
          </button>
        </form>
        <p class="foot login-foot">
          令牌只保存在这台设备的浏览器里。局域网使用普通 HTTP，令牌和 Agent
          配置在网络上明文传输，只在可信网络里使用。
        </p>
      </section>
    </div>
  </main>
</template>
