import { describe, expect, it, vi } from "vitest";
import {
  renderWorkspaceMarkdown,
  type WorkspaceMarkdownContext,
} from "../src/lib/markdown.js";
import { renderChatHtml as renderHtml } from "./markdown-test-utils.js";

function workspaceContext(
  resolveImageSrc: (src: string) => string | null,
): WorkspaceMarkdownContext {
  return {
    resolveImageSrc,
    resolveLink: () => ({ kind: "other" }),
  };
}

describe("Markdown 图片安全与点击行为", () => {
  it("http/https 图片渲染为指向原图的新标签页链接", () => {
    const container = renderHtml(
      '![说明](https://cdn.example.com/a.png "图标题")\n\n![明文](http://cdn.example.com/b.png)',
    );

    const links = Array.from(container.querySelectorAll("a.md-image-link"));
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute("href")).toBe(
      "https://cdn.example.com/a.png",
    );
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");

    const image = links[0]?.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://cdn.example.com/a.png");
    expect(image?.getAttribute("alt")).toBe("说明");
    expect(image?.getAttribute("title")).toBe("图标题");

    const plain = links[1]?.querySelector("img");
    expect(plain?.getAttribute("src")).toBe("http://cdn.example.com/b.png");
    expect(plain?.getAttribute("alt")).toBe("明文");
  });

  it("聊天中不安全的图片地址降级为可读替代文本且不输出 img", () => {
    const container = renderHtml(
      [
        "![本地](file:///tmp/a.png)",
        "![数据](data:image/png;base64,AAAA)",
        "![脚本](javascript:alert(1))",
        "![相对](images/a.png)",
        "![协议](//cdn.example.com/a.png)",
        "![无效](not a url)",
      ].join("\n\n"),
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    const text = container.textContent ?? "";
    for (const label of ["本地", "数据", "脚本", "相对", "协议", "无效"]) {
      expect(text).toContain(label);
    }
    expect(text).toContain("file:///tmp/a.png");
    expect(text).toContain("javascript:alert(1)");
    const fallbacks = Array.from(
      container.querySelectorAll(".md-image-fallback"),
    );
    expect(fallbacks.map((fallback) => fallback.textContent)).toEqual([
      "数据",
      "相对",
      "协议",
    ]);
  });

  it("替代文本中的行内标记转为纯文本并正确转义", () => {
    const container = renderHtml(
      "![**加粗** <script>alert(1)</script>](https://cdn.example.com/a.png)\n\n![<b>坏图</b>](images/bad.png)",
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
    expect(container.querySelector("b")).toBeNull();

    const image = container.querySelector("img");
    expect(image?.getAttribute("alt")).toBe("加粗 <script>alert(1)</script>");
    expect(container.querySelector(".md-image-fallback")?.textContent).toBe(
      "<b>坏图</b>",
    );
  });

  it("图片位于已有链接内时不再嵌套一层链接", () => {
    const container = renderHtml(
      "[![徽标](https://cdn.example.com/logo.png)](https://example.com)",
    );

    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("https://example.com");
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0]?.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example.com/logo.png",
    );
    expect(container.querySelector("a a")).toBeNull();
  });

  it("workspace 相对图片在列表、引用、表格与行内嵌套位置均经 resolver 解析", () => {
    const resolveImageSrc = vi.fn((src: string) =>
      src.startsWith("images/") ? `/api/demo/preview/${src}` : null,
    );
    const container = document.createElement("div");
    container.innerHTML = renderWorkspaceMarkdown(
      [
        "- ![列表图](images/list.png)",
        "",
        "> ![引用图](images/quote.png)",
        "",
        "| 列 |",
        "| --- |",
        "| ![表图](images/table.png) |",
        "",
        "**![强调图](images/emphasis.png)**",
      ].join("\n"),
      workspaceContext(resolveImageSrc),
    );

    expect(resolveImageSrc).toHaveBeenCalledTimes(4);
    const images = Array.from(container.querySelectorAll("img"));
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      "/api/demo/preview/images/list.png",
      "/api/demo/preview/images/quote.png",
      "/api/demo/preview/images/table.png",
      "/api/demo/preview/images/emphasis.png",
    ]);

    for (const image of images) {
      const link = image.closest("a.md-image-link");
      expect(link).not.toBeNull();
      expect(link?.getAttribute("href")).toBe(image.getAttribute("src"));
      expect(link?.getAttribute("target")).toBe("_blank");
      expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(container.querySelector("ul img")).not.toBeNull();
    expect(container.querySelector("blockquote img")).not.toBeNull();
    expect(container.querySelector("table img")).not.toBeNull();
    expect(container.querySelector("strong img")).not.toBeNull();
  });

  it("workspace 中不安全或无法解析的图片降级为替代文本，远程图片仍可加载", () => {
    const resolveImageSrc = vi.fn(() => null);
    const container = document.createElement("div");
    container.innerHTML = renderWorkspaceMarkdown(
      [
        "![脚本](javascript:alert(1))",
        "![本地](file:///tmp/a.png)",
        "![数据](data:image/png;base64,AAAA)",
        "![缺图](images/missing.png)",
        "![远程](https://cdn.example.com/remote.png)",
      ].join("\n\n"),
      workspaceContext(resolveImageSrc),
    );

    const images = Array.from(container.querySelectorAll("img"));
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      "https://cdn.example.com/remote.png",
    ]);
    expect(
      Array.from(container.querySelectorAll(".md-image-fallback")).map(
        (fallback) => fallback.textContent,
      ),
    ).toEqual(["数据", "缺图"]);
    const text = container.textContent ?? "";
    expect(text).toContain("脚本");
    expect(text).toContain("本地");
    expect(resolveImageSrc).toHaveBeenCalledTimes(1);
    expect(resolveImageSrc).toHaveBeenCalledWith("images/missing.png");
  });

  it("空替代文本的无效图片使用可读占位文本", () => {
    const container = renderHtml("![](data:image/png;base64,AAAA)");
    expect(container.querySelector(".md-image-fallback")?.textContent).toBe(
      "图片无法加载",
    );
  });
});
