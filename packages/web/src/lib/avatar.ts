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

export interface AgentAvatarMark {
  background: string;
  foreground: string;
  variant: number;
}

function hashId(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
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
    variant: Math.floor(hash / HUES.length) % 8,
  };
}
