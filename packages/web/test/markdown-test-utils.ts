import { renderChatMarkdown } from "../src/lib/markdown.js";

export function renderChatHtml(markdown: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = renderChatMarkdown(markdown);
  return container;
}
