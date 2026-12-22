<script setup lang="ts">
import { computed } from "vue";
import {
  handleMarkdownCopyClick,
  handleMarkdownImageError,
} from "../lib/markdown-interactions.js";
import { renderChatMarkdown } from "../lib/markdown.js";

const props = defineProps<{ text: string }>();

const html = computed(() => renderChatMarkdown(props.text));
</script>

<template>
  <div
    class="chat-markdown"
    @click="handleMarkdownCopyClick"
    @error.capture="handleMarkdownImageError"
    v-html="html"
  ></div>
</template>
