import {
  IMAGE_FALLBACK_CLASS,
  resolveImageFallbackText,
} from "./markdown.js";

const COPY_FEEDBACK_MS = 1500;

const COPY_LABEL = "复制";
const COPIED_LABEL = "已复制";
const feedbackTimers = new WeakMap<HTMLButtonElement, number>();

function normalizeCodeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

function copyWithExecCommand(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

async function copyText(text: string): Promise<boolean> {
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (typeof clipboard?.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // 继续尝试旧式复制命令。
    }
  }
  return copyWithExecCommand(text);
}

export function copyPlainText(text: string): Promise<boolean> {
  return copyText(text);
}

function showCopiedFeedback(button: HTMLButtonElement): void {
  const existingTimer = feedbackTimers.get(button);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
  }
  button.textContent = COPIED_LABEL;
  const timer = window.setTimeout(() => {
    button.textContent = COPY_LABEL;
    feedbackTimers.delete(button);
  }, COPY_FEEDBACK_MS);
  feedbackTimers.set(button, timer);
}

async function copyCodeBlock(
  button: HTMLButtonElement,
  code: Element,
): Promise<void> {
  const text = normalizeCodeText(code.textContent ?? "");
  const copied = await copyText(text);
  if (copied) {
    showCopiedFeedback(button);
  }
}

export function handleMarkdownCopyClick(event: MouseEvent): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const button = target.closest("button.md-copy-btn");
  if (!(button instanceof HTMLButtonElement)) return false;
  const block = button.closest(".md-code-block");
  if (block === null) return false;
  const code = block.querySelector("pre > code");
  if (code === null) return false;
  event.preventDefault();
  void copyCodeBlock(button, code);
  return true;
}

export function handleMarkdownImageError(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLImageElement)) return;
  const fallback = document.createElement("span");
  fallback.className = IMAGE_FALLBACK_CLASS;
  fallback.textContent = resolveImageFallbackText(target.alt);
  const imageLink = target.closest(".md-image-link");
  (imageLink ?? target).replaceWith(fallback);
}
