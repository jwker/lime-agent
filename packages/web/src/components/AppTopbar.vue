<script setup lang="ts">
import { RouterLink, useRouter } from "vue-router";
import { clearToken } from "../composables/useToken.js";

const router = useRouter();

async function logout(): Promise<void> {
  clearToken();
  await router.replace("/login");
}
</script>

<template>
  <header class="topbar">
    <RouterLink class="brand" to="/"><b>lime</b><span>agents</span></RouterLink>
    <slot />
    <span class="spacer"></span>
    <slot name="actions" />
    <button class="btn btn-ghost btn-sm topbar-logout" type="button" @click="logout">
      退出登录
    </button>
  </header>
</template>
