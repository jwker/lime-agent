import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayItem } from "../src/api/chat-types.js";
import ChatMessageList from "../src/components/ChatMessageList.vue";

const wrappers: VueWrapper[] = [];

function mountList(items: DisplayItem[]) {
  const wrapper = mount(ChatMessageList, {
    props: {
      items,
      status: "ready" as const,
      error: null,
      hasSession: true,
      hasEarlier: false,
      loadingEarlier: false,
      earlierError: null,
    },
    attachTo: document.body,
  });
  wrappers.push(wrapper);
  const scroller = wrapper.find(".chat-messages")
    .element as HTMLElement;
  const metrics = { height: 800 };
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    get: () => metrics.height,
  });
  Object.defineProperty(scroller, "clientHeight", {
    configurable: true,
    get: () => 400,
  });
  return { wrapper, scroller, metrics };
}

function userMessage(id: string, text: string): DisplayItem {
  return {
    type: "user_message",
    id,
    createdAt: "2026-12-15T09:30:00",
    text,
  };
}

function assistantMessage(id: string, text: string): DisplayItem {
  return {
    type: "assistant_message",
    id,
    createdAt: "2026-12-15T09:30:01",
    text,
  };
}

async function scrollTo(
  wrapper: VueWrapper,
  scroller: HTMLElement,
  top: number,
): Promise<void> {
  scroller.scrollTop = top;
  await wrapper.find(".chat-messages").trigger("scroll");
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.innerHTML = "";
});

describe("聊天消息列表自动跟随", () => {
  it("流式更新时贴底，用户向上滚动后暂停，滚回底部附近恢复", async () => {
    const { wrapper, scroller, metrics } = mountList([
      userMessage("u1", "请回答"),
      assistantMessage("a1", "第一段"),
    ]);
    await flushPromises();

    metrics.height = 900;
    await wrapper.setProps({
      items: [userMessage("u1", "请回答"), assistantMessage("a1", "第一段继续")],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(900);

    metrics.height = 1000;
    await scrollTo(wrapper, scroller, 300);

    metrics.height = 1100;
    await wrapper.setProps({
      items: [
        userMessage("u1", "请回答"),
        assistantMessage("a1", "第一段继续，更多"),
      ],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(300);

    metrics.height = 1200;
    await scrollTo(wrapper, scroller, 770);
    expect(1200 - 770 - 400).toBeLessThanOrEqual(32);

    metrics.height = 1300;
    await wrapper.setProps({
      items: [
        userMessage("u1", "请回答"),
        assistantMessage("a1", "第一段继续，更多，结尾"),
      ],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(1300);
  });

  it("距底部超过阈值不恢复，发送新用户消息后重新跟随", async () => {
    const { wrapper, scroller, metrics } = mountList([
      userMessage("u1", "请回答"),
      assistantMessage("a1", "第一段"),
    ]);
    await flushPromises();

    metrics.height = 850;
    await wrapper.setProps({
      items: [userMessage("u1", "请回答"), assistantMessage("a1", "第一段继续")],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(850);

    await scrollTo(wrapper, scroller, 100);

    metrics.height = 900;
    await wrapper.setProps({
      items: [userMessage("u1", "请回答"), assistantMessage("a1", "第一段继续，更多")],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(100);

    await scrollTo(wrapper, scroller, 467);
    expect(900 - 467 - 400).toBeGreaterThan(32);
    metrics.height = 950;
    await wrapper.setProps({
      items: [
        userMessage("u1", "请回答"),
        assistantMessage("a1", "第一段继续，更完整"),
      ],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(467);

    metrics.height = 1000;
    await wrapper.setProps({
      items: [
        userMessage("u1", "请回答"),
        assistantMessage("a1", "第一段继续，更完整"),
        userMessage("u2", "继续"),
      ],
    });
    await flushPromises();
    expect(scroller.scrollTop).toBe(1000);
  });
});
