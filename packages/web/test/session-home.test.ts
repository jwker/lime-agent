import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type Router,
} from "vue-router";
import type { AgentConfig } from "../src/api/types.js";
import { routes as appRoutes } from "../src/router.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function agentConfig(id: string, name: string): AgentConfig {
  return {
    id,
    name,
    description: `${name} 描述`,
    model: "anthropic/claude-sonnet-5",
    thinking: "high",
    tools: ["read"],
    prompt: "演示提示词。",
    promptMode: "append",
    extensions: [],
    skills: [],
    kind: "conversational",
    runtime: "pi-sdk",
  };
}

function agentDetail(id: string, name: string) {
  return {
    agent: {
      config: agentConfig(id, name),
      unknownFields: {},
      warnings: [],
    },
  };
}

const sessions = [
  {
    id: "s1",
    name: "写作会话",
    createdAt: "2026-12-16T10:00:00",
    running: false,
    agent: { id: "writer", name: "写作助手" },
  },
  {
    id: "s2",
    name: "评审会话",
    createdAt: "2026-12-15T10:00:00",
    running: true,
    agent: { id: "coder", name: "代码评审" },
  },
];

const agentSummaries = [
  {
    id: "writer",
    name: "写作助手",
    description: "写作助手描述",
    model: "anthropic/claude-sonnet-5",
  },
  {
    id: "coder",
    name: "代码评审",
    description: "代码评审描述",
    model: "openai/gpt-5.1",
  },
];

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
        // 客户端在 turn_end 后已取消读取。
      }
    },
  };
}

const wrappers: VueWrapper[] = [];

async function mountApp(
  path: string,
  webHistory = false,
): Promise<{ wrapper: VueWrapper; router: Router }> {
  if (webHistory) {
    window.history.replaceState(null, "", path);
  }
  const router = createRouter({
    history: webHistory ? createWebHistory() : createMemoryHistory(),
    routes: appRoutes,
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(
    { template: "<RouterView />" },
    { global: { plugins: [router] } },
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
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("会话首页", () => {
  it("渲染共享侧栏结构、全量会话列表与引导空状态，不自动打开会话", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions }),
    });

    const { wrapper, router } = await mountApp("/");

    expect(router.currentRoute.value.path).toBe("/");

    const sidebar = wrapper.find(".chat-sidebar");
    expect(sidebar.exists()).toBe(true);
    expect(sidebar.find("h1").text()).toBe("Lime Agent");

    const actions = wrapper.find(".chat-sidebar-actions");
    expect(actions.exists()).toBe(true);
    expect(
      Array.from(actions.element.children)
        .map((child) => child.textContent?.trim())
        .filter((text) => text !== undefined && text.length > 0),
    ).toEqual(["新建会话", "文件", "更多"]);
    expect(actions.find("[data-background-picker]").exists()).toBe(false);

    const newSession = actions.find("[data-new-session]");
    expect(newSession.text()).toBe("新建会话");
    expect(newSession.classes()).toContain("btn-primary");

    const files = actions.find("[data-files-link]");
    expect(files.element.tagName).toBe("BUTTON");
    expect(files.text()).toBe("文件");
    expect(files.attributes("disabled")).toBeDefined();
    expect(files.attributes("href")).toBeUndefined();

    expect(actions.find("[data-agent-menu]").text()).toBe("更多");

    const items = wrapper.findAll(".chat-session-item");
    expect(items).toHaveLength(2);
    expect(items[0]!.find(".chat-session-name").text()).toBe("写作会话");
    expect(items[0]!.find(".chat-session-agent").text()).toBe("写作助手");
    expect(items[1]!.find(".chat-session-name").text()).toBe("评审会话");
    expect(items[1]!.find(".chat-session-agent").text()).toBe("代码评审");
    expect(items[1]!.find("[data-session-running]").exists()).toBe(true);
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);

    const empty = wrapper.find("[data-home-empty]");
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toBe("从左侧选择会话，或新建会话");

    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-mobile-back]").exists()).toBe(false);
    expect(wrapper.find(".grid").exists()).toBe(false);
    expect(wrapper.find(".cell").exists()).toBe(false);
    expect(wrapper.find("input[type='search']").exists()).toBe(false);
    expect(wrapper.find(".list-search").exists()).toBe(false);
    expect(wrapper.find(".list-more-menu").exists()).toBe(false);
  });

  it("更多菜单的背景选项以弹层展示并保留渐变与纯色选项", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
    });

    const { wrapper } = await mountApp("/");
    const actions = wrapper.find(".chat-sidebar-actions");
    expect(actions.find("[data-background-picker]").exists()).toBe(false);

    await wrapper.find("[data-agent-menu]").trigger("click");
    const menu = wrapper.find(".app-more-menu");
    await menu.find("[data-background-menu]").trigger("click");
    await nextTick();

    expect(wrapper.find(".app-more-menu").exists()).toBe(false);
    expect(wrapper.find("[data-background-picker]").exists()).toBe(false);
    const dialog = document.body.querySelector<HTMLElement>(
      "[data-background-picker]",
    );
    expect(dialog).not.toBeNull();
    expect(dialog?.classList.contains("dialog")).toBe(true);
    expect(dialog?.classList.contains("is-open")).toBe(true);
    expect(dialog?.querySelectorAll(".swatch-item")).toHaveLength(28);
    expect(
      document.body.querySelector(".bg-picker-overlay.overlay.is-open"),
    ).not.toBeNull();

    const solid = dialog?.querySelector<HTMLButtonElement>(
      '[aria-label="米白 · 纯色"]',
    );
    expect(solid).not.toBeNull();
    solid?.click();
    await nextTick();

    expect(window.localStorage.getItem("lime.background")).toBe("solid-ivory");
    expect(document.body.querySelector("[data-background-picker]")).toBeNull();
    expect(wrapper.find(".app-more-menu").exists()).toBe(false);
  });

  it("更多菜单与 Agent 管理页一致，可进入 Agent 管理", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents": () => jsonResponse({ agents: [] }),
    });

    const { wrapper, router } = await mountApp("/");
    await wrapper.find("[data-agent-menu]").trigger("click");

    const menu = wrapper.find(".app-more-menu");
    expect(menu.exists()).toBe(true);
    expect(
      menu.findAll('[role="menuitem"]').map((item) => item.text()),
    ).toEqual(["会话", "Agent 管理", "回收站", "背景", "退出登录"]);
    expect(menu.find("[data-nav-chat]").attributes("href")).toBe("/");
    expect(menu.find("[data-nav-agents]").attributes("href")).toBe("/agents");

    await menu.find("[data-nav-agents]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents");
  });

  it("首页“更多”菜单的退出登录清除令牌并进入登录页", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
    });

    const { wrapper, router } = await mountApp("/");
    await wrapper.find("[data-agent-menu]").trigger("click");
    await wrapper.find("[data-logout]").trigger("click");
    await flushPromises();

    expect(window.localStorage.getItem("lime.token")).toBeNull();
    expect(router.currentRoute.value.path).toBe("/login");
  });

  it("点击新建会话原地切换侧栏列表为 Agent 选择区，取消或再次点击恢复会话列表", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents": () => jsonResponse({ agents: agentSummaries }),
    });

    const { wrapper, router } = await mountApp("/");
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/");
    const actions = wrapper.find(".chat-sidebar-actions");
    expect(actions.find("[data-new-session]").exists()).toBe(true);
    expect(actions.find("[data-files-link]").exists()).toBe(true);
    expect(actions.find("[data-agent-menu]").exists()).toBe(true);

    const picker = wrapper.find("[data-agent-picker]");
    expect(picker.exists()).toBe(true);
    expect(picker.find(".new-session-picker-title").text()).toBe("选择 Agent");
    expect(picker.find("[data-cancel-agent-picker]").text()).toBe("取消");
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(0);
    expect(wrapper.find("input[type='search']").exists()).toBe(false);
    expect(wrapper.find("[data-home-empty]").exists()).toBe(true);

    const agents = picker.findAll(".new-session-picker-item");
    expect(agents).toHaveLength(2);
    expect(agents[0]!.find(".avatar").exists()).toBe(true);
    expect(agents[0]!.find(".new-session-picker-name").text()).toBe("写作助手");
    expect(agents[1]!.find(".avatar").exists()).toBe(true);
    expect(agents[1]!.find(".new-session-picker-name").text()).toBe("代码评审");

    const postCalls = () =>
      fetchMock.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      );
    expect(postCalls()).toHaveLength(0);

    await picker.find("[data-cancel-agent-picker]").trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);
    expect(postCalls()).toHaveLength(0);

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(true);

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);
    expect(postCalls()).toHaveLength(0);
  });

  it("点击选择区 Agent 进入该 Agent 的新建会话空状态并恢复全量会话列表", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents": () => jsonResponse({ agents: agentSummaries }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
    });

    const { wrapper, router } = await mountApp("/");
    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    await wrapper.find('[data-pick-agent-id="writer"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer/chat");
    expect(router.currentRoute.value.query).toEqual({});
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);
    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
    const back = wrapper.find("[data-mobile-back]");
    expect(back.exists()).toBe(true);
    expect(back.attributes("href")).toBe("/");
    expect(back.attributes("aria-label")).toBe("返回会话列表");

    const postCalls = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(postCalls).toHaveLength(0);
    expect(
      fetchMock.mock.calls.some(
        ([input]) => String(input) === "/api/agents/writer/chat/messages",
      ),
    ).toBe(false);
  });

  it("没有 Agent 时选择区显示空提示并提供 Agent 管理页入口", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents": () => jsonResponse({ agents: [] }),
    });

    const { wrapper } = await mountApp("/");
    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    const empty = wrapper.find("[data-agent-picker-empty]");
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toContain("还没有 Agent");
    const manage = empty.find("[data-manage-agents]");
    expect(manage.text()).toBe("前往 Agent 管理");
    expect(manage.attributes("href")).toBe("/agents");
  });

  it("选择 Agent 后发送第一条消息替换地址并刷新列表展示带所属 Agent 的新会话", async () => {
    let newSessionCreated = false;
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({
          sessions: newSessionCreated
            ? [
                {
                  id: "new-session",
                  name: "新会话",
                  createdAt: "2026-12-17T10:00:00",
                  running: false,
                  agent: { id: "writer", name: "写作助手" },
                },
                ...sessions,
              ]
            : sessions,
        }),
      "GET /api/agents": () => jsonResponse({ agents: agentSummaries }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "POST /api/agents/writer/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });

    const { wrapper, router } = await mountApp("/");
    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    await wrapper.find('[data-pick-agent-id="writer"]').trigger("click");
    await flushPromises();

    const postUrl = "/api/agents/writer/chat/messages";
    const postCalls = () =>
      fetchMock.mock.calls.filter(([input]) => String(input) === postUrl);
    expect(postCalls()).toHaveLength(0);

    await wrapper.find(".chat-composer textarea").setValue("你好");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    expect(postCalls()).toHaveLength(1);
    expect(
      JSON.parse(String((postCalls()[0]![1] as RequestInit).body)),
    ).toEqual({ message: "你好" });

    newSessionCreated = true;
    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "new-session",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "你好",
        createdAt: "2026-12-17T10:00:00",
      },
    });
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe(
      "/agents/writer/chat/new-session",
    );

    const sessionsCallsBeforeEnd = fetchMock.mock.calls.filter(
      ([input]) => String(input) === "/api/chat/sessions",
    ).length;
    stream!.enqueue({
      type: "turn_end",
      runId: "r1",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(
      fetchMock.mock.calls.filter(
        ([input]) => String(input) === "/api/chat/sessions",
      ).length,
    ).toBeGreaterThan(sessionsCallsBeforeEnd);

    const newSession = wrapper.find(
      '[data-session-agent-id="writer"][data-session-id="new-session"]',
    );
    expect(newSession.exists()).toBe(true);
    expect(newSession.find(".chat-session-name").text()).toBe("新会话");
    expect(newSession.find(".chat-session-agent").text()).toBe("写作助手");
    expect(newSession.classes()).toContain("is-active");
  });

  it("点击会话进入会话页，加载历史并高亮当前会话", async () => {
    const historyCalls: string[] = [];
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": (url) => {
        historyCalls.push(url);
        return jsonResponse({
          items: [
            {
              type: "assistant_message",
              id: "a1",
              text: "写作历史回答",
            },
          ],
          running: false,
        });
      },
    });

    const { wrapper, router } = await mountApp("/");
    await wrapper
      .find('[data-session-agent-id="writer"][data-session-id="s1"]')
      .trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer/chat/s1");
    expect(historyCalls).toHaveLength(1);
    expect(window.localStorage.getItem("lime.chat.lastSession.writer")).toBeNull();

    expect(wrapper.find(".chat-sidebar h1").text()).toBe("Lime Agent");
    const active = wrapper.find(".chat-session-item.is-active");
    expect(active.attributes("data-session-agent-id")).toBe("writer");
    expect(active.attributes("data-session-id")).toBe("s1");
    expect(wrapper.text()).toContain("写作历史回答");

    const files = wrapper.find("[data-files-link]");
    expect(files.element.tagName).toBe("A");
    expect(files.text()).toBe("文件");
    expect(files.attributes("href")).toBe("/agents/writer/files");
    expect(files.attributes("target")).toBe("_blank");
    expect(files.attributes("rel")).toContain("noopener");
    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(wrapper.find("[data-home-link]").exists()).toBe(false);

    router.back();
    await flushPromises();
    await nextTick();
    expect(router.currentRoute.value.path).toBe("/");
    expect(wrapper.find("[data-session-home]").exists()).toBe(true);
  });

  it("会话页右上角显示浮动“...”按钮，点击打开当前 Agent 面板并展示头像、名称与模型", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({
          items: [
            {
              type: "assistant_message",
              id: "a1",
              text: "写作历史回答",
            },
          ],
          running: false,
        }),
    });

    const { wrapper } = await mountApp("/agents/writer/chat/s1");

    expect(wrapper.find("[data-agent-detail]").exists()).toBe(false);
    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(wrapper.find(".chat-titlebar").exists()).toBe(false);

    const toggle = wrapper.find(".chat-main [data-agent-panel-toggle]");
    expect(toggle.exists()).toBe(true);
    expect(toggle.text()).toBe("...");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    await flushPromises();

    expect(toggle.attributes("aria-expanded")).toBe("true");
    const panel = wrapper.find("[data-agent-panel]");
    expect(panel.exists()).toBe(true);
    expect(panel.find("[data-agent-panel-avatar]").exists()).toBe(true);
    expect(panel.find("[data-agent-panel-name]").text()).toBe("写作助手");
    expect(panel.find("[data-agent-panel-model]").text()).toBe(
      "anthropic/claude-sonnet-5",
    );

    const detail = panel.find("[data-agent-panel-detail]");
    expect(detail.text()).toBe("Agent 详情");
    expect(detail.attributes("href")).toBe("/agents/writer");

    const panelFiles = panel.find("[data-agent-panel-files]");
    expect(panelFiles.text()).toBe("文件");
    expect(panelFiles.attributes("href")).toBe("/agents/writer/files");
    expect(panelFiles.attributes("target")).toBe("_blank");
    expect(panelFiles.attributes("rel")).toContain("noopener");

    const sidebarFiles = wrapper.find("[data-files-link]");
    expect(sidebarFiles.attributes("href")).toBe("/agents/writer/files");
    expect(sidebarFiles.attributes("target")).toBe("_blank");
    expect(sidebarFiles.attributes("rel")).toContain("noopener");
    expect(sidebarFiles.attributes("href")).toBe(
      panelFiles.attributes("href"),
    );
  });

  for (const path of ["/agents/writer/chat/s1", "/agents/writer/chat"]) {
    it(`${path} 在已有会话与新建会话状态都显示“...”按钮且不新增顶栏`, async () => {
      mockFetch({
        "GET /api/chat/sessions": () => jsonResponse({ sessions }),
        "GET /api/agents/writer": () =>
          jsonResponse(agentDetail("writer", "写作助手")),
        "GET /api/agents/writer/chat/sessions/s1/messages": () =>
          jsonResponse({ items: [], running: false }),
      });

      const { wrapper } = await mountApp(path);

      expect(wrapper.find(".chat-main [data-agent-panel-toggle]").exists()).toBe(
        true,
      );
      const back = wrapper.find("[data-mobile-back]");
      expect(back.exists()).toBe(true);
      expect(back.attributes("href")).toBe("/");
      expect(back.attributes("aria-label")).toBe("返回会话列表");
      expect(wrapper.find(".chat-main .topbar").exists()).toBe(false);
      expect(wrapper.find(".chat-titlebar").exists()).toBe(false);
    });
  }

  it("点击面板外部或按 Esc 关闭 Agent 面板", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
    });

    const { wrapper } = await mountApp("/agents/writer/chat/s1");
    const toggle = wrapper.find("[data-agent-panel-toggle]");

    await toggle.trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(true);

    await wrapper.find("[data-agent-panel-name]").trigger("pointerdown");
    await nextTick();
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(true);

    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(wrapper.find("[data-agent-panel]").exists()).toBe(false);
  });

  it("点击面板“Agent 详情”进入当前 Agent 详情页", async () => {
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents": () => jsonResponse({ agents: agentSummaries }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
    });

    const { wrapper, router } = await mountApp("/agents/writer/chat/s1", true);
    await wrapper.find("[data-agent-panel-toggle]").trigger("click");
    await flushPromises();
    await wrapper.find("[data-agent-panel-detail]").trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer");

    const back = wrapper.find("[data-mobile-back]");
    expect(back.exists()).toBe(true);
    expect(back.attributes("href")).toBe("/agents");
    await back.trigger("click");
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe("/agents/writer/chat/s1");
    });
  });

  for (const path of ["/agents/demo/chat", "/agents/demo/chat?new=1"]) {
    it(`${path} 始终进入新建会话状态，不读取上次会话或自动跳转`, async () => {
      window.localStorage.setItem("lime.chat.lastSession.demo", "s2");
      const historyCalls: string[] = [];
      mockFetch({
        "GET /api/chat/sessions": () =>
          jsonResponse({
            sessions: [
              {
                id: "s2",
                name: "上次会话",
                createdAt: "2026-12-15T10:00:00",
                running: false,
                agent: { id: "demo", name: "演示 Agent" },
              },
            ],
          }),
        "GET /api/agents/demo": () =>
          jsonResponse(agentDetail("demo", "演示 Agent")),
        "GET /api/agents/demo/chat/sessions/s2/messages": (url) => {
          historyCalls.push(url);
          return jsonResponse({
            items: [
              {
                type: "assistant_message",
                id: "a2",
                text: "上次会话历史",
              },
            ],
            running: false,
          });
        },
      });

      const { wrapper, router } = await mountApp(path);

      expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
      expect(historyCalls).toHaveLength(0);
      expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
      expect(wrapper.findAll(".chat-row")).toHaveLength(0);

      const files = wrapper.find("[data-files-link]");
      expect(files.element.tagName).toBe("A");
      expect(files.attributes("href")).toBe("/agents/demo/files");
      expect(files.attributes("target")).toBe("_blank");
      expect(files.attributes("rel")).toContain("noopener");
      expect(wrapper.find(".chat-sidebar h1").text()).toBe("Lime Agent");
      expect(wrapper.find("[data-new-session]").exists()).toBe(true);
      expect(wrapper.find("[data-agent-menu]").exists()).toBe(true);
    });
  }
});
