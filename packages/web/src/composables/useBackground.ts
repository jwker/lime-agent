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
  | "lavender"
  | "solid-ivory"
  | "solid-fog"
  | "solid-celadon"
  | "solid-sky"
  | "solid-sand"
  | "solid-apricot"
  | "solid-lavender"
  | "solid-mint"
  | "solid-card-light"
  | "solid-card-dark";

export type BackgroundKind = "gradient" | "solid";

export interface BackgroundPreset {
  key: BackgroundKey;
  name: string;
  rule: string;
  kind: BackgroundKind;
}

export const GRADIENT_PRESETS: BackgroundPreset[] = [
  { key: "mist", name: "晨雾", rule: "下到上渐弱", kind: "gradient" },
  { key: "teal", name: "湖蓝", rule: "下到上渐弱", kind: "gradient" },
  { key: "dusk", name: "暮霞", rule: "下到上渐弱", kind: "gradient" },
  { key: "sand", name: "沙丘", rule: "下到上渐弱", kind: "gradient" },
  { key: "slate", name: "岩灰", rule: "下到上渐弱", kind: "gradient" },
  { key: "wisteria", name: "紫藤", rule: "下到上渐弱", kind: "gradient" },
  { key: "forest", name: "松林", rule: "下到上渐弱", kind: "gradient" },
  { key: "ocean", name: "深海", rule: "下到上渐弱", kind: "gradient" },
  { key: "rose", name: "玫瑰", rule: "下到上渐弱", kind: "gradient" },
  { key: "cocoa", name: "可可", rule: "下到上渐弱", kind: "gradient" },
  { key: "sky", name: "晴空", rule: "左到右渐弱", kind: "gradient" },
  { key: "lime", name: "青柠", rule: "左到右渐弱", kind: "gradient" },
  { key: "mint", name: "薄荷", rule: "左到右渐弱", kind: "gradient" },
  { key: "amber", name: "琥珀", rule: "左到右渐弱", kind: "gradient" },
  { key: "coral", name: "珊瑚", rule: "左到右渐弱", kind: "gradient" },
  { key: "indigo", name: "靛蓝", rule: "左到右渐弱", kind: "gradient" },
  { key: "graphite", name: "石墨", rule: "左到右渐弱", kind: "gradient" },
  { key: "lavender", name: "薰衣草", rule: "左到右渐弱", kind: "gradient" },
];

export const SOLID_PRESETS: BackgroundPreset[] = [
  { key: "solid-ivory", name: "米白", rule: "纯色", kind: "solid" },
  { key: "solid-fog", name: "雾灰", rule: "纯色", kind: "solid" },
  { key: "solid-celadon", name: "青瓷", rule: "纯色", kind: "solid" },
  { key: "solid-sky", name: "浅蓝", rule: "纯色", kind: "solid" },
  { key: "solid-sand", name: "暖沙", rule: "纯色", kind: "solid" },
  { key: "solid-apricot", name: "杏粉", rule: "纯色", kind: "solid" },
  { key: "solid-lavender", name: "淡紫", rule: "纯色", kind: "solid" },
  { key: "solid-mint", name: "青绿", rule: "纯色", kind: "solid" },
  { key: "solid-card-light", name: "白卡", rule: "纯色", kind: "solid" },
  { key: "solid-card-dark", name: "黑卡", rule: "纯色", kind: "solid" },
];

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  ...GRADIENT_PRESETS,
  ...SOLID_PRESETS,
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
  return {
    presets: BACKGROUND_PRESETS,
    gradients: GRADIENT_PRESETS,
    solids: SOLID_PRESETS,
    current,
    setBackground,
  };
}
