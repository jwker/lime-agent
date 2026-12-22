// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  markdownOptions,
  parseMarkdownTokens,
  renderChatMarkdown,
} from "../src/lib/markdown.js";
import {
  normalizeMarkdownTokens,
  type MarkdownParityFixture,
} from "./markdown-normalize.js";

const fixturePath = fileURLToPath(
  new URL("../../../test-fixtures/markdown-parity/cases.json", import.meta.url),
);
const fixture = JSON.parse(
  readFileSync(fixturePath, "utf8"),
) as MarkdownParityFixture;

describe("共享 Markdown 渲染子集", () => {
  it("Web 配置固定为 html=false、linkify=true、breaks=true", () => {
    expect(markdownOptions).toEqual({
      html: false,
      linkify: true,
      breaks: true,
    });
  });

  it("脚注定义保持可读文本，不会被当作引用式链接定义", () => {
    const html = renderChatMarkdown("脚注[^1]\n\n[^1]: 说明文字");

    expect(html).toContain("脚注[^1]");
    expect(html).toContain("[^1]: 说明文字");
    expect(html).not.toContain("<a ");
  });

  it("原始 HTML 仅文本展示，任务列表勾选标记降级为可读文本", () => {
    const html = renderChatMarkdown(
      '<script>alert("x")</script>\n\n- [x] 已完成\n- [ ] 未完成',
    );

    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain("[x] 已完成");
    expect(html).toContain("[ ] 未完成");
  });

  it("共享夹具包含唯一用例且顶层字段完整", () => {
    expect(fixture.version).toBe(1);
    expect(fixture.cases.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const item of fixture.cases) {
      expect(item.id).not.toBe("");
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(item.name).not.toBe("");
      expect(typeof item.markdown).toBe("string");
      expect(Array.isArray(item.blocks)).toBe(true);
    }
  });

  for (const item of fixture.cases) {
    it(`${item.id}: ${item.name}`, () => {
      const blocks = normalizeMarkdownTokens(
        parseMarkdownTokens(item.markdown),
      );
      expect(blocks).toEqual(item.blocks);
    });
  }
});
