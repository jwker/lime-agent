import { ref } from "vue";

export type BackgroundKey =
  | "mist"
  | "teal"
  | "dusk"
  | "sand"
  | "slate"
  | "wisteria"
  | "forest"
  | "ocean"
  | "rose"
  | "cocoa"
  | "sky"
  | "lime"
  | "mint"
  | "amber"
  | "coral"
  | "indigo"
  | "graphite"
  | "lavender";

export interface BackgroundPreset {
  key: BackgroundKey;
  name: string;
  rule: string;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  { key: "mist", name: "晨雾", rule: "下到上渐弱" },
  { key: "teal", name: "湖蓝", rule: "下到上渐弱" },
  { key: "dusk", name: "暮霞", rule: "下到上渐弱" },
  { key: "sand", name: "沙丘", rule: "下到上渐弱" },
  { key: "slate", name: "岩灰", rule: "下到上渐弱" },
  { key: "wisteria", name: "紫藤", rule: "下到上渐弱" },
  { key: "forest", name: "松林", rule: "下到上渐弱" },
  { key: "ocean", name: "深海", rule: "下到上渐弱" },
  { key: "rose", name: "玫瑰", rule: "下到上渐弱" },
  { key: "cocoa", name: "可可", rule: "下到上渐弱" },
  { key: "sky", name: "晴空", rule: "左到右渐弱" },
  { key: "lime", name: "青柠", rule: "左到右渐弱" },
  { key: "mint", name: "薄荷", rule: "左到右渐弱" },
  { key: "amber", name: "琥珀", rule: "左到右渐弱" },
  { key: "coral", name: "珊瑚", rule: "左到右渐弱" },
  { key: "indigo", name: "靛蓝", rule: "左到右渐弱" },
  { key: "graphite", name: "石墨", rule: "左到右渐弱" },
  { key: "lavender", name: "薰衣草", rule: "左到右渐弱" },
];

const STORAGE_KEY = "lime.background";
const DEFAULT_BACKGROUND: BackgroundKey = "mist";

function isBackgroundKey(value: unknown): value is BackgroundKey {
  return BACKGROUND_PRESETS.some((preset) => preset.key === value);
}

function readStoredBackground(): BackgroundKey {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isBackgroundKey(stored)) return stored;
  } catch {
    // 无法访问本地存储时退回默认背景。
  }
  return DEFAULT_BACKGROUND;
}

const current = ref<BackgroundKey>(readStoredBackground());

export function setBackground(key: BackgroundKey): void {
  if (!isBackgroundKey(key)) return;
  current.value = key;
  try {
    window.localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // 忽略写入失败，当前会话内仍然生效。
  }
}

export function useBackground() {
  return { presets: BACKGROUND_PRESETS, current, setBackground };
}
