export interface ModelOption {
  provider: string;
  model: string;
  context: string;
  maxOut: string;
  supportsThinking: boolean;
  supportsImages: boolean;
  id: string;
}

export interface ModelGroup {
  provider: string;
  options: ModelOption[];
}

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

export function parseModelList(output: string): ModelOption[] {
  const seen = new Set<string>();
  const options: ModelOption[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.replace(ANSI_RE, "").trim();
    if (line.length === 0) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 6) continue;
    const provider = parts[0];
    if (provider === "provider") continue;
    const count = parts.length;
    const context = parts[count - 4];
    const maxOut = parts[count - 3];
    const thinking = parts[count - 2].toLowerCase();
    const images = parts[count - 1].toLowerCase();
    if (
      (thinking !== "yes" && thinking !== "no") ||
      (images !== "yes" && images !== "no")
    ) {
      continue;
    }
    const model = parts.slice(1, count - 4).join(" ");
    const id = `${provider}/${model}`;
    if (seen.has(id)) continue;
    seen.add(id);
    options.push({
      provider,
      model,
      context,
      maxOut,
      supportsThinking: thinking === "yes",
      supportsImages: images === "yes",
      id,
    });
  }
  return options;
}

export function groupModels(options: readonly ModelOption[]): ModelGroup[] {
  const groups: ModelGroup[] = [];
  const byProvider = new Map<string, ModelGroup>();
  for (const option of options) {
    let group = byProvider.get(option.provider);
    if (group === undefined) {
      group = { provider: option.provider, options: [] };
      byProvider.set(option.provider, group);
      groups.push(group);
    }
    group.options.push(option);
  }
  return groups;
}
