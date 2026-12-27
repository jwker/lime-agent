<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { clearToken } from "../composables/useToken.js";
import BackgroundPicker from "./BackgroundPicker.vue";

const router = useRouter();
const open = ref(false);
const backgroundOpen = ref(false);
const root = ref<HTMLElement | null>(null);

function close(): void {
  open.value = false;
  backgroundOpen.value = false;
}

function toggle(): void {
  open.value = !open.value;
  if (!open.value) {
    backgroundOpen.value = false;
  }
}

function openBackgroundPicker(): void {
  open.value = false;
  backgroundOpen.value = true;
}

function onDocumentPointerDown(event: Event): void {
  const target = event.target;
  if (
    open.value &&
    root.value !== null &&
    target instanceof Node &&
    !root.value.contains(target)
  ) {
    close();
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    close();
  }
}

async function logout(): Promise<void> {
  close();
  clearToken();
  await router.replace("/login");
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
  window.addEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div ref="root" class="app-more">
    <button
      class="btn app-more-trigger"
      type="button"
      aria-label="更多操作"
      aria-haspopup="menu"
      :aria-expanded="open"
      data-agent-menu
      @click="toggle"
    >
      更多
    </button>
    <div
      v-if="open"
      class="menu is-open app-more-menu"
      role="menu"
      aria-label="页面操作"
    >
      <RouterLink role="menuitem" to="/" data-nav-chat @click="close">
        会话
      </RouterLink>
      <RouterLink role="menuitem" to="/agents" data-nav-agents @click="close">
        Agent 管理
      </RouterLink>
      <RouterLink role="menuitem" to="/trash" data-trash-link @click="close">
        回收站
      </RouterLink>
      <button
        type="button"
        role="menuitem"
        class="app-more-background"
        :class="{ 'is-open': backgroundOpen }"
        aria-haspopup="dialog"
        :aria-expanded="backgroundOpen"
        data-background-menu
        @click="openBackgroundPicker"
      >
        背景
      </button>
      <button
        type="button"
        role="menuitem"
        class="menu-danger"
        data-logout
        @click="logout"
      >
        退出登录
      </button>
    </div>
    <BackgroundPicker
      v-if="backgroundOpen"
      @select="close"
      @close="close"
    />
  </div>
</template>
