export const DEFAULT_AGENT_ICON = "🤖";

export interface AgentIconPresetGroup {
  label: string;
  icons: readonly string[];
}

export const AGENT_ICON_PRESET_GROUPS: readonly AgentIconPresetGroup[] = [
  {
    label: "通用",
    icons: ["🤖", "✨", "🧭", "🔍", "🎯", "⚡", "🧩", "💡"],
  },
  {
    label: "工作",
    icons: ["💼", "📌", "📝", "📊", "📅", "✅", "🛠️", "📎"],
  },
  {
    label: "人物",
    icons: ["👤", "👩", "👨", "🧑", "👩‍💻", "👨‍🔬", "🧑‍🎨", "🕵️"],
  },
  {
    label: "动物",
    icons: ["🐶", "🐱", "🦊", "🐼", "🦉", "🐙", "🦄", "🐝"],
  },
  {
    label: "自然",
    icons: ["🌱", "🌿", "🌳", "🌊", "🔥", "🌟", "🌙", "☀️"],
  },
  {
    label: "物品",
    icons: ["📚", "🔧", "🔬", "🎨", "🎵", "🚀", "🧪", "🔖"],
  },
];

export type AgentIconInputResult =
  | { ok: true; icon: string }
  | { ok: false; message: string };

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

export function validateAgentIconInput(raw: string): AgentIconInputResult {
  if (raw.length === 0) {
    return { ok: false, message: "图标不能为空，请输入恰好 1 个 Emoji。" };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: "图标不能只包含空白，请输入恰好 1 个 Emoji。" };
  }
  const segments = Array.from(graphemeSegmenter.segment(trimmed));
  if (segments.length !== 1) {
    return {
      ok: false,
      message: "图标只能包含恰好 1 个 Emoji，不能输入多个字符。",
    };
  }
  return { ok: true, icon: trimmed };
}
