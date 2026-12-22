import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ChatMarkdown from "../src/components/ChatMarkdown.vue";

interface CssRule {
  selector: string;
  declarations: Record<string, string>;
}

const stylesheet = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function parseCssRules(source: string): CssRule[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of withoutComments.matchAll(pattern)) {
    const selector = (match[1] ?? "").trim().replace(/\s+/g, " ");
    const body = match[2] ?? "";
    if (selector.length === 0 || selector.startsWith("@")) continue;
    const declarations: Record<string, string> = {};
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon < 0) continue;
      const property = part.slice(0, colon).trim();
      const value = part
        .slice(colon + 1)
        .trim()
        .replace(/\s+/g, " ");
      if (property.length > 0) {
        declarations[property] = value;
      }
    }
    rules.push({ selector, declarations });
  }
  return rules;
}

const rules = parseCssRules(stylesheet);
const scoped = ":is(.chat-markdown, .files-markdown)";

function ruleFor(selector: string): Record<string, string> {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (rule === undefined) {
    throw new Error(`缺少 CSS 规则: ${selector}`);
  }
  return rule.declarations;
}

function hasRuleFor(selector: string): boolean {
  return rules.some((candidate) => candidate.selector === selector);
}

describe("Markdown 排版预设与样式回归", () => {
  it("会话使用紧凑型预设变量，文档预览使用文档型预设变量", () => {
    const compact = ruleFor(".chat-markdown, .files-markdown");
    expect(compact["--md-font-size"]).toBe("14px");
    expect(compact["--md-line-height"]).toBe("1.68");
    expect(compact["--md-block-gap"]).toBe("0.72em");
    expect(compact["--md-h1-size"]).toBe("1.42em");
    expect(compact["--md-h2-size"]).toBe("1.28em");
    expect(compact["--md-h3-size"]).toBe("1.14em");
    expect(compact["--md-h4-size"]).toBe("1em");
    expect(compact["--md-h4-weight"]).toBe("650");
    expect(compact["--md-h5-size"]).toBe("0.92em");
    expect(compact["--md-h6-size"]).toBe("0.92em");
    expect(compact["--md-h5-weight"]).toBe("600");
    expect(compact["--md-h6-weight"]).toBe("600");
    expect(compact["--md-code-font-size"]).toBe("12px");
    expect(compact["--md-code-line-height"]).toBe("1.55");
    expect(compact["font-size"]).toBe("var(--md-font-size)");
    expect(compact["line-height"]).toBe("var(--md-line-height)");

    const documentPreset = ruleFor(".files-markdown");
    expect(documentPreset["--md-font-size"]).toBe("15px");
    expect(documentPreset["--md-line-height"]).toBe("1.75");
    expect(documentPreset["--md-block-gap"]).toBe("0.85em");
    expect(documentPreset["--md-h1-size"]).toBe("1.75em");
    expect(documentPreset["--md-h2-size"]).toBe("1.45em");
    expect(documentPreset["--md-h3-size"]).toBe("1.25em");
    expect(documentPreset["--md-h4-size"]).toBe("1.1em");
    expect(documentPreset["--md-h5-size"]).toBe("1em");
    expect(documentPreset["--md-h6-size"]).toBe("1em");
    expect(documentPreset["--md-code-font-size"]).toBe("13px");
    expect(documentPreset["max-width"]).toBe("860px");
    expect(documentPreset["color"]).toBe("var(--ink)");
    expect(documentPreset["overflow-wrap"]).toBe("anywhere");
  });

  it("恢复列表项目符号、嵌套符号与有序列表编号", () => {
    const unordered = ruleFor(`${scoped} ul`);
    expect(unordered["list-style-type"]).toBe("disc");
    expect(unordered["padding-left"]).toBe("var(--md-list-indent)");
    expect(ruleFor(`${scoped} ul ul`)["list-style-type"]).toBe("circle");
    expect(ruleFor(`${scoped} ul ul ul`)["list-style-type"]).toBe("square");
    expect(ruleFor(`${scoped} ul ul ul ul`)["list-style-type"]).toBe("disc");
    expect(ruleFor(`${scoped} ol`)["list-style-type"]).toBe("decimal");
    expect(ruleFor(`${scoped} li + li`)["margin-top"]).toBe(
      "var(--md-list-item-gap)",
    );
  });

  it("标题层级使用预设变量并区分上下间距，首末块外边距归零", () => {
    expect(ruleFor(`${scoped} h1`)["font-size"]).toBe("var(--md-h1-size)");
    expect(ruleFor(`${scoped} h2`)["font-size"]).toBe("var(--md-h2-size)");
    expect(ruleFor(`${scoped} h3`)["font-size"]).toBe("var(--md-h3-size)");
    expect(ruleFor(`${scoped} h4`)["font-size"]).toBe("var(--md-h4-size)");
    expect(ruleFor(`${scoped} h4`)["font-weight"]).toBe("var(--md-h4-weight)");
    expect(ruleFor(`${scoped} h5`)["font-size"]).toBe("var(--md-h5-size)");
    expect(ruleFor(`${scoped} h5`)["font-weight"]).toBe("var(--md-h5-weight)");
    expect(ruleFor(`${scoped} h6`)["font-size"]).toBe("var(--md-h6-size)");
    expect(ruleFor(`${scoped} h6`)["font-weight"]).toBe("var(--md-h6-weight)");

    const headingBase = ruleFor(
      `${scoped} h1, ${scoped} h2, ${scoped} h3, ${scoped} h4, ${scoped} h5, ${scoped} h6`,
    );
    expect(headingBase["margin"]).toBe(
      "var(--md-heading-top) 0 var(--md-heading-bottom)",
    );
    expect(headingBase["font-weight"]).toBe("650");
    expect(headingBase["line-height"]).toBe("var(--md-heading-line-height)");

    const subheadings = ruleFor(`${scoped} h5, ${scoped} h6`);
    expect(subheadings["color"]).toBe("var(--md-subheading-color)");

    expect(ruleFor(`${scoped} > :first-child`)["margin-top"]).toBe("0");
    expect(ruleFor(`${scoped} > :last-child`)["margin-bottom"]).toBe("0");
  });

  it("块级元素共享间距节奏并定义引用、分隔线、表格与图片基底", () => {
    expect(ruleFor(`${scoped} p`)["margin"]).toBe(
      "0 0 var(--md-block-gap)",
    );

    const quote = ruleFor(`${scoped} blockquote`);
    expect(quote["margin"]).toBe("0 0 var(--md-block-gap)");
    expect(quote["padding"]).toBe("0 0 0 0.9em");
    expect(quote["border-left"]).toBe(
      "3px solid var(--md-quote-border-color)",
    );
    expect(quote["color"]).toBe("var(--md-quote-text-color)");
    expect(hasRuleFor(`${scoped} blockquote blockquote`)).toBe(true);

    const rule = ruleFor(`${scoped} hr`);
    expect(rule["height"]).toBe("1px");
    expect(rule["margin"]).toBe("var(--md-rule-space) 0");
    expect(rule["border"]).toBe("0");

    const table = ruleFor(`${scoped} table`);
    expect(table["border-collapse"]).toBe("collapse");
    expect(table["min-width"]).toBe("var(--md-table-min-width)");
    expect(table["overflow-x"]).toBe("auto");

    const tableScroll = ruleFor(`${scoped} .md-table-scroll`);
    expect(tableScroll["overflow-x"]).toBe("auto");
    expect(tableScroll["margin"]).toBe("0 0 var(--md-block-gap)");
    expect(ruleFor(`${scoped} .md-table-scroll:focus-visible`)["outline"]).toBe(
      "2px solid var(--md-focus-ring-color)",
    );
    expect(ruleFor(`${scoped} .md-table-scroll > table`)["display"]).toBe(
      "table",
    );

    const cells = ruleFor(`${scoped} th, ${scoped} td`);
    expect(cells["padding"]).toBe("6px 10px");
    expect(cells["text-align"]).toBe("left");
    expect(ruleFor(`${scoped} th`)["background"]).toBe(
      "var(--md-table-header-bg)",
    );
    expect(ruleFor(`${scoped} th`)["font-weight"]).toBe("600");
    expect(ruleFor(`${scoped} tbody tr + tr td`)["border-top"]).toContain(
      "var(--md-table-row-border-color)",
    );

    const image = ruleFor(`${scoped} img`);
    expect(image["max-width"]).toBe("100%");
    expect(image["max-height"]).toBe("var(--md-image-max-height)");
    expect(image["width"]).toBe("auto");
    expect(image["height"]).toBe("auto");
    expect(
      ruleFor(`${scoped} :is(a:has(> img), .md-image-link)`)["cursor"],
    ).toBe("pointer");
    expect(
      ruleFor(`${scoped} :is(a:has(> img), .md-image-link):focus-visible`)[
        "outline"
      ],
    ).toBe("2px solid var(--md-focus-ring-color)");
    const imageFallback = ruleFor(`${scoped} .md-image-fallback`);
    expect(imageFallback["display"]).toBe("inline-block");
    expect(imageFallback["max-width"]).toBe("100%");
    expect(imageFallback["background"]).toBe("var(--md-inline-code-bg)");
  });

  it("定义行内元素、代码块与预留代码头部样式", () => {
    expect(ruleFor(`${scoped} strong`)["font-weight"]).toBe("650");
    expect(ruleFor(`${scoped} em`)["font-style"]).toBe("italic");
    expect(ruleFor(`${scoped} s, ${scoped} del`)["text-decoration"]).toBe(
      "line-through",
    );

    const inlineCode = ruleFor(`${scoped} :not(pre) > code`);
    expect(inlineCode["font-family"]).toBe("var(--font-mono)");
    expect(inlineCode["font-size"]).toBe("0.9em");
    expect(inlineCode["padding"]).toBe("1px 4px");
    expect(inlineCode["background"]).toBe("var(--md-inline-code-bg)");

    const link = ruleFor(`${scoped} a`);
    expect(link["color"]).toBe("var(--md-link-color)");
    expect(link["text-decoration"]).toBe("underline");
    expect(link["text-underline-offset"]).toBe("0.18em");
    expect(ruleFor(`${scoped} a:hover`)["color"]).toBe(
      "var(--md-link-hover-color)",
    );
    expect(ruleFor(`${scoped} a:focus-visible`)["outline"]).toBe(
      "2px solid var(--md-focus-ring-color)",
    );

    const pre = ruleFor(`${scoped} pre`);
    expect(pre["margin"]).toBe("0 0 var(--md-block-gap)");
    expect(pre["padding"]).toBe("10px 12px");
    expect(pre["overflow-x"]).toBe("auto");
    expect(pre["border"]).toBe("0");
    expect(pre["border-radius"]).toBe("0");
    expect(pre["background"]).toBe("var(--md-code-bg)");
    expect(pre["font-family"]).toBe("var(--font-mono)");
    expect(pre["font-size"]).toBe("var(--md-code-font-size)");
    expect(pre["line-height"]).toBe("var(--md-code-line-height)");
    expect(pre["white-space"]).toBe("pre");

    expect(ruleFor(`${scoped} .md-code-block`)["background"]).toBe(
      "var(--md-code-bg)",
    );
    expect(ruleFor(`${scoped} .md-code-block > pre`)["background"]).toBe(
      "transparent",
    );
    expect(ruleFor(`${scoped} .md-code-header`)["display"]).toBe("flex");
    expect(ruleFor(`${scoped} .md-code-lang`)["font-family"]).toBe(
      "var(--font-mono)",
    );
    expect(ruleFor(`${scoped} .md-copy-btn`)["cursor"]).toBe("pointer");
    expect(ruleFor(`${scoped} .md-copy-btn:focus-visible`)["outline"]).toBe(
      "2px solid var(--md-focus-ring-color)",
    );
  });

  it("用户深色气泡覆盖完整 Markdown 配色", () => {
    const palette = ruleFor(".chat-bubble-user .chat-markdown");
    expect(palette["--md-subheading-color"]).toBeDefined();
    expect(palette["--md-marker-color"]).toBeDefined();
    expect(palette["--md-quote-border-color"]).toBeDefined();
    expect(palette["--md-quote-text-color"]).toBeDefined();
    expect(palette["--md-rule-color"]).toBeDefined();
    expect(palette["--md-inline-code-bg"]).toBeDefined();
    expect(palette["--md-inline-code-text-color"]).toBeDefined();
    expect(palette["--md-code-bg"]).toBeDefined();
    expect(palette["--md-code-header-bg"]).toBeDefined();
    expect(palette["--md-code-text-color"]).toBeDefined();
    expect(palette["--md-code-muted-color"]).toBeDefined();
    expect(palette["--md-table-header-bg"]).toBeDefined();
    expect(palette["--md-table-border-color"]).toBeDefined();
    expect(palette["--md-table-row-border-color"]).toBeDefined();
    expect(palette["--md-link-color"]).toBeDefined();
    expect(palette["--md-link-hover-color"]).toBeDefined();
    expect(palette["--md-focus-ring-color"]).toBeDefined();
    expect(palette["color"]).toBe("#f6f6f4");
  });

  it("清理旧的重复 Markdown 覆盖规则", () => {
    for (const legacySelector of [
      ".chat-bubble-assistant .chat-markdown strong",
      ".chat-markdown blockquote",
      ".chat-markdown :not(pre) > code",
      ".chat-bubble-user .chat-markdown pre",
      ".chat-bubble-user .chat-markdown :not(pre) > code",
    ]) {
      expect(
        rules.some((rule) => rule.selector === legacySelector),
        `应已移除重复规则: ${legacySelector}`,
      ).toBe(false);
    }
  });
});

describe("Markdown 渲染结构", () => {
  it("ChatMarkdown 使用紧凑型作用域并输出标题、列表、引用、表格与代码块结构", () => {
    const wrapper = mount(ChatMarkdown, {
      props: {
        text: [
          "# 一级标题",
          "## 二级标题",
          "### 三级标题",
          "#### 四级标题",
          "##### 五级标题",
          "###### 六级标题",
          "",
          "正文 **加粗** *斜体* ~~删除~~ `行内代码` [链接](https://example.com) ![配图](https://example.com/pic.png)",
          "",
          "- 项目",
          "  - 子项目",
          "    - 孙项目",
          "",
          "3. 第三项",
          "4. 第四项",
          "",
          "> 引用内容",
          ">",
          "> > 嵌套引用",
          "",
          "```ts",
          "const x = 1;",
          "```",
          "",
          "| 左 | 中 | 右 |",
          "| :--- | :---: | ---: |",
          "| a | b | c |",
          "",
          "---",
        ].join("\n"),
      },
    });

    expect(wrapper.classes()).toContain("chat-markdown");
    expect(wrapper.classes()).not.toContain("files-markdown");

    for (const level of [1, 2, 3, 4, 5, 6]) {
      expect(wrapper.find(`h${level}`).exists()).toBe(true);
    }
    expect(wrapper.find("strong").text()).toBe("加粗");
    expect(wrapper.find("em").text()).toBe("斜体");
    expect(wrapper.find("s").text()).toBe("删除");
    expect(wrapper.find("p code").text()).toBe("行内代码");
    expect(wrapper.find("p code").classes()).not.toContain("language-ts");

    const link = wrapper.find("p a");
    expect(link.attributes("href")).toBe("https://example.com");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toBe("noopener noreferrer");
    expect(wrapper.find("img").attributes("src")).toBe(
      "https://example.com/pic.png",
    );
    expect(wrapper.find("img").attributes("alt")).toBe("配图");
    expect(wrapper.find("a.md-image-link").attributes("target")).toBe("_blank");

    expect(wrapper.findAll("ul ul li")).toHaveLength(2);
    expect(wrapper.find("ul li ul li ul li").text()).toBe("孙项目");
    const ordered = wrapper.find("ol");
    expect(ordered.attributes("start")).toBe("3");
    expect(ordered.findAll(":scope > li")).toHaveLength(2);

    expect(wrapper.find("blockquote").text()).toContain("引用内容");
    expect(wrapper.find("blockquote blockquote").text()).toBe("嵌套引用");

    const codeBlock = wrapper.find("pre > code");
    expect(codeBlock.exists()).toBe(true);
    expect(codeBlock.classes()).toContain("language-ts");
    expect(codeBlock.text()).toBe("const x = 1;");
    expect(wrapper.find(".md-code-block .md-code-lang").text()).toBe("ts");
    expect(
      wrapper.find(".md-code-block .md-copy-btn").attributes("aria-label"),
    ).toBe("复制代码");

    const tableScroll = wrapper.find(".md-table-scroll");
    expect(tableScroll.exists()).toBe(true);
    expect(tableScroll.attributes("tabindex")).toBe("0");
    expect(tableScroll.attributes("role")).toBe("region");
    expect(tableScroll.attributes("aria-label")).toContain("表格");

    const headers = wrapper.findAll("table thead th");
    expect(headers.map((header) => header.text())).toEqual(["左", "中", "右"]);
    expect(headers.map((header) => header.attributes("style"))).toEqual([
      "text-align:left",
      "text-align:center",
      "text-align:right",
    ]);
    expect(wrapper.findAll("table tbody tr")).toHaveLength(1);
    expect(wrapper.findAll("table tbody td").map((cell) => cell.text())).toEqual(
      ["a", "b", "c"],
    );
    expect(wrapper.find("hr").exists()).toBe(true);
  });
});
