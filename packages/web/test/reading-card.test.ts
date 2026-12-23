import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_PRESETS } from "../src/composables/useBackground.js";

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

const stylesheet = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function rootVariable(name: string): string {
  const match = stylesheet.match(
    new RegExp(`${name}:\\s*([^;]+);`),
  );
  if (match?.[1] === undefined) {
    throw new Error(`缺少 CSS 变量: ${name}`);
  }
  return match[1].trim();
}

function parseColor(value: string): RGBA {
  const hex = value.match(/^#([0-9a-fA-F]{6})$/);
  if (hex?.[1] !== undefined) {
    const raw = hex[1];
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba = value.match(
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/,
  );
  if (rgba?.[1] !== undefined && rgba[2] !== undefined && rgba[3] !== undefined) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  throw new Error(`无法解析颜色: ${value}`);
}

function relativeLuminance(color: RGBA): number {
  const linear = (component: number): number => {
    const value = component / 255;
    return value <= 0.04045
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(color.r)
    + 0.7152 * linear(color.g)
    + 0.0722 * linear(color.b)
  );
}

function contrastRatio(first: RGBA, second: RGBA): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function composite(foreground: RGBA, background: RGBA): RGBA {
  const alpha = foreground.a;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    a: 1,
  };
}

function ruleBackgrounds(selector: string): string[] {
  const backgrounds: string[] = [];
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rulePattern = new RegExp(
    `(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`,
    "g",
  );
  for (const match of stylesheet.matchAll(rulePattern)) {
    const background = match[1]?.match(/background\s*:\s*([^;]+);/)?.[1];
    if (background !== undefined) {
      backgrounds.push(background.trim());
    }
  }
  return backgrounds;
}

function presetColors(key: string): RGBA[] {
  const rulePattern = new RegExp(
    `(?:^|\\n)\\s*\\.bg-${key}\\s*\\{([^}]*)\\}`,
  );
  const body = stylesheet.match(rulePattern)?.[1];
  if (body === undefined) {
    throw new Error(`缺少背景样式: .bg-${key}`);
  }
  const background = body.match(/background\s*:\s*([^;]+);/)?.[1];
  if (background === undefined) {
    throw new Error(`缺少背景声明: .bg-${key}`);
  }
  const colors = background.match(/#[0-9a-fA-F]{6}/g) ?? [];
  if (colors.length > 0) {
    return colors.map(parseColor);
  }
  const variable = background.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (variable !== undefined) {
    return [parseColor(rootVariable(variable))];
  }
  throw new Error(`背景未包含颜色: .bg-${key}`);
}

describe("会话阅读卡片", () => {
  it("采用固定白色不透明卡片并分别覆盖回复与思考工具区域", () => {
    expect(parseColor(rootVariable("--reading-card"))).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    });
    expect(parseColor(rootVariable("--reading-card-dark"))).toEqual({
      r: 28,
      g: 28,
      b: 26,
      a: 1,
    });
    expect(ruleBackgrounds(".chat-main").at(-1)).toBe("transparent");
    expect(ruleBackgrounds(".chat-bubble-assistant").at(-1)).toBe(
      "var(--reading-card)",
    );
    expect(ruleBackgrounds(".process-group").at(-1)).toBe(
      "var(--reading-card)",
    );
    expect(presetColors("solid-card-light")).toEqual([
      { r: 255, g: 255, b: 255, a: 1 },
    ]);
    expect(presetColors("solid-card-dark")).toEqual([
      { r: 28, g: 28, b: 26, a: 1 },
    ]);
    expect(stylesheet).toContain(
      'html[data-background="solid-card-light"] .chat-bubble-assistant',
    );
  });

  it("所有可选背景上正文、次要文字与链接保持可读", () => {
    const card = parseColor(rootVariable("--reading-card"));
    const ink = parseColor(rootVariable("--ink"));
    const ink2 = parseColor(rootVariable("--ink-2"));
    const link = parseColor(rootVariable("--blue-fg"));

    expect(BACKGROUND_PRESETS).toHaveLength(28);
    for (const preset of BACKGROUND_PRESETS) {
      for (const color of presetColors(preset.key)) {
        const resolved = composite(card, color);
        expect(
          contrastRatio(ink, resolved),
          `${preset.key} 正文`,
        ).toBeGreaterThanOrEqual(7);
        expect(
          contrastRatio(ink2, resolved),
          `${preset.key} 次要文字`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(link, resolved),
          `${preset.key} 链接`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
