import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import ChatMarkdown from "../src/components/ChatMarkdown.vue";
import { renderChatHtml as renderHtml } from "./markdown-test-utils.js";

describe("Markdown 代码块渲染", () => {
  it("围栏代码块输出稳定容器、头部语言标签、复制按钮与原始代码", () => {
    const container = renderHtml("```ts extra\nconst x = 1;\n```");

    const block = container.querySelector(".md-code-block");
    expect(block).not.toBeNull();
    expect(block?.querySelector(".md-code-header .md-code-lang")?.textContent).toBe(
      "ts",
    );

    const button = block?.querySelector<HTMLButtonElement>(
      ".md-code-header button.md-copy-btn",
    );
    expect(button).not.toBeNull();
    expect(button?.type).toBe("button");
    expect(button?.textContent).toBe("复制");
    expect(button?.getAttribute("aria-label")).toBe("复制代码");
    expect(button?.getAttribute("aria-live")).toBe("polite");

    const code = block?.querySelector("pre > code");
    expect(code).not.toBeNull();
    expect(code?.classList.contains("language-ts")).toBe(true);
    expect(code?.textContent).toBe("const x = 1;\n");
    expect(block?.outerHTML).not.toContain("onclick=");
  });

  it("无语言围栏与缩进代码块使用默认 text 标签", () => {
    const plain = renderHtml("```\nplain\n```");
    const plainBlock = plain.querySelector(".md-code-block");
    expect(plainBlock?.querySelector(".md-code-lang")?.textContent).toBe("text");
    expect(plainBlock?.querySelector("pre > code")?.textContent).toBe("plain\n");

    const indented = renderHtml("    indented code\n");
    const indentedBlock = indented.querySelector(".md-code-block");
    expect(indentedBlock).not.toBeNull();
    expect(indentedBlock?.querySelector(".md-code-lang")?.textContent).toBe(
      "text",
    );
    expect(indentedBlock?.querySelector("pre > code")?.textContent).toBe(
      "indented code\n",
    );
    expect(
      indentedBlock?.querySelectorAll("button.md-copy-btn"),
    ).toHaveLength(1);
  });

  it("流式未闭合代码围栏在增量文本中稳定按代码块渲染", async () => {
    const wrapper = mount(ChatMarkdown, {
      props: { text: "## 更新" },
    });

    expect(wrapper.find("h2").text()).toBe("更新");
    expect(wrapper.find(".md-code-block").exists()).toBe(false);

    await wrapper.setProps({ text: "## 更新\n\n```swift\nlet" });
    let block = wrapper.find(".md-code-block");
    expect(block.exists()).toBe(true);
    expect(block.find(".md-code-lang").text()).toBe("swift");
    expect(block.find("pre > code").text()).toBe("let");
    expect(block.find("button.md-copy-btn").text()).toBe("复制");

    await wrapper.setProps({ text: "## 更新\n\n```swift\nlet value = 1" });
    block = wrapper.find(".md-code-block");
    expect(wrapper.findAll(".md-code-block")).toHaveLength(1);
    expect(block.find(".md-code-lang").text()).toBe("swift");
    expect(block.find("pre > code").text()).toBe("let value = 1");
    expect(wrapper.find("h2").text()).toBe("更新");
    wrapper.unmount();
  });

  it("转义代码内容与围栏语言信息，不引入可执行标记", () => {
    const container = renderHtml(
      '```html"><img src=x onerror=alert(1)>\n</code><script>alert("x")</script>\n```',
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".md-code-lang")?.textContent).toBe(
      'html"><img',
    );
    expect(container.querySelector("pre > code")?.textContent).toBe(
      '</code><script>alert("x")</script>\n',
    );
  });
});

describe("Markdown 表格渲染", () => {
  it("为表格包裹可聚焦的横向滚动容器并保留列对齐", () => {
    const container = renderHtml(
      [
        "| 左 | 中 | 右 |",
        "| :--- | :---: | ---: |",
        "| a | b | c |",
      ].join("\n"),
    );

    const scroll = container.querySelector(".md-table-scroll");
    expect(scroll).not.toBeNull();
    expect(scroll?.getAttribute("tabindex")).toBe("0");
    expect(scroll?.getAttribute("role")).toBe("region");
    expect(scroll?.getAttribute("aria-label")).toContain("表格");
    expect(scroll?.querySelector(":scope > table")).not.toBeNull();

    const headers = Array.from(container.querySelectorAll("thead th"));
    expect(headers.map((header) => header.getAttribute("style"))).toEqual([
      "text-align:left",
      "text-align:center",
      "text-align:right",
    ]);
    expect(
      Array.from(container.querySelectorAll("tbody td")).map(
        (cell) => cell.textContent,
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("没有表格时不输出滚动容器", () => {
    const container = renderHtml("普通段落");
    expect(container.querySelector(".md-table-scroll")).toBeNull();
  });
});
