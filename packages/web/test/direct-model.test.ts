import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type Router,
} from "vue-router";
import type { AgentSummary } from "../src/api/types.js";
import { routes as appRoutes } from "../src/router.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const directSummary: AgentSummary = {
  id: "direct-model",
  name: "直连模型",
  description: "直接调用大模型，不加载工具、技能或系统提示词",
  icon: "💬",
  builtIn: true,
  readOnly: true,
  feature: "direct-model",
};

const writerSummary: AgentSummary = {
  id: "writer",
  name: "写作助手",
  description: "写作助手描述",
  model: "anthropic/claude-sonnet-5",
};

const directSession = {
  id: "d1",
  name: "旧直连会话",
  nameSource: "default",
  createdAt: "2026-12-20T10:00:00",
  running: false,
  agent: { id: "direct-model", name: "直连模型", icon: "💬" },
};

const modelOutput = [
  "provider    model                  context  max-out  thinking  images",
  "anthropic   claude-sonnet-5        1M       128K     yes       yes",
  "openai      gpt-5.1                400K     128K     yes       no",
].join("\n");

const encoder = new TextEncoder();

function streamEvent(event: Record<string, unknown>): string {
  return `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
}

function sseResponse() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
    },
  });
  const response = new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
  return {
    response,
    enqueue(event: Record<string, unknown>) {
      controller.enqueue(encoder.encode(streamEvent(event)));
    },
    close() {
      try {
        controller.close();
      } catch {
        // 客户端已在 turn_end 后取消读取。
      }
    },
  };
}

type Handler = (
  url: string,
  method: string,
  init?: RequestInit,
) => Response | Promise<Response>;

function mockFetch(handlers: Record<string, Handler>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = init?.method ?? "GET";
      const key = `${method} ${url}`;
      const handler = handlers[key];
      if (handler === undefined) {
        throw new Error(`unexpected request ${key}`);
      }
      return handler(url, method, init);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function calledUrls(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

const wrappers: VueWrapper[] = [];

async function mountApp(path: string): Promise<{
  wrapper: VueWrapper;
  router: Router;
}> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: appRoutes,
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(
    { template: "<RouterView />" },
    { global: { plugins: [router] }, attachTo: document.body },
  );
  wrappers.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("lime.token", "test-token");
});

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    wrapper.unmount();
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("直连模型：首页与会话列表", () => {
  it("首页全局会话显示直连模型名称与 💬 图标", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
    });
    const { wrapper } = await mountApp("/");
    const item = wrapper.find(".chat-session-item");
    expect(item.find(".chat-session-agent").text()).toBe("直连模型");
    expect(item.find(".chat-session-agent-wrap .avatar").text()).toBe("💬");
  });

  it("新会话选择器把直连模型放首位并显示 💬、名称、描述，点击进入直连对话", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents": () =>
        jsonResponse({ agents: [directSummary, writerSummary] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
    });
    const { wrapper, router } = await mountApp("/");
    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    const items = wrapper.findAll(".new-session-picker-item");
    expect(items).toHaveLength(2);
    expect(items[0]!.attributes("data-pick-agent-id")).toBe("direct-model");
    expect(items[0]!.find(".avatar").text()).toBe("💬");
    expect(items[0]!.find(".new-session-picker-name").text()).toBe("直连模型");
    expect(items[0]!.find("[data-agent-description]").text()).toBe(
      "直接调用大模型，不加载工具、技能或系统提示词",
    );
    expect(items[1]!.attributes("data-pick-agent-id")).toBe("writer");

    await items[0]!.trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/direct-model/chat");
    expect(wrapper.find("[data-direct-model='true']").exists()).toBe(true);
    expect(wrapper.find("[data-new-session]").exists()).toBe(true);
    expect(wrapper.find(".chat-composer textarea").exists()).toBe(true);
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(calledUrls(fetchMock)).not.toContain("/api/agents/direct-model");
  });
});

describe("直连模型：Agent 管理与路由", () => {
  it("Agent 管理列表直连模型在首位，展示描述和 💬，点击进入对话而非详情", async () => {
    const fetchMock = mockFetch({
      "GET /api/agents": () =>
        jsonResponse({ agents: [directSummary, writerSummary] }),
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
    });
    const { wrapper, router } = await mountApp("/agents");

    const navItems = wrapper.findAll("[data-agent-nav-id]");
    expect(navItems).toHaveLength(2);
    const direct = navItems[0]!;
    expect(direct.attributes("data-agent-nav-id")).toBe("direct-model");
    expect(direct.find(".avatar").text()).toBe("💬");
    expect(direct.text()).toContain("直连模型");
    expect(direct.find("[data-agent-description]").text()).toBe(
      "直接调用大模型，不加载工具、技能或系统提示词",
    );
    expect(direct.attributes("href")).toBe("/agents/direct-model/chat");
    expect(navItems[1]!.attributes("href")).toBe("/agents/writer");

    await direct.trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/direct-model/chat");
    expect(calledUrls(fetchMock)).not.toContain("/api/agents/direct-model");
    expect(calledUrls(fetchMock)).not.toContain("/api/meta");
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
  });

  it.each([
    "/agents/direct-model",
    "/agents/direct-model/edit",
    "/agents/direct-model/files",
  ])("访问 %s 重定向到直连对话且不请求编辑/详情配置", async (path) => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
    });
    const { wrapper, router } = await mountApp(path);

    expect(router.currentRoute.value.path).toBe("/agents/direct-model/chat");
    expect(wrapper.find("[data-direct-model='true']").exists()).toBe(true);
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
    expect(wrapper.find(".chat-composer textarea").exists()).toBe(true);
    expect(calledUrls(fetchMock)).not.toContain("/api/agents/direct-model");
    expect(calledUrls(fetchMock)).not.toContain("/api/meta");
    expect(
      calledUrls(fetchMock).some((url) => url.includes("/workspace/")),
    ).toBe(false);
  });
});

describe("直连模型：对话页", () => {
  it("历史只显示 user/assistant/error，不渲染 thinking/tool_call，并支持重命名", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "user_message",
              id: "u1",
              text: "历史问题",
              createdAt: "2026-12-20T10:00:00",
            },
            { type: "thinking", id: "t1", text: "不应显示的思考" },
            {
              type: "tool_call",
              id: "c1",
              name: "read",
              status: "completed",
              input: '{"path":"a.txt"}',
              output: "secret",
            },
            {
              type: "assistant_message",
              id: "a1",
              text: "历史回答",
            },
            { type: "error", id: "e1", message: "一次错误" },
          ],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "PATCH /api/agents/direct-model/chat/sessions/d1": () =>
        jsonResponse({
          session: {
            id: "d1",
            name: "新直连会话",
            nameSource: "custom",
          },
        }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    expect(wrapper.find('[data-item-type="user_message"]').text()).toContain(
      "历史问题",
    );
    expect(wrapper.find('[data-item-type="assistant_message"]').text()).toContain(
      "历史回答",
    );
    expect(wrapper.find('[data-item-type="error"]').text()).toContain("一次错误");
    expect(wrapper.find('[data-item-type="thinking"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="tool_call"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="process_group"]').exists()).toBe(false);
    expect(wrapper.find(".process-item").exists()).toBe(false);
    expect(wrapper.find(".process-group").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("不应显示的思考");
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
    expect(
      wrapper
        .findAll("a")
        .some((link) =>
          ["/edit", "/files"].some((suffix) =>
            (link.attributes("href") ?? "").includes(suffix),
          ),
        ),
    ).toBe(false);

    const item = wrapper.find(".chat-session-item");
    expect(item.find(".chat-session-agent-wrap .avatar").text()).toBe("💬");
    expect(item.find(".chat-session-agent").text()).toBe("直连模型");

    await wrapper.find("[data-rename-session]").trigger("click");
    await nextTick();
    const input = wrapper.find<HTMLInputElement>("[data-session-name-input]");
    await input.setValue("新直连会话");
    await flushPromises();
    await wrapper.find("[data-save-session-name]").trigger("click");
    await flushPromises();

    expect(
      fetchMock.mock.calls.some(
        ([inputArg, init]) =>
          String(inputArg) === "/api/agents/direct-model/chat/sessions/d1" &&
          (init as RequestInit | undefined)?.method === "PATCH" &&
          JSON.parse(String((init as RequestInit).body)).name ===
            "新直连会话",
      ),
    ).toBe(true);
    expect(wrapper.find(".chat-session-name").text()).toBe("新直连会话");
  });

  it("发送直连消息只携带 message，流式展示回答并过滤非直连事件", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountApp("/agents/direct-model/chat");

    await wrapper.find(".chat-composer textarea").setValue("你好");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([inputArg, init]) =>
        String(inputArg) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      message: "你好",
    });

    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "d-new",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "你好",
        createdAt: "2026-12-20T10:00:00",
      },
    });
    await flushPromises();
    await nextTick();
    expect(router.currentRoute.value.path).toBe("/agents/direct-model/chat/d-new");

    stream!.enqueue({
      type: "item_start",
      item: { type: "thinking", id: "think-1", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "think-1",
      delta: "不可见思考",
    });
    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tool-1",
        name: "read",
        status: "running",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a1", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "a1",
      delta: "直连回答",
    });
    stream!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a1", text: "直连回答" },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r1",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain("直连回答");
    expect(wrapper.text()).not.toContain("不可见思考");
    expect(wrapper.find('[data-item-type="thinking"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="tool_call"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="process_group"]').exists()).toBe(false);
    expect(wrapper.find(".process-group").exists()).toBe(false);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
    expect(calledUrls(fetchMock)).not.toContain("/api/agents/direct-model");
  });

  it("直连会话发送后可停止并调用取消接口", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
      "POST /api/agents/direct-model/chat/sessions/d1/cancel": () =>
        jsonResponse({ cancelled: true }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    await wrapper.find(".chat-composer textarea").setValue("请停止");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const stop = wrapper.find("[data-stop-turn]");
    expect(stop.exists()).toBe(true);
    await stop.trigger("click");
    await flushPromises();

    expect(
      fetchMock.mock.calls.some(
        ([inputArg, init]) =>
          String(inputArg) ===
            "/api/agents/direct-model/chat/sessions/d1/cancel" &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(true);

    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "d1",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "请停止",
        createdAt: "2026-12-20T10:00:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "r1:assistant:0", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "r1:assistant:0",
      delta: "部分回复",
    });
    stream!.enqueue({
      type: "item_end",
      item: {
        type: "assistant_message",
        id: "r1:assistant:0",
        text: "部分回复",
      },
    });
    stream!.enqueue({
      type: "error",
      item: {
        type: "error",
        id: "r1:error:0",
        message: "回合已取消。",
        code: "CHAT_TURN_CANCELLED",
      },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r1",
      status: "cancelled",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.text()).toContain("部分回复");
    expect(wrapper.text()).toContain("回合已取消。");
    const cancelledError = wrapper.find('[data-item-type="error"]');
    expect(cancelledError.exists()).toBe(true);
    expect(cancelledError.find(".error-title").text()).toBe("回合已取消");
    expect(cancelledError.find("[data-retry-error]").exists()).toBe(false);
    expect(wrapper.find('[data-item-type="thinking"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="tool_call"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="process_group"]').exists()).toBe(false);
    expect(wrapper.find(".process-group").exists()).toBe(false);
    const postCall = fetchMock.mock.calls.find(
      ([inputArg, init]) =>
        String(inputArg) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      sessionId: "d1",
      message: "请停止",
    });
  });

  it("刷新后展示失败与取消轮次的部分回复和错误，并可在完整轮次后继续对话", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "user_message",
              id: "u1",
              text: "完成问题",
              createdAt: "2026-12-20T10:00:00",
            },
            {
              type: "assistant_message",
              id: "a1",
              text: "完成回答",
            },
            {
              type: "user_message",
              id: "u2",
              text: "失败问题",
              createdAt: "2026-12-20T10:01:00",
            },
            {
              type: "assistant_message",
              id: "a2",
              text: "失败部分回答",
            },
            {
              type: "error",
              id: "e2",
              message: "模型暂时不可用",
              code: "MODEL_ERROR",
            },
            {
              type: "user_message",
              id: "u3",
              text: "取消问题",
              createdAt: "2026-12-20T10:02:00",
            },
            {
              type: "assistant_message",
              id: "a3",
              text: "取消部分回答",
            },
            {
              type: "error",
              id: "e3",
              message: "回合已取消。",
              code: "CHAT_TURN_CANCELLED",
            },
            {
              type: "thinking",
              id: "t1",
              text: "不可见思考",
            },
            {
              type: "tool_call",
              id: "c1",
              name: "read",
              status: "completed",
            },
          ],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    for (const text of [
      "完成问题",
      "完成回答",
      "失败问题",
      "失败部分回答",
      "模型暂时不可用",
      "取消问题",
      "取消部分回答",
      "回合已取消。",
    ]) {
      expect(wrapper.text()).toContain(text);
    }
    expect(wrapper.findAll('[data-item-type="assistant_message"]')).toHaveLength(3);
    const errorRows = wrapper.findAll('[data-item-type="error"]');
    expect(errorRows).toHaveLength(2);
    expect(errorRows[0]!.find(".error-title").text()).toBe("本回合运行失败");
    expect(errorRows[1]!.find(".error-title").text()).toBe("回合已取消");
    expect(wrapper.find("[data-retry-error]").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("不可见思考");
    expect(wrapper.find('[data-item-type="thinking"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="tool_call"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="process_group"]').exists()).toBe(false);
    expect(wrapper.find(".process-item").exists()).toBe(false);
    expect(wrapper.find(".process-group").exists()).toBe(false);
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("附件");
    expect(wrapper.find("[data-files-link]").exists()).toBe(false);
    expect(
      calledUrls(fetchMock).some((url) => url.includes("/workspace/")),
    ).toBe(false);

    await wrapper.find(".chat-composer textarea").setValue("继续问题");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([inputArg, init]) =>
        String(inputArg) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      sessionId: "d1",
      message: "继续问题",
    });

    stream!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "d1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "继续问题",
        createdAt: "2026-12-20T10:03:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "r2:assistant:0", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "r2:assistant:0",
      delta: "继续回答",
    });
    stream!.enqueue({
      type: "item_end",
      item: {
        type: "assistant_message",
        id: "r2:assistant:0",
        text: "继续回答",
      },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r2",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain("继续回答");
    expect(wrapper.text()).toContain("失败部分回答");
    expect(wrapper.text()).toContain("取消部分回答");
  });

  it("直连历史支持加载更早分页并继续过滤非直连 item", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "user_message",
              id: "u3",
              text: "最新问题",
              createdAt: "2026-12-20T10:02:00",
            },
            {
              type: "assistant_message",
              id: "a3",
              text: "最新回答",
            },
          ],
          nextCursor: "cursor-1",
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages?before=cursor-1":
        () =>
          jsonResponse({
            items: [
              {
                type: "user_message",
                id: "u1",
                text: "最早问题",
                createdAt: "2026-12-20T10:00:00",
              },
              {
                type: "thinking",
                id: "t1",
                text: "更早思考",
              },
              {
                type: "tool_call",
                id: "c1",
                name: "read",
                status: "completed",
              },
              {
                type: "assistant_message",
                id: "a1",
                text: "最早回答",
              },
              {
                type: "error",
                id: "e1",
                message: "更早错误",
                code: "MODEL_ERROR",
              },
            ],
            running: false,
          }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    expect(wrapper.text()).toContain("最新问题");
    expect(wrapper.text()).not.toContain("最早问题");
    const loadEarlier = wrapper.find("[data-load-earlier]");
    expect(loadEarlier.exists()).toBe(true);
    await loadEarlier.trigger("click");
    await flushPromises();
    await nextTick();

    expect(
      fetchMock.mock.calls.some(
        ([input]) =>
          String(input) ===
          "/api/agents/direct-model/chat/sessions/d1/messages?before=cursor-1",
      ),
    ).toBe(true);
    expect(wrapper.text()).toContain("最早问题");
    expect(wrapper.text()).toContain("最早回答");
    expect(wrapper.text()).toContain("更早错误");
    expect(wrapper.text()).toContain("最新问题");
    expect(wrapper.text()).not.toContain("更早思考");
    expect(wrapper.find('[data-item-type="thinking"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="tool_call"]').exists()).toBe(false);
    expect(wrapper.find('[data-item-type="process_group"]').exists()).toBe(false);
    expect(wrapper.find(".process-group").exists()).toBe(false);
    const text = wrapper.find(".chat-message-stack").text();
    expect(text.indexOf("最早问题")).toBeLessThan(text.indexOf("最新问题"));
    expect(wrapper.find("[data-load-earlier]").exists()).toBe(false);
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");
  });

  it("直连运行中显示提示并支持重命名与恢复默认名称，不中断当前轮次", async () => {
    const runningDirectSession = {
      ...directSession,
      name: "原直连会话",
      nameSource: "custom",
      running: true,
    };
    const patchBodies: unknown[] = [];
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [runningDirectSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "user_message",
              id: "u1",
              text: "运行中问题",
              createdAt: "2026-12-20T10:00:00",
            },
            {
              type: "assistant_message",
              id: "a1",
              text: "运行中部分回复",
            },
            {
              type: "error",
              id: "e1",
              message: "上一次失败",
              code: "MODEL_ERROR",
            },
          ],
          running: true,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "PATCH /api/agents/direct-model/chat/sessions/d1": (
        _url,
        _method,
        init,
      ) => {
        const body = JSON.parse(String(init?.body)) as { name: string | null };
        patchBodies.push(body);
        return jsonResponse({
          session:
            body.name === null
              ? {
                  id: "d1",
                  name: "运行中问题",
                  nameSource: "default",
                  createdAt: "2026-12-20T10:00:00",
                  running: true,
                }
              : {
                  id: "d1",
                  name: body.name,
                  nameSource: "custom",
                  createdAt: "2026-12-20T10:00:00",
                  running: true,
                },
        });
      },
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    expect(wrapper.find("[data-running-notice]").text()).toContain(
      "回合运行中",
    );
    expect(wrapper.find("[data-session-running]").exists()).toBe(true);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(true);
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();
    expect(wrapper.text()).toContain("运行中部分回复");
    expect(wrapper.text()).toContain("上一次失败");

    await wrapper.find("[data-rename-session]").trigger("click");
    await nextTick();
    const input = wrapper.find<HTMLInputElement>("[data-session-name-input]");
    await input.setValue("运行中改名");
    await flushPromises();
    await wrapper.find("[data-save-session-name]").trigger("click");
    await flushPromises();
    await nextTick();

    expect(patchBodies[0]).toEqual({ name: "运行中改名" });
    expect(wrapper.find(".chat-session-name").text()).toBe("运行中改名");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);
    expect(wrapper.find("[data-session-running]").exists()).toBe(true);

    await wrapper.find("[data-rename-session]").trigger("click");
    await nextTick();
    await wrapper.find("[data-restore-session-name]").trigger("click");
    await flushPromises();
    await nextTick();

    expect(patchBodies[1]).toEqual({ name: null });
    expect(wrapper.find(".chat-session-name").text()).toBe("运行中问题");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);
    expect(wrapper.find("[data-session-running]").exists()).toBe(true);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(true);
    expect(
      wrapper.findAll('[data-item-type="error"]'),
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) ===
            "/api/agents/direct-model/chat/sessions/d1/cancel" &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(false);
  });
});

function modelListResponse(): Response {
  return jsonResponse({ ok: true, output: modelOutput });
}

function errorResponse(status: number, message: string, code = "ERROR"): Response {
  return jsonResponse({ error: { code, message } }, status);
}

function currentModelText(wrapper: VueWrapper): string {
  return wrapper.find("[data-current-model]").text();
}

async function openModelPicker(
  wrapper: VueWrapper,
): Promise<ReturnType<VueWrapper["find"]>> {
  await wrapper.find("[data-model-picker-trigger]").trigger("click");
  await flushPromises();
  await nextTick();
  return wrapper.find("[data-direct-model-search]");
}

describe("直连模型：模型选择与会话模型绑定", () => {
  it("新会话默认模型加载中显示提示，默认模型加载成功后可用于发送", async () => {
    let resolveDefaults!: (response: Response) => void;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        new Promise<Response>((resolve) => {
          resolveDefaults = resolve;
        }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat");

    expect(wrapper.find("[data-defaults-loading]").text()).toContain(
      "正在加载默认模型",
    );
    expect(currentModelText(wrapper)).toBe("选择模型");
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();
    expect(
      fetchMock.mock.calls.some(
        ([input]) =>
          String(input) === "/api/agents/direct-model/chat/defaults",
      ),
    ).toBe(true);

    resolveDefaults(jsonResponse({ model: "anthropic/claude-sonnet-5" }));
    await flushPromises();
    await nextTick();

    expect(wrapper.find("[data-defaults-loading]").exists()).toBe(false);
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
  });

  it("默认模型加载失败显示中文错误并可重试", async () => {
    let calls = 0;
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () => {
        calls += 1;
        return calls === 1
          ? errorResponse(500, "读取默认模型失败。")
          : jsonResponse({ model: "anthropic/claude-sonnet-5" });
      },
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat");

    expect(wrapper.find("[data-defaults-error]").text()).toContain(
      "读取默认模型失败。",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();

    await wrapper.find("[data-retry-defaults]").trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-defaults-error]").exists()).toBe(false);
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");
  });

  it("没有默认模型时禁止发送并提示选择，手动选择后首次发送携带模型", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () => jsonResponse({}),
      "GET /api/models": () => modelListResponse(),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountApp("/agents/direct-model/chat");

    expect(wrapper.find("[data-model-required]").text()).toContain(
      "请选择模型后再发送。",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();

    await openModelPicker(wrapper);
    await wrapper
      .find('[data-model-option="openai/gpt-5.1"]')
      .trigger("click");
    await flushPromises();

    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(wrapper.find("[data-model-required]").exists()).toBe(false);
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input).includes("/model") &&
          (init as RequestInit | undefined)?.method === "PUT",
      ),
    ).toBe(false);

    await wrapper.find(".chat-composer textarea").setValue("你好");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      message: "你好",
      model: "openai/gpt-5.1",
    });

    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "d-new",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "你好",
        createdAt: "2026-12-20T10:00:00",
      },
    });
    await flushPromises();
    await nextTick();
    expect(router.currentRoute.value.path).toBe(
      "/agents/direct-model/chat/d-new",
    );
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
  });

  it("模型选择器可搜索、键盘选择并具备可访问语义与焦点返回", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
      "GET /api/models": () => modelListResponse(),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat");

    const trigger = wrapper.find("[data-model-picker-trigger]");
    expect(trigger.attributes("aria-haspopup")).toBe("dialog");
    expect(trigger.attributes("aria-controls")).toBe(
      "direct-model-picker-dialog",
    );
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(trigger.attributes("aria-label")).toBe(
      "当前模型：anthropic/claude-sonnet-5，点击选择模型",
    );

    const search = await openModelPicker(wrapper);
    expect(trigger.attributes("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(search.element);

    const dialog = wrapper.find("[data-direct-model-picker]");
    expect(dialog.attributes("role")).toBe("dialog");
    expect(dialog.attributes("aria-modal")).toBe("true");
    expect(dialog.attributes("aria-labelledby")).toBe(
      "direct-model-picker-title",
    );
    expect(search.attributes("aria-label")).toBe("搜索模型或 Provider");
    const listbox = wrapper.find('[role="listbox"]');
    expect(listbox.attributes("aria-label")).toBe("模型列表");
    const selected = wrapper.find('[data-model-option="anthropic/claude-sonnet-5"]');
    expect(selected.attributes("role")).toBe("option");
    expect(selected.attributes("aria-selected")).toBe("true");

    await search.setValue("openai");
    await nextTick();
    expect(
      wrapper.find('[data-model-option="anthropic/claude-sonnet-5"]').exists(),
    ).toBe(false);
    expect(
      wrapper.findAll("[data-model-option]").map((item) =>
        item.attributes("data-model-option"),
      ),
    ).toEqual(["openai/gpt-5.1"]);

    await search.trigger("keydown", { key: "Enter" });
    await flushPromises();
    await nextTick();

    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(wrapper.find("[data-direct-model-picker]").exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);

    const reopened = await openModelPicker(wrapper);
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(2);
    await reopened.trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(reopened.attributes("aria-activedescendant")).toBe(
      "direct-model-picker-option-1",
    );
    await reopened.trigger("keydown", { key: "Escape" });
    await nextTick();
    await nextTick();
    expect(wrapper.find("[data-direct-model-picker]").exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
  });

  it("模型列表加载失败显示错误并支持重试，无匹配时显示空状态", async () => {
    let modelCalls = 0;
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
      "GET /api/models": () => {
        modelCalls += 1;
        return modelCalls === 1
          ? errorResponse(500, "模型列表加载失败。")
          : modelListResponse();
      },
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat");
    const search = await openModelPicker(wrapper);

    expect(wrapper.find("[data-model-list-error]").text()).toContain(
      "模型列表加载失败。",
    );
    await wrapper.find("[data-retry-models]").trigger("click");
    await flushPromises();
    await nextTick();
    expect(wrapper.find("[data-model-list-error]").exists()).toBe(false);
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(2);

    await search.setValue("不存在的模型");
    await nextTick();
    expect(wrapper.text()).toContain("没有匹配的模型。");
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(0);
  });

  it("已有会话显示保存模型，切换调用更新接口并持久化后发送不重复携带模型", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "GET /api/models": () => modelListResponse(),
      "PUT /api/agents/direct-model/chat/sessions/d1/model": (
        _url,
        _method,
        init,
      ) => {
        const body = JSON.parse(String(init?.body));
        return jsonResponse({ model: body.model, modelAvailable: true });
      },
      "POST /api/agents/direct-model/chat/messages": () => sseResponse().response,
    });
    const { wrapper, router } = await mountApp("/agents/direct-model/chat/d1");
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");

    await openModelPicker(wrapper);
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");
    await flushPromises();
    await nextTick();

    const putCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) ===
          "/api/agents/direct-model/chat/sessions/d1/model" &&
        (init as RequestInit | undefined)?.method === "PUT",
    );
    expect(JSON.parse(String((putCall![1] as RequestInit).body))).toEqual({
      model: "openai/gpt-5.1",
    });
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(router.currentRoute.value.path).toBe(
      "/agents/direct-model/chat/d1",
    );

    await wrapper.find(".chat-composer textarea").setValue("继续");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();
    const postCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      sessionId: "d1",
      message: "继续",
    });
  });

  it("已有会话模型不可用时保留历史、禁用发送并提示，重新选择后恢复同一会话发送", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "user_message",
              id: "u1",
              text: "旧问题",
              createdAt: "2026-12-20T10:00:00",
            },
            {
              type: "assistant_message",
              id: "a1",
              text: "旧回答",
            },
          ],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: false,
        }),
      "GET /api/models": () => modelListResponse(),
      "PUT /api/agents/direct-model/chat/sessions/d1/model": () =>
        jsonResponse({ model: "openai/gpt-5.1", modelAvailable: true }),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountApp("/agents/direct-model/chat/d1");

    expect(wrapper.find('[data-item-type="user_message"]').text()).toContain(
      "旧问题",
    );
    expect(wrapper.find('[data-item-type="assistant_message"]').text()).toContain(
      "旧回答",
    );
    expect(wrapper.find("[data-model-unavailable]").text()).toContain(
      "当前模型不可用，请重新选择模型。",
    );
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();

    await openModelPicker(wrapper);
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");
    await flushPromises();
    await nextTick();

    expect(wrapper.find("[data-model-unavailable]").exists()).toBe(false);
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(router.currentRoute.value.path).toBe(
      "/agents/direct-model/chat/d1",
    );

    await wrapper.find(".chat-composer textarea").setValue("新问题");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();
    const postCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/agents/direct-model/chat/messages" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      sessionId: "d1",
      message: "新问题",
    });
    stream!.close();
  });

  it("新会话发送后以 turn_start 返回的实际模型为准，并在等待期间禁用选择器", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
      "GET /api/agents/direct-model/chat/defaults": () =>
        jsonResponse({ model: "anthropic/claude-sonnet-5" }),
      "POST /api/agents/direct-model/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountApp("/agents/direct-model/chat");
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");

    await wrapper.find(".chat-composer textarea").setValue("你好");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const trigger = wrapper.find("[data-model-picker-trigger]");
    expect(trigger.attributes("disabled")).toBeDefined();

    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "d-actual",
      model: "openai/gpt-5.1",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "你好",
        createdAt: "2026-12-20T10:00:00",
      },
    });
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe(
      "/agents/direct-model/chat/d-actual",
    );
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(wrapper.find("[data-model-unavailable]").exists()).toBe(false);
    stream!.enqueue({
      type: "turn_end",
      runId: "r1",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
  });

  it("迟到的会话历史响应不会覆盖用户刚保存的模型选择", async () => {
    let resolveHistory!: (response: Response) => void;
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        new Promise<Response>((resolve) => {
          resolveHistory = resolve;
        }),
      "GET /api/models": () => modelListResponse(),
      "PUT /api/agents/direct-model/chat/sessions/d1/model": () =>
        jsonResponse({ model: "openai/gpt-5.1", modelAvailable: true }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");
    expect(wrapper.text()).toContain("正在加载历史");

    await openModelPicker(wrapper);
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");
    await flushPromises();
    await nextTick();
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");

    resolveHistory(
      jsonResponse({
        items: [
          {
            type: "assistant_message",
            id: "a1",
            text: "旧回答",
          },
        ],
        running: false,
        model: "anthropic/claude-sonnet-5",
        modelAvailable: false,
      }),
    );
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain("旧回答");
    expect(currentModelText(wrapper)).toBe("openai/gpt-5.1");
    expect(wrapper.find("[data-model-unavailable]").exists()).toBe(false);
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
  });

  it("已有会话切换模型保存完成后恢复选择器焦点", async () => {
    let resolvePut!: (response: Response) => void;
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "GET /api/models": () => modelListResponse(),
      "PUT /api/agents/direct-model/chat/sessions/d1/model": () =>
        new Promise<Response>((resolve) => {
          resolvePut = resolve;
        }),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");
    const trigger = wrapper.find("[data-model-picker-trigger]");
    await openModelPicker(wrapper);
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");
    await flushPromises();
    await nextTick();

    expect(trigger.attributes("disabled")).toBeDefined();
    expect(wrapper.find("[data-direct-model-picker]").exists()).toBe(false);

    resolvePut(jsonResponse({ model: "openai/gpt-5.1", modelAvailable: true }));
    await flushPromises();
    await nextTick();
    await nextTick();

    expect(trigger.attributes("disabled")).toBeUndefined();
    expect(document.activeElement).toBe(trigger.element);
  });

  it("已有会话切换模型失败时显示中文错误并保留原模型", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: [directSession] }),
      "GET /api/agents/direct-model/chat/sessions/d1/messages": () =>
        jsonResponse({
          items: [],
          running: false,
          model: "anthropic/claude-sonnet-5",
          modelAvailable: true,
        }),
      "GET /api/models": () => modelListResponse(),
      "PUT /api/agents/direct-model/chat/sessions/d1/model": () =>
        errorResponse(
          400,
          "模型凭证不可用。",
          "MODEL_CREDENTIALS_MISSING",
        ),
    });
    const { wrapper } = await mountApp("/agents/direct-model/chat/d1");

    await openModelPicker(wrapper);
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");
    await flushPromises();
    await nextTick();

    expect(wrapper.find("[data-model-action-error]").text()).toContain(
      "模型凭证不可用。",
    );
    expect(currentModelText(wrapper)).toBe("anthropic/claude-sonnet-5");
  });
});
