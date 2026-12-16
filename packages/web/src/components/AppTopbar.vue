<script setup lang="ts">
import { useRouter } from "vue-router";
import { clearToken } from "../composables/useToken.js";
import BrandMark from "./BrandMark.vue";

defineProps<{
  hideBrand?: boolean;
}>();

const router = useRouter();

async function logout(): Promise<void> {
  clearToken();
  await router.replace("/login");
}
</script>

<template>
  <header class="topbar">
    <BrandMark v-if="!hideBrand" />
    <slot />
    <span class="spacer"></span>
    <slot name="actions" />
    <button class="btn btn-ghost btn-sm topbar-logout" type="button" @click="logout">
      退出登录
    </button>
  </header>
</template>
