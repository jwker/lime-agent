<script setup lang="ts">
import { computed } from "vue";
import { renderChatMarkdown } from "../lib/markdown.js";

const props = defineProps<{ text: string }>();

const html = computed(() => renderChatMarkdown(props.text));
</script>

<template>
  <div class="chat-markdown" v-html="html"></div>
</template>
