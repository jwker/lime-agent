// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  extractWorkspaceMarkdownOutline,
  renderWorkspaceMarkdown,
} from "../src/lib/markdown.js";

const context = {
  resolveImageSrc: () => null,
  resolveLink: () => ({ kind: "other" as const }),
};

describe("Workspace Markdown 文档大纲", () => {
  const markdown = [
    "# 指南",
    "",
    "## **小节**",
    "",
    "### 三级",
    "",
    "#### 四级",
    "",
    "##### 五级",
    "",
    "###### 六级",
    "",
    "# 指南",
    "",
    "> ### 引用",
    "",
    "- 项目",
    "  #### 子标题",
    "",
    "#",
    "",
    "# !!!",
  ].join("\n");

  it("按文档顺序列出非空标题并复用渲染锚点 ID", () => {
    const outline = extractWorkspaceMarkdownOutline(markdown);
    expect(outline).toEqual([
      { id: "指南", level: 1, text: "指南" },
      { id: "小节", level: 2, text: "小节" },
      { id: "三级", level: 3, text: "三级" },
      { id: "四级", level: 4, text: "四级" },
      { id: "五级", level: 5, text: "五级" },
      { id: "六级", level: 6, text: "六级" },
      { id: "指南-1", level: 1, text: "指南" },
      { id: "引用", level: 3, text: "引用" },
      { id: "子标题", level: 4, text: "子标题" },
    ]);

    const html = renderWorkspaceMarkdown(markdown, context);
    const renderedIDs = Array.from(
      html.matchAll(/<h[1-6] id="([^"]*)"/g),
      (match) => match[1],
    );
    expect(renderedIDs).toEqual(outline.map((entry) => entry.id));
  });

  it("标题文本去掉行内格式并保留可读内容", () => {
    const outline = extractWorkspaceMarkdownOutline(
      "## 使用 `code` 和 [链接](docs/a.md)",
    );
    expect(outline).toEqual([
      { id: "使用-code-和-链接", level: 2, text: "使用 code 和 链接" },
    ]);
  });

  it("没有可生成锚点的标题时返回空大纲", () => {
    expect(extractWorkspaceMarkdownOutline("正文\n\n#\n\n# !!!")).toEqual([]);
  });
});
