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

function hashId(id: string): number {
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(id)) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function fallbackIconFor(id: string): string {
  return FALLBACK_AGENT_ICONS[hashId(id) % FALLBACK_AGENT_ICONS.length]!;
}
