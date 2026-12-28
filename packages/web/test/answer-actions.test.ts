import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DisplayItem } from "../src/api/chat-types.js";
import ChatMessageList from "../src/components/ChatMessageList.vue";

function mountList(
  items: DisplayItem[],
  options: { running?: boolean } = {},
) {
  return mount(ChatMessageList, {
    props: {
      items,
      status: "ready",
      error: null,
      hasSession: true,
      hasEarlier: false,
      loadingEarlier: false,
      earlierError: null,
      running: options.running ?? false,
      canBranch: true,
    },
  });
}

const assistantMarkdown = "## 标题\n\n**加粗** 文本";
const secondMarkdown = "第二条回答\n\n- 列表项";

function fixtureItems(): DisplayItem[] {
  return [
    {
      type: "user_message",
      id: "run-1:user",
      text: "用户问题",
      createdAt: "2026-12-27T00:00:00.000Z",
    },
    {
      type: "thinking",
      id: "run-1:thinking",
      text: "思考内容",
    },
    {
      type: "assistant_message",
      id: "run-1:assistant:0",
      text: assistantMarkdown,
    },
    {
      type: "error",
      id: "run-1:error",
      message: "出错了",
    },
  ];
}

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("助手回答操作", () => {
  it("只在已结束且包含正文的助手回答上显示两个图标按钮", () => {
    const wrapper = mountList(fixtureItems());

    expect(wrapper.findAll("[data-item-type='assistant_message']")).toHaveLength(1);
    expect(wrapper.findAll("[data-copy-answer]")).toHaveLength(1);
    expect(wrapper.findAll("[data-toggle-answer-raw]")).toHaveLength(1);
    expect(wrapper.find("[data-item-type='user_message'] [data-copy-answer]").exists()).toBe(false);
    expect(wrapper.find(".chat-answer-actions").attributes("role")).toBe("group");
    expect(wrapper.find("[data-copy-answer]").attributes("aria-label")).toBe("复制回答");
    expect(
      wrapper.find("[data-toggle-answer-raw]").attributes("aria-label"),
    ).toBe("显示 Markdown 原文");
    expect(
      wrapper.find("[data-toggle-answer-raw]").attributes("aria-pressed"),
    ).toBe("false");
  });

  it("空正文的助手回答不显示操作按钮", () => {
    const wrapper = mountList([
      {
        type: "assistant_message",
        id: "run-1:assistant:0",
        text: "   \n ",
      },
    ]);

    expect(wrapper.find(".chat-answer-actions").exists()).toBe(false);
  });

  it("运行中只隐藏最后一条助手回答的操作，之前已完成的回答保留", () => {
    const wrapper = mountList(
      [
        {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: assistantMarkdown,
        },
        {
          type: "assistant_message",
          id: "run-2:assistant:0",
          text: secondMarkdown,
        },
      ],
      { running: true },
    );

    const rows = wrapper.findAll("[data-item-type='assistant_message']");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.find(".chat-answer-actions").exists()).toBe(true);
    expect(rows[1]!.find(".chat-answer-actions").exists()).toBe(false);
  });

  it("点击复制写入 Markdown 原文，短暂切换对勾并播报", async () => {
    vi.useFakeTimers();
    const wrapper = mountList(fixtureItems());
    const copyButton = wrapper.find("[data-copy-answer]");

    await copyButton.trigger("click");
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(assistantMarkdown);
    expect(copyButton.attributes("aria-label")).toBe("已复制回答");
    expect(copyButton.classes()).toContain("is-copied");
    expect(copyButton.findAll("svg")).toHaveLength(1);
    expect(wrapper.find("[data-answer-live-region]").text()).toBe("已复制回答");

    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
    expect(copyButton.attributes("aria-label")).toBe("复制回答");
    expect(copyButton.classes()).not.toContain("is-copied");
  });

  it("点击切换原文视图，原地显示等宽原文并更新按钮状态", async () => {
    const wrapper = mountList(fixtureItems());
    const toggle = wrapper.find("[data-toggle-answer-raw]");

    const assistantRow = wrapper.find("[data-item-type='assistant_message']");
    expect(assistantRow.find(".chat-markdown").exists()).toBe(true);
    expect(assistantRow.find("[data-answer-raw]").exists()).toBe(false);

    await toggle.trigger("click");

    const raw = assistantRow.find("[data-answer-raw]");
    expect(raw.exists()).toBe(true);
    expect(raw.element.tagName).toBe("PRE");
    expect(raw.text()).toBe(assistantMarkdown);
    expect(assistantRow.find(".chat-markdown").exists()).toBe(false);
    expect(toggle.attributes("aria-label")).toBe("显示渲染内容");
    expect(toggle.attributes("aria-pressed")).toBe("true");
    expect(toggle.classes()).toContain("is-active");

    await toggle.trigger("click");

    expect(assistantRow.find("[data-answer-raw]").exists()).toBe(false);
    expect(assistantRow.find(".chat-markdown").exists()).toBe(true);
    expect(toggle.attributes("aria-label")).toBe("显示 Markdown 原文");
    expect(toggle.attributes("aria-pressed")).toBe("false");
  });

  it("原文切换状态按回答独立", async () => {
    const wrapper = mountList([
      { type: "assistant_message", id: "a1", text: assistantMarkdown },
      { type: "assistant_message", id: "a2", text: secondMarkdown },
    ]);
    const rows = wrapper.findAll("[data-item-type='assistant_message']");

    await rows[0]!.find("[data-toggle-answer-raw]").trigger("click");

    expect(rows[0]!.find("[data-answer-raw]").exists()).toBe(true);
    expect(rows[1]!.find("[data-answer-raw]").exists()).toBe(false);
    expect(rows[1]!.find(".chat-markdown").exists()).toBe(true);
  });

  it("历史重新加载清空原文切换状态", async () => {
    const wrapper = mountList(fixtureItems());
    await wrapper.find("[data-toggle-answer-raw]").trigger("click");
    expect(wrapper.find("[data-answer-raw]").exists()).toBe(true);

    await wrapper.setProps({ items: [] });
    expect(wrapper.find("[data-answer-raw]").exists()).toBe(false);

    await wrapper.setProps({ items: fixtureItems() });
    const assistantRow = wrapper.find("[data-item-type='assistant_message']");
    expect(assistantRow.find(".chat-markdown").exists()).toBe(true);
    expect(assistantRow.find("[data-answer-raw]").exists()).toBe(false);
  });
});
