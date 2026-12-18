const HUES = [
  ["#fdebeb", "#9f2f2d"],
  ["#e1f3fe", "#1f6c9f"],
  ["#edf3ec", "#346538"],
  ["#fbf3db", "#956400"],
  ["#f1edf8", "#5f4a94"],
  ["#fcefe3", "#9a5a1e"],
  ["#e6f2f1", "#2c6b6b"],
  ["#f0eee9", "#5c5648"],
] as const;

// 池的顺序与 32 位 FNV-1a 取模算法必须与 iOS 端保持一致。
export const FALLBACK_AGENT_ICONS = [
  "✨",
  "🧭",
  "🔍",
  "🧪",
  "🎯",
  "🌱",
  "⚡",
  "🧩",
] as const;

export interface AgentAvatarMark {
  background: string;
  foreground: string;
}

function hashId(id: string): number {
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(id)) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function avatarFor(id: string): AgentAvatarMark {
  const hash = hashId(id);
  const hue = HUES[hash % HUES.length];
  return {
    background: hue[0],
    foreground: hue[1],
  };
}

export function fallbackIconFor(id: string): string {
  return FALLBACK_AGENT_ICONS[hashId(id) % FALLBACK_AGENT_ICONS.length]!;
}
