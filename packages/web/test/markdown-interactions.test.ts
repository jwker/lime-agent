import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DisplayItem } from "../src/api/chat-types.js";
import ChatMarkdown from "../src/components/ChatMarkdown.vue";
import ChatMessageList from "../src/components/ChatMessageList.vue";

const wrappers: VueWrapper[] = [];
let clipboardDescriptor: PropertyDescriptor | undefined;
let execCommandDescriptor: PropertyDescriptor | undefined;

function track<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper);
  return wrapper;
}

function setClipboard(value: unknown): void {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
}

function setExecCommand(value: unknown): void {
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value,
  });
}

async function settleMicrotasks(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  execCommandDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "execCommand",
  );
});

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    wrapper.unmount();
  }
  document.body.innerHTML = "";
  if (clipboardDescriptor === undefined) {
    Reflect.deleteProperty(navigator, "clipboard");
  } else {
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  }
  if (execCommandDescriptor === undefined) {
    Reflect.deleteProperty(document, "execCommand");
  } else {
    Object.defineProperty(document, "execCommand", execCommandDescriptor);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ChatMarkdown 代码复制交互", () => {
  it("点击复制调用 Clipboard API，显示已复制并在 1.5 秒后恢复", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    vi.useFakeTimers();
    const wrapper = track(
      mount(ChatMarkdown, {
        props: { text: "```ts\nconst x = 1;\n```" },
        attachTo: document.body,
      }),
    );

    const button = wrapper.find("button.md-copy-btn");
    expect(button.text()).toBe("复制");
    expect(button.attributes("aria-label")).toBe("复制代码");
    expect(button.attributes("aria-live")).toBe("polite");

    await button.trigger("click");
    await settleMicrotasks();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("const x = 1;");
    expect(button.text()).toBe("已复制");
    expect(button.attributes("aria-label")).toBe("复制代码");

    await vi.advanceTimersByTimeAsync(1499);
    expect(button.text()).toBe("已复制");
    await vi.advanceTimersByTimeAsync(1);
    expect(button.text()).toBe("复制");
    expect(button.attributes("aria-label")).toBe("复制代码");
  });

  it("挂载 ChatMarkdown 时缺省语言围栏与缩进代码块都展示 text 标签和复制按钮", () => {
    const wrapper = track(
      mount(ChatMarkdown, {
        props: { text: "```\nplain\n```\n\n    indented\n" },
      }),
    );

    const blocks = wrapper.findAll(".md-code-block");
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.find(".md-code-lang").text())).toEqual([
      "text",
      "text",
    ]);
    expect(
      blocks.every((block) => block.find("button.md-copy-btn").exists()),
    ).toBe(true);
    expect(blocks.map((block) => block.find("pre > code").text())).toEqual([
      "plain",
      "indented",
    ]);
  });

  it("多个代码块各自复制所属代码", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const wrapper = track(
      mount(ChatMarkdown, {
        props: {
          text: "```js\nconst first = 1;\n```\n\n```\nsecond\n```",
        },
        attachTo: document.body,
      }),
    );

    const buttons = wrapper.findAll("button.md-copy-btn");
    expect(buttons).toHaveLength(2);
    await buttons[1]!.trigger("click");
    await settleMicrotasks();

    expect(writeText).toHaveBeenCalledWith("second");
    expect(buttons[0]!.text()).toBe("复制");
    expect(buttons[1]!.text()).toBe("已复制");
  });

  it("Clipboard API 不可用时通过 execCommand 回退复制", async () => {
    setClipboard(undefined);
    const execCommand = vi.fn(() => true);
    setExecCommand(execCommand);
    const wrapper = track(
      mount(ChatMarkdown, {
        props: { text: "```\nfallback\n```" },
        attachTo: document.body,
      }),
    );

    const button = wrapper.find("button.md-copy-btn");
    await button.trigger("click");
    await settleMicrotasks();

    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(button.text()).toBe("已复制");
  });

  it("Clipboard API 写入失败时回退复制", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    setClipboard({ writeText });
    const execCommand = vi.fn(() => true);
    setExecCommand(execCommand);
    const wrapper = track(
      mount(ChatMarkdown, {
        props: { text: "```\nrejected\n```" },
        attachTo: document.body,
      }),
    );

    const button = wrapper.find("button.md-copy-btn");
    await button.trigger("click");
    await settleMicrotasks();

    expect(writeText).toHaveBeenCalledWith("rejected");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(button.text()).toBe("已复制");
  });

  it("复制失败时不显示已复制反馈", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    setClipboard({ writeText });
    setExecCommand(vi.fn(() => false));
    const wrapper = track(
      mount(ChatMarkdown, {
        props: { text: "```\nfail\n```" },
        attachTo: document.body,
      }),
    );

    const button = wrapper.find("button.md-copy-btn");
    await button.trigger("click");
    await settleMicrotasks();

    expect(button.text()).toBe("复制");
    expect(button.attributes("aria-label")).toBe("复制代码");
  });
});

describe("会话用户与助手消息共享 Markdown 渲染行为", () => {
  it("两类消息均渲染代码复制、表格滚动与图片安全链接", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    vi.useFakeTimers();
    const items: DisplayItem[] = [
      {
        type: "user_message",
        id: "u1",
        createdAt: "2026-12-15T09:30:00",
        text: [
          "用户提问",
          "",
          "```js",
          "const userCode = 1;",
          "```",
          "",
          "| 用户表格 |",
          "| --- |",
          "| 值 |",
          "",
          "![用户图片](https://cdn.example.com/user.png)",
        ].join("\n"),
      },
      {
        type: "assistant_message",
        id: "a1",
        text: [
          "助手回答",
          "",
          "```ts",
          "const assistantCode = 2;",
          "```",
          "",
          "| 助手表格 |",
          "| --- |",
          "| 值 |",
          "",
          "![助手图片](https://cdn.example.com/assistant.png)",
        ].join("\n"),
      },
    ];
    const wrapper = track(
      mount(ChatMessageList, {
        props: {
          items,
          status: "ready",
          error: null,
          hasSession: true,
          hasEarlier: false,
          loadingEarlier: false,
          earlierError: null,
        },
        attachTo: document.body,
      }),
    );

    const rows = wrapper.findAll(".chat-row");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.find(".chat-markdown").exists()).toBe(true);
      expect(row.find(".md-code-block .md-code-header").exists()).toBe(true);
      expect(row.find(".md-table-scroll[tabindex='0']").exists()).toBe(true);
      expect(row.find("a.md-image-link[target='_blank'] img").exists()).toBe(
        true,
      );
    }

    const buttons = rows.map((row) => row.find("button.md-copy-btn"));
    await buttons[0]!.trigger("click");
    await settleMicrotasks();
    await buttons[1]!.trigger("click");
    await settleMicrotasks();

    expect(writeText.mock.calls).toEqual([
      ["const userCode = 1;"],
      ["const assistantCode = 2;"],
    ]);
    expect(buttons[0]!.text()).toBe("已复制");
    expect(buttons[1]!.text()).toBe("已复制");
  });
});

describe("ChatMarkdown 图片加载失败回退", () => {
  it("图片加载失败时用替代文本替换图片与图片链接", async () => {
    const wrapper = track(
      mount(ChatMarkdown, {
        props: {
          text: "![示意图](https://cdn.example.com/a.png)\n\n![](https://cdn.example.com/b.png)",
        },
        attachTo: document.body,
      }),
    );

    expect(wrapper.findAll("img")).toHaveLength(2);
    expect(wrapper.findAll("a.md-image-link")).toHaveLength(2);

    await wrapper.findAll("img")[0]!.trigger("error");
    const firstFallback = wrapper.find(".md-image-fallback");
    expect(firstFallback.exists()).toBe(true);
    expect(firstFallback.text()).toBe("示意图");
    expect(wrapper.findAll("img")).toHaveLength(1);
    expect(wrapper.findAll("a.md-image-link")).toHaveLength(1);

    await wrapper.find("img").trigger("error");
    expect(wrapper.findAll("img")).toHaveLength(0);
    expect(wrapper.findAll("a.md-image-link")).toHaveLength(0);
    expect(
      wrapper.findAll(".md-image-fallback").map((fallback) => fallback.text()),
    ).toEqual(["示意图", "图片无法加载"]);
  });
});
