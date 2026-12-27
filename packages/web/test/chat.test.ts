import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from "vue-router";
import type { AgentConfig } from "../src/api/types.js";
import ChatComposer from "../src/components/ChatComposer.vue";
import { RUNNING_POLL_INTERVAL_MS } from "../src/composables/useChat.js";
import { renderChatMarkdown } from "../src/lib/markdown.js";
import { formatChatTime } from "../src/lib/time.js";
import { createAppRouter, routes as appRoutes } from "../src/router.js";
import AgentDetailView from "../src/views/AgentDetailView.vue";
import ChatView from "../src/views/ChatView.vue";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const agentConfig: AgentConfig = {
  id: "demo",
  name: "演示 Agent",
  description: "演示描述",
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

const agentDetailResponse = {
  agent: {
    config: agentConfig,
    unknownFields: {},
    warnings: [],
  },
};

const demoAgent = { id: "demo", name: "演示 Agent" };

const sessions = [
  {
    id: "s2",
    name: "第二个会话",
    createdAt: "2026-12-15T09:30:00",
    running: false,
    agent: demoAgent,
  },
  {
    id: "s1",
    name: "第一个会话",
    createdAt: "2026-12-14T08:00:00",
    running: false,
    agent: demoAgent,
  },
];

const historyItems = [
  {
    type: "user_message",
    id: "u1",
    text: "请解释 **加粗** 和 <img src=x onerror=alert(1)>",
    createdAt: "2026-12-15T09:30:00",
  },
  {
    type: "assistant_message",
    id: "a1",
    text: "这是 **回答**\n\n[链接](https://example.com)\n\n```\nconst x = 1;\n```",
    createdAt: "2026-12-15T09:30:01",
  },
];

type FetchHandler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response>;

function mockFetch(
  handlers: Record<string, FetchHandler | Response>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const handler = handlers[url] ?? handlers[url.split("?")[0] ?? url];
      if (handler === undefined) {
        throw new Error(`Unexpected fetch: ${url}`);
      }
      if (typeof handler === "function") {
        return await handler(url, init);
      }
      return handler.clone();
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function chatRoutes(): RouteRecordRaw[] {
  return [
    { path: "/", component: { template: "<div>home</div>" } },
    { path: "/agents/:id/chat", component: ChatView },
    { path: "/agents/:id/chat/:sessionId", component: ChatView },
    { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
  ];
}

const wrappers: VueWrapper[] = [];

function track<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper);
  return wrapper;
}

async function mountChat(path: string): Promise<{
  wrapper: VueWrapper;
  router: Router;
}> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: chatRoutes(),
  });
  await router.push("/");
  await router.isReady();
  await router.push(path);
  const wrapper = track(
    mount(ChatView, {
      global: { plugins: [router] },
      attachTo: document.body,
    }),
  );
  await flushPromises();
  return { wrapper, router };
}

function standardHandlers(): Record<string, FetchHandler | Response> {
  return {
    "/api/agents": jsonResponse({
      agents: [
        {
          id: "demo",
          name: "演示 Agent",
          description: "演示描述",
          model: "anthropic/claude-sonnet-5",
        },
        {
          id: "writer",
          name: "写作助手",
          description: "写作助手描述",
          model: "anthropic/claude-sonnet-5",
        },
      ],
    }),
    "/api/agents/demo": jsonResponse(agentDetailResponse),
    "/api/agents/writer": jsonResponse({
      agent: {
        config: { ...agentConfig, id: "writer", name: "写作助手" },
        unknownFields: {},
        warnings: [],
      },
    }),
    "/api/chat/sessions": jsonResponse({ sessions }),
    "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
      items: historyItems,
      running: false,
    }),
    "/api/agents/demo/chat/sessions/s2/messages": jsonResponse({
      items: [
        {
          type: "assistant_message",
          id: "a2",
          text: "第二个会话的回答",
        },
      ],
      running: false,
    }),
  };
}

function countCalls(
  fetchMock: ReturnType<typeof vi.fn>,
  url: string,
): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === url)
    .length;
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
  vi.useRealTimers();
});

describe("安全 Markdown 渲染", () => {
  it("禁用原始 HTML，链接安全打开，代码块使用等宽 pre/code", () => {
    const html = renderChatMarkdown(
      '<script>alert("x")</script>\n\n[站点](https://example.com)\n\n```\nconst a = 1;\n```\n\n[x](javascript:alert(1))\n\n[本地](file:///tmp/a.txt)',
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("<pre><code>const a = 1;");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="file:');
  });

  it("格式化会话时间为本地时间", () => {
    expect(formatChatTime("2026-12-15T09:30:00")).toBe("2026-12-15 09:30");
    expect(formatChatTime("不是时间")).toBe("不是时间");
  });
});

describe("对话路由", () => {
  it("会话路由注册在 Agent 管理壳之前并保留详情子路由", () => {
    const chatIndex = appRoutes.findIndex(
      (route) => route.path === "/agents/:id/chat",
    );
    const sessionIndex = appRoutes.findIndex(
      (route) => route.path === "/agents/:id/chat/:sessionId",
    );
    const agentsIndex = appRoutes.findIndex(
      (route) => route.path === "/agents",
    );
    expect(chatIndex).toBeGreaterThanOrEqual(0);
    expect(sessionIndex).toBeGreaterThanOrEqual(0);
    expect(chatIndex).toBeLessThan(agentsIndex);
    expect(sessionIndex).toBeLessThan(agentsIndex);
    const agentsRoute = appRoutes[agentsIndex];
    expect(
      agentsRoute?.children?.find((route) => route.path === ":id")?.name,
    ).toBe("agent-detail");
  });

  it("登录守卫覆盖对话页并保留返回地址", async () => {
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    const router = createAppRouter();
    await router.push("/agents/demo/chat/s1");
    expect(router.currentRoute.value.path).toBe("/login");
    expect(router.currentRoute.value.query.redirect).toBe(
      "/agents/demo/chat/s1",
    );
    window.history.replaceState({}, "", "/");
  });

  it("提供新建会话与已有会话地址且详情路由不受影响", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: appRoutes,
    });
    await router.push("/agents/demo/chat");
    await router.isReady();
    expect(router.currentRoute.value.name).toBe("agent-chat");

    await router.push("/agents/demo/chat/s1");
    expect(router.currentRoute.value.name).toBe("agent-chat-session");
    expect(router.currentRoute.value.params).toEqual({
      id: "demo",
      sessionId: "s1",
    });

    await router.push("/agents/demo");
    expect(router.currentRoute.value.name).toBe("agent-detail");
  });
});

describe("Agent 详情页入口", () => {
  it("提供进入新建会话页面的对话入口", async () => {
    mockFetch({ "/api/agents/demo": jsonResponse(agentDetailResponse) });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", component: { template: "<div>home</div>" } },
        { path: "/agents/:id", component: AgentDetailView },
        { path: "/agents/:id/chat", component: { template: "<div>chat</div>" } },
      ],
    });
    await router.push("/agents/demo");
    await router.isReady();
    const wrapper = track(
      mount(AgentDetailView, { global: { plugins: [router] } }),
    );
    await flushPromises();

    const entry = wrapper.find("[data-chat-agent]");
    expect(entry.exists()).toBe(true);
    expect(entry.text()).toBe("会话");
    expect(entry.attributes("href")).toBe("/agents/demo/chat");

    await entry.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
  });
});

describe("会话页骨架与会话侧栏", () => {
  it("无顶栏，包含侧栏、标题栏、消息区、输入区和状态栏，并显示空闲状态且无旧侧栏身份区", async () => {
    mockFetch(standardHandlers());
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(wrapper.find(".chat-sidebar").exists()).toBe(true);
    expect(wrapper.find(".chat-titlebar").exists()).toBe(false);
    expect(wrapper.find(".chat-messages").exists()).toBe(true);
    expect(wrapper.find(".chat-composer").exists()).toBe(true);
    expect(wrapper.find(".chat-statusbar").exists()).toBe(false);
    expect(wrapper.find(".chat-message-region").exists()).toBe(true);
    expect(wrapper.find("[data-open-sidebar]").exists()).toBe(false);
    expect(wrapper.find("[data-sidebar-backdrop]").exists()).toBe(false);
    const back = wrapper.find("[data-mobile-back]");
    expect(back.exists()).toBe(true);
    expect(back.attributes("href")).toBe("/");
    expect(back.attributes("aria-label")).toBe("返回会话列表");
    expect(
      wrapper.find(".chat-session-item.is-active .chat-session-name").text(),
    ).toBe("第一个会话");

    expect(wrapper.find("[data-agent-detail]").exists()).toBe(false);

    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
  });

  it("会话列表加载中显示提示，加载完成后显示会话列表", async () => {
    let releaseSessions!: (response: Response) => void;
    const pendingSessions = new Promise<Response>((resolve) => {
      releaseSessions = resolve;
    });
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": () => pendingSessions,
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: chatRoutes(),
    });
    await router.push("/agents/demo/chat?new=1");
    await router.isReady();
    const wrapper = track(
      mount(ChatView, { global: { plugins: [router] }, attachTo: document.body }),
    );

    await nextTick();
    expect(wrapper.text()).toContain("正在加载会话");
    expect(wrapper.find("[data-new-session]").exists()).toBe(true);

    releaseSessions(jsonResponse({ sessions }));
    await flushPromises();

    expect(wrapper.text()).not.toContain("正在加载会话");
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);
  });

  it("会话列表显示名称与所属 Agent 副标题且不显示创建时间，空列表显示提示", async () => {
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat?new=1");

    const items = wrapper.findAll(".chat-session-item");
    expect(items).toHaveLength(2);
    expect(items[0].find(".chat-session-name").text()).toBe("第二个会话");
    expect(items[0].find(".chat-session-agent").text()).toBe("演示 Agent");
    expect(items[0].find(".chat-session-time").exists()).toBe(false);
    expect(items[0].text()).not.toContain("2026-12-15");
    expect(items[1].find(".chat-session-name").text()).toBe("第一个会话");
    expect(items[1].find(".chat-session-agent").text()).toBe("演示 Agent");
    expect(items[1].find(".chat-session-time").exists()).toBe(false);
    expect(items[1].text()).not.toContain("2026-12-14");

    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions: [] }),
    });
    const empty = await mountChat("/agents/demo/chat?new=1");
    expect(empty.wrapper.findAll(".chat-session-item")).toHaveLength(0);
    expect(empty.wrapper.text()).toContain("还没有会话");
    expect(empty.wrapper.find("[data-empty-chat]").text()).toContain(
      "输入第一条消息开始对话",
    );
  });

  it("会话列表展示所有 Agent 的会话、所属 Agent 副标题与运行中标记", async () => {
    const allSessions = [
      {
        id: "other-running",
        name: "别家运行中",
        createdAt: "2026-12-16T11:00:00",
        running: true,
        agent: { id: "other", name: "其他 Agent" },
      },
      ...sessions,
    ];
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/chat/sessions": jsonResponse({ sessions: allSessions }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const items = wrapper.findAll(".chat-session-item");
    expect(items).toHaveLength(3);
    expect(items[0].find(".chat-session-name").text()).toBe("别家运行中");
    expect(items[0].find(".chat-session-agent").text()).toBe("其他 Agent");
    expect(items[0].text()).not.toContain("2026-12-16");
    expect(items[0].find("[data-session-running]").exists()).toBe(true);
    expect(items[0].attributes("data-session-agent-id")).toBe("other");
    expect(items[1].find(".chat-session-agent").text()).toBe("演示 Agent");
    expect(items[1].find("[data-session-running]").exists()).toBe(false);
    expect(countCalls(fetchMock, "/api/chat/sessions")).toBe(1);
    expect(
      fetchMock.mock.calls.some(
        ([input]) => String(input) === "/api/agents/demo/chat/sessions",
      ),
    ).toBe(false);
  });

  it("当前会话高亮按 Agent id 与会话 id 组合判定", async () => {
    mockFetch({
      ...standardHandlers(),
      "/api/chat/sessions": jsonResponse({
        sessions: [
          {
            id: "s1",
            name: "其他 Agent 同名会话",
            createdAt: "2026-12-16T11:00:00",
            running: false,
            agent: { id: "other", name: "其他 Agent" },
          },
          {
            id: "s1",
            name: "第一个会话",
            createdAt: "2026-12-14T08:00:00",
            running: false,
            agent: demoAgent,
          },
        ],
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const active = wrapper.findAll(".chat-session-item.is-active");
    expect(active).toHaveLength(1);
    expect(active[0]!.find(".chat-session-name").text()).toBe("第一个会话");
    expect(active[0]!.attributes("data-session-agent-id")).toBe("demo");
    expect(
      wrapper
        .find('[data-session-agent-id="other"][data-session-id="s1"]')
        .classes(),
    ).not.toContain("is-active");
  });

  it("点击其他 Agent 的会话切换 Agent 并加载该会话历史", async () => {
    const otherConfig = {
      ...agentConfig,
      id: "other",
      name: "其他 Agent",
    };
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/other": jsonResponse({
        agent: {
          config: otherConfig,
          unknownFields: {},
          warnings: [],
        },
      }),
      "/api/chat/sessions": jsonResponse({
        sessions: [
          {
            id: "s1",
            name: "其他 Agent 的会话",
            createdAt: "2026-12-16T11:00:00",
            running: false,
            agent: { id: "other", name: "其他 Agent" },
          },
          {
            id: "s2",
            name: "第二个会话",
            createdAt: "2026-12-15T09:30:00",
            running: false,
            agent: demoAgent,
          },
        ],
      }),
      "/api/agents/demo/chat/sessions/s2/messages": jsonResponse({
        items: [
          {
            type: "assistant_message",
            id: "a2",
            text: "第二个会话的回答",
          },
        ],
        running: false,
      }),
      "/api/agents/other/chat/sessions/s1/messages": jsonResponse({
        items: [
          {
            type: "assistant_message",
            id: "a-other",
            text: "其他 Agent 的回答",
          },
        ],
        running: false,
      }),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s2");

    await wrapper
      .find('[data-session-agent-id="other"][data-session-id="s1"]')
      .trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/other/chat/s1");
    expect(wrapper.text()).toContain("其他 Agent 的回答");
    expect(wrapper.text()).not.toContain("第二个会话的回答");
    const active = wrapper.find(".chat-session-item.is-active");
    expect(active.attributes("data-session-agent-id")).toBe("other");
    expect(active.find(".chat-session-name").text()).toBe("其他 Agent 的会话");
    expect(countCalls(fetchMock, "/api/agents/other")).toBe(1);
    expect(
      countCalls(fetchMock, "/api/agents/other/chat/sessions/s1/messages"),
    ).toBe(1);
  });

  it("会话列表失败时显示原因并可重试", async () => {
    let fail = true;
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": () =>
        fail
          ? jsonResponse(
              {
                error: {
                  code: "INTERNAL_ERROR",
                  message: "会话目录读取失败。",
                  hint: "请检查数据目录权限。",
                },
              },
              500,
            )
          : jsonResponse({ sessions }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat?new=1");

    expect(wrapper.text()).toContain("会话目录读取失败。");
    expect(wrapper.text()).toContain("请检查数据目录权限。");
    expect(countCalls(fetchMock, "/api/chat/sessions")).toBe(1);

    fail = false;
    await wrapper.find("[data-retry-sessions]").trigger("click");
    await flushPromises();

    expect(countCalls(fetchMock, "/api/chat/sessions")).toBe(2);
    expect(wrapper.findAll(".chat-session-item")).toHaveLength(2);
  });

  it("历史加载中、失败重试并渲染用户与助手安全 Markdown", async () => {
    let releaseHistory!: (response: Response) => void;
    const pendingHistory = new Promise<Response>((resolve) => {
      releaseHistory = resolve;
    });
    let mode: "pending" | "error" | "success" = "pending";
    const historyHandler: FetchHandler = () => {
      if (mode === "pending") return pendingHistory;
      if (mode === "error") {
        return jsonResponse(
          {
            error: {
              code: "READ_CHAT_HISTORY_FAILED",
              message: "历史读取失败。",
              hint: "文件可能被占用。",
            },
          },
          500,
        );
      }
      return jsonResponse({ items: historyItems, running: false });
    };
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      "/api/agents/demo/chat/sessions/s1/messages": historyHandler,
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: chatRoutes(),
    });
    await router.push("/agents/demo/chat/s1");
    await router.isReady();
    const wrapper = track(
      mount(ChatView, { global: { plugins: [router] }, attachTo: document.body }),
    );
    await flushPromises();
    expect(wrapper.text()).toContain("正在加载历史");

    releaseHistory(
      jsonResponse(
        {
          error: {
            code: "READ_CHAT_HISTORY_FAILED",
            message: "历史读取失败。",
            hint: "文件可能被占用。",
          },
        },
        500,
      ),
    );
    await flushPromises();
    expect(wrapper.text()).toContain("历史读取失败。");
    expect(wrapper.text()).toContain("文件可能被占用。");

    mode = "error";
    await wrapper.find("[data-retry-history]").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("历史读取失败。");
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(2);

    mode = "success";
    await wrapper.find("[data-retry-history]").trigger("click");
    await flushPromises();
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(3);

    const rows = wrapper.findAll(".chat-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].classes()).toContain("chat-row-user");
    expect(rows[1].classes()).toContain("chat-row-assistant");
    for (const row of rows) {
      const markdown = row.find(".chat-markdown");
      expect(markdown.exists()).toBe(true);
      expect(markdown.classes()).not.toContain("files-markdown");
    }
    expect(rows[0].text()).toContain("加粗");
    expect(rows[0].find("strong").text()).toBe("加粗");
    expect(rows[0].find("img").exists()).toBe(false);
    expect(rows[0].text()).toContain("<img src=x onerror=alert(1)>");
    expect(rows[1].find("strong").text()).toBe("回答");

    const link = rows[1].find("a");
    expect(link.attributes("href")).toBe("https://example.com");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toBe("noopener noreferrer");
    expect(rows[1].find("pre code").text()).toBe("const x = 1;");
  });

  it("点击会话切换地址并加载历史，刷新和前进后退保持正确会话并重新加载列表", async () => {
    const historyBySession: Record<string, unknown> = {
      s1: historyItems,
      s2: [
        {
          type: "assistant_message",
          id: "a2",
          text: "第二个会话的回答",
        },
      ],
    };
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items: historyBySession.s1,
        running: false,
      }),
      "/api/agents/demo/chat/sessions/s2/messages": jsonResponse({
        items: historyBySession.s2,
        running: false,
      }),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");
    expect(wrapper.text()).toContain("请解释");
    expect(
      countCalls(fetchMock, "/api/chat/sessions"),
    ).toBe(1);

    await wrapper.find('[data-session-id="s2"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s2");
    expect(
      wrapper.find(".chat-session-item.is-active .chat-session-name").text(),
    ).toBe("第二个会话");
    expect(wrapper.text()).toContain("第二个会话的回答");
    expect(wrapper.find(".chat-session-item.is-active").attributes("data-session-id")).toBe("s2");
    expect(
      countCalls(fetchMock, "/api/chat/sessions"),
    ).toBe(2);

    router.back();
    await flushPromises();
    await nextTick();
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/");
    expect(
      countCalls(fetchMock, "/api/chat/sessions"),
    ).toBe(2);

    const refreshed = await mountChat("/agents/demo/chat/s2");
    expect(
      refreshed.wrapper.find(".chat-session-item.is-active .chat-session-name").text(),
    ).toBe("第二个会话");
    expect(refreshed.wrapper.text()).toContain("第二个会话的回答");
  });

  it("/agents/:id/chat 始终进入新建会话状态，不自动跳转最近会话或读取本地记录", async () => {
    window.localStorage.setItem("lime.chat.lastSession.demo", "s1");
    const fetchMock = mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);
    expect(wrapper.findAll(".chat-row")).toHaveLength(0);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(0);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s2/messages"),
    ).toBe(0);
  });

  it("?new=1 同样进入新建会话状态且选择会话不写入上次会话记录", async () => {
    const fetchMock = mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat?new=1");

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    expect(router.currentRoute.value.query.new).toBe("1");
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);

    await wrapper.find('[data-session-id="s1"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s1");
    expect(window.localStorage.getItem("lime.chat.lastSession.demo")).toBeNull();
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(1);
  });

  it("点击新建会话始终先弹出 Agent 选择器，选择当前 Agent 后才进入新会话空状态", async () => {
    const fetchMock = mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");
    expect(wrapper.find("[data-session-id=\"s1\"]").classes()).toContain(
      "is-active",
    );

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s1");
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(true);
    expect(
      wrapper.find('[data-pick-agent-id="demo"]').exists(),
    ).toBe(true);
    expect(wrapper.find(".chat-session-item").exists()).toBe(false);
    expect(countCalls(fetchMock, "/api/agents")).toBe(1);

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.find(".chat-session-item").exists()).toBe(true);
    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s1");

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    await wrapper.find('[data-pick-agent-id="demo"]').trigger("click");
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    expect(router.currentRoute.value.query.new).toBeUndefined();
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.find(".chat-titlebar").exists()).toBe(false);
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
    expect(wrapper.find("[data-empty-chat]").text()).toContain(
      "输入第一条消息开始对话",
    );
    expect(wrapper.findAll(".chat-row")).toHaveLength(0);
    expect(document.activeElement).not.toBe(wrapper.find("textarea").element);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.method ?? "GET").toBe("GET");
    }
  });

  it("会话页的新建会话选择器可切换到其他 Agent 的新会话", async () => {
    const fetchMock = mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();
    await wrapper.find('[data-pick-agent-id="writer"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer/chat");
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);
    expect(wrapper.find(".chat-session-item.is-active").exists()).toBe(false);
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
  });

  it("在新建会话空状态点击新建会话仍先要求选择 Agent", async () => {
    mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat");

    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(true);

    await wrapper.find('[data-pick-agent-id="demo"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    expect(wrapper.find("[data-agent-picker]").exists()).toBe(false);
    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);
  });

  it("会话页不再渲染抽屉、遮罩或汉堡按钮，左上角返回按钮回到会话首页且 Agent 面板保留", async () => {
    mockFetch(standardHandlers());
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    expect(wrapper.find("[data-open-sidebar]").exists()).toBe(false);
    expect(wrapper.find("[data-sidebar-backdrop]").exists()).toBe(false);
    expect(wrapper.find(".chat-sidebar").classes()).not.toContain("is-open");
    expect(wrapper.find(".chat-session-page").exists()).toBe(true);
    expect(wrapper.find("[data-agent-panel-toggle]").exists()).toBe(true);
    expect(wrapper.find(".chat-composer textarea").exists()).toBe(true);

    const back = wrapper.find("[data-mobile-back]");
    expect(back.exists()).toBe(true);
    expect(back.attributes("href")).toBe("/");
    expect(back.attributes("aria-label")).toBe("返回会话列表");

    await back.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/");
  });

  it("输入区只有纯文本多行输入，空消息不可发送", async () => {
    mockFetch(standardHandlers());
    const { wrapper } = await mountChat("/agents/demo/chat?new=1");

    const composer = wrapper.find(".chat-composer");
    expect(composer.findAll("input")).toHaveLength(0);
    expect(composer.findAll("input[type=file]")).toHaveLength(0);
    expect(composer.find("textarea").exists()).toBe(true);
    expect(composer.findAll("button")).toHaveLength(1);
    expect(composer.text()).not.toContain("附件");
    expect(composer.text()).not.toContain("/");
    expect(composer.find("[data-send-message]").attributes("disabled")).toBeDefined();
  });

  it("Agent 不存在时显示失败原因和返回入口", async () => {
    mockFetch({
      "/api/agents/missing": jsonResponse(
        {
          error: {
            code: "AGENT_NOT_FOUND",
            message: "Agent 不存在。",
          },
        },
        404,
      ),
      "/api/chat/sessions": jsonResponse({ sessions: [] }),
    });
    const { wrapper } = await mountChat("/agents/missing/chat");

    expect(wrapper.text()).toContain("Agent 不存在。");
    expect(wrapper.find("[data-retry-agent]").exists()).toBe(true);
  });
});

describe("ChatComposer", () => {
  it("发送非空文本，Shift+Enter 与输入法组合期间不发送", async () => {
    const wrapper = track(mount(ChatComposer));
    const textarea = wrapper.find("textarea");
    const button = wrapper.find("[data-send-message]");

    expect(button.attributes("disabled")).toBeDefined();
    await textarea.setValue("   \n  ");
    expect(button.attributes("disabled")).toBeDefined();
    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("send")).toBeUndefined();

    await textarea.setValue("第一行");
    expect(button.attributes("disabled")).toBeUndefined();
    await textarea.trigger("keydown", { key: "Enter", shiftKey: true });
    expect(wrapper.emitted("send")).toBeUndefined();

    await textarea.trigger("compositionstart");
    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("send")).toBeUndefined();
    await textarea.trigger("compositionend");

    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("send")).toEqual([["第一行"]]);
    expect((textarea.element as HTMLTextAreaElement).value).toBe("");
    expect(button.attributes("disabled")).toBeDefined();

    await textarea.setValue("点击发送");
    await button.trigger("click");
    expect(wrapper.emitted("send")).toEqual([["第一行"], ["点击发送"]]);
  });

  it("运行中显示停止按钮，停止中禁用且不重复触发", async () => {
    const wrapper = track(
      mount(ChatComposer, {
        props: { disabled: true, running: true },
      }),
    );
    const stopButton = wrapper.find("[data-stop-turn]");
    expect(stopButton.exists()).toBe(true);
    expect(stopButton.text()).toBe("停止");
    expect(stopButton.attributes("disabled")).toBeUndefined();

    await stopButton.trigger("click");
    expect(wrapper.emitted("stop")).toHaveLength(1);

    await wrapper.setProps({ stopping: true });
    const stoppingButton = wrapper.find("[data-stop-turn]");
    expect(stoppingButton.attributes("disabled")).toBeDefined();
    expect(stoppingButton.text()).toContain("停止中");
    await stoppingButton.trigger("click");
    expect(wrapper.emitted("stop")).toHaveLength(1);
  });
});

describe("对话发送与流式显示", () => {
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

  it("新会话发送后流式更新文本，turn_start 替换地址且不重载历史，完成后刷新会话", async () => {
    let newSessionCreated = false;
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": () =>
        jsonResponse({
          sessions: newSessionCreated
            ? [
                {
                  id: "new-session",
                  name: "新会话",
                  createdAt: "2026-12-16T10:00:00",
                  running: false,
                  agent: demoAgent,
                },
                ...sessions,
              ]
            : sessions,
        }),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat?new=1");
    const initialSessionsCalls = countCalls(
      fetchMock,
      "/api/chat/sessions",
    );

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("你好");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([input]) => String(input) === "/api/agents/demo/chat/messages",
    );
    expect(postCall).toBeDefined();
    const init = postCall![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect(JSON.parse(String(init.body))).toEqual({ message: "你好" });
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    expect(textarea.attributes("disabled")).toBeDefined();
    expect(
      wrapper.find("[data-send-message]").attributes("disabled"),
    ).toBeDefined();
    expect(wrapper.findAll(".chat-row")).toHaveLength(0);

    newSessionCreated = true;
    stream!.enqueue({
      type: "turn_start",
      runId: "r1",
      sessionId: "new-session",
      userItem: {
        type: "user_message",
        id: "r1:user",
        text: "你好",
        createdAt: "2026-12-16T10:00:00",
      },
    });
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe(
      "/agents/demo/chat/new-session",
    );
    expect(wrapper.text()).toContain("你好");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/new-session/messages"),
    ).toBe(0);
    expect(wrapper.find(".chat-state.is-error").exists()).toBe(false);
    expect(
      wrapper.find('[data-session-id="new-session"]').exists(),
    ).toBe(true);

    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-new", text: "" },
    });
    stream!.enqueue({ type: "item_delta", itemId: "a-new", delta: "你" });
    await flushPromises();
    expect(wrapper.find('[data-item-type="assistant_message"]').text()).toBe(
      "你",
    );

    stream!.enqueue({ type: "item_delta", itemId: "a-new", delta: "好" });
    stream!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a-new", text: "你好！" },
    });
    await flushPromises();
    expect(wrapper.find('[data-item-type="assistant_message"]').text()).toBe(
      "你好！",
    );

    const beforeEndCalls = countCalls(
      fetchMock,
      "/api/chat/sessions",
    );
    stream!.enqueue({
      type: "turn_end",
      runId: "r1",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find(".chat-composer textarea").attributes("disabled")).toBeUndefined();
    expect(
      countCalls(fetchMock, "/api/chat/sessions"),
    ).toBeGreaterThan(beforeEndCalls);
    expect(
      countCalls(fetchMock, "/api/chat/sessions"),
    ).toBeGreaterThan(initialSessionsCalls);
    const rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "assistant_message",
    ]);
    expect(rows[0]!.text()).toBe("你好");
    expect(rows[1]!.text()).toBe("你好！");
  });

  it("已有会话发送携带 sessionId，流中错误事件显示为错误项", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");
    const historyCallsBefore = countCalls(
      fetchMock,
      "/api/agents/demo/chat/sessions/s1/messages",
    );

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("继续问");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([input]) => String(input) === "/api/agents/demo/chat/messages",
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      sessionId: "s1",
      message: "继续问",
    });
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );

    stream!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "继续问",
        createdAt: "2026-12-16T10:01:00",
      },
    });
    stream!.enqueue({
      type: "error",
      item: {
        type: "error",
        id: "r2:error:0",
        message: "模型调用失败。",
        code: "MODEL_ERROR",
      },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r2",
      status: "failed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s1");
    expect(wrapper.text()).toContain("继续问");
    const errorRow = wrapper.find('[data-item-type="error"]');
    expect(errorRow.exists()).toBe(true);
    expect(errorRow.find(".error-title").text()).toBe("本回合运行失败");
    expect(errorRow.find(".error-message").text()).toBe("模型调用失败。");
    expect(errorRow.find(".error-code").text()).toBe("MODEL_ERROR");
    expect(errorRow.find("[data-retry-error]").exists()).toBe(true);
    expect(errorRow.find("[data-retry-error]").attributes("disabled")).toBeUndefined();
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(historyCallsBefore);
    const rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "error",
    ]);
  });

  it("失败保留部分输出并在末尾显示错误卡片，重试以同一消息开启新回合并恢复状态", async () => {
    const streams: Array<ReturnType<typeof sseResponse>> = [];
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        const stream = sseResponse();
        streams.push(stream);
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("继续问");
    await wrapper.find("[data-send-message]").trigger("click");
    await flushPromises();
    expect(streams).toHaveLength(1);

    streams[0]!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "继续问",
        createdAt: "2026-12-16T10:01:00",
      },
    });
    streams[0]!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-partial", text: "" },
    });
    streams[0]!.enqueue({
      type: "item_delta",
      itemId: "a-partial",
      delta: "部分回答",
    });
    streams[0]!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a-partial", text: "部分回答" },
    });
    streams[0]!.enqueue({
      type: "error",
      item: {
        type: "error",
        id: "r2:error:0",
        message: "模型调用失败：请求超时。",
        code: "MODEL_ERROR",
      },
    });
    streams[0]!.enqueue({
      type: "turn_end",
      runId: "r2",
      status: "failed",
    });
    streams[0]!.close();
    await flushPromises();
    await nextTick();

    let rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "assistant_message",
      "error",
    ]);
    expect(rows[3]!.text()).toBe("部分回答");
    expect(rows[4]!.find(".error-title").text()).toBe("本回合运行失败");
    expect(rows[4]!.find(".error-message").text()).toBe(
      "模型调用失败：请求超时。",
    );
    expect(rows[4]!.find(".error-code").text()).toBe("MODEL_ERROR");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    // 失败后不自动重试。
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);

    let retryButton = wrapper.find("[data-retry-error]");
    expect(retryButton.attributes("disabled")).toBeUndefined();
    await retryButton.trigger("click");
    await flushPromises();

    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(2);
    expect(streams).toHaveLength(2);
    const postCalls = fetchMock.mock.calls.filter(
      ([input]) => String(input) === "/api/agents/demo/chat/messages",
    );
    const retryBody = JSON.parse(
      String((postCalls[1]![1] as RequestInit).body),
    );
    expect(retryBody).toEqual({ sessionId: "s1", message: "继续问" });
    expect(Object.keys(retryBody).sort()).toEqual(["message", "sessionId"]);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();
    retryButton = wrapper.find("[data-retry-error]");
    expect(retryButton.attributes("disabled")).toBeDefined();
    // 重试运行期间再次触发不会重复创建回合。
    await retryButton.trigger("click");
    await flushPromises();
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(2);

    streams[1]!.enqueue({
      type: "turn_start",
      runId: "r3",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r3:user",
        text: "继续问",
        createdAt: "2026-12-16T10:02:00",
      },
    });
    streams[1]!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-success", text: "" },
    });
    streams[1]!.enqueue({
      type: "item_delta",
      itemId: "a-success",
      delta: "成功回答",
    });
    streams[1]!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a-success", text: "成功回答" },
    });
    streams[1]!.enqueue({
      type: "turn_end",
      runId: "r3",
      status: "completed",
    });
    streams[1]!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(2);
    rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "assistant_message",
      "error",
      "user_message",
      "assistant_message",
    ]);
    expect(wrapper.text()).toContain("部分回答");
    expect(wrapper.text()).toContain("成功回答");
    expect(wrapper.find("[data-retry-error]").attributes("disabled")).toBeUndefined();
  });

  it("发送前普通 JSON 失败也可以按同一消息重试并重新进入运行状态", async () => {
    let attempts = 0;
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            {
              error: {
                code: "CHAT_TURN_START_FAILED",
                message: "准备失败：模型凭据缺失。",
              },
            },
            500,
          );
        }
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("准备重试");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();
    await nextTick();

    const errorRow = wrapper.find('[data-item-type="error"]');
    expect(errorRow.find(".error-title").text()).toBe("本回合运行失败");
    expect(errorRow.find(".error-message").text()).toContain(
      "准备失败：模型凭据缺失。",
    );
    expect(errorRow.find(".error-code").text()).toBe("CHAT_TURN_START_FAILED");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);

    await wrapper.find("[data-retry-error]").trigger("click");
    await flushPromises();
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(2);
    const postCalls = fetchMock.mock.calls.filter(
      ([input]) => String(input) === "/api/agents/demo/chat/messages",
    );
    expect(JSON.parse(String((postCalls[1]![1] as RequestInit).body))).toEqual({
      sessionId: "s1",
      message: "准备重试",
    });
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );

    stream!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "准备重试",
        createdAt: "2026-12-16T10:03:00",
      },
    });
    stream!.enqueue({ type: "turn_end", runId: "r2", status: "completed" });
    stream!.close();
    await flushPromises();
    await nextTick();
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
  });

  it("重新加载会话历史后不保留之前页面的错误项和重试入口", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("失败一次");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "失败一次",
        createdAt: "2026-12-16T10:04:00",
      },
    });
    stream!.enqueue({
      type: "error",
      item: {
        type: "error",
        id: "r2:error:0",
        message: "模型调用失败。",
        code: "MODEL_ERROR",
      },
    });
    stream!.enqueue({ type: "turn_end", runId: "r2", status: "failed" });
    stream!.close();
    await flushPromises();
    expect(wrapper.find('[data-item-type="error"]').exists()).toBe(true);

    await router.push("/agents/demo/chat/s2");
    await flushPromises();
    expect(wrapper.find('[data-item-type="error"]').exists()).toBe(false);
    await router.push("/agents/demo/chat/s1");
    await flushPromises();
    expect(wrapper.find('[data-item-type="error"]').exists()).toBe(false);
    expect(wrapper.find("[data-retry-error]").exists()).toBe(false);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);
  });

  it("流式发送中切换会话后，原会话事件不会写入当前会话", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");
    const s1HistoryCalls = countCalls(
      fetchMock,
      "/api/agents/demo/chat/sessions/s1/messages",
    );

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("继续问");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    await router.push("/agents/demo/chat/s2");
    await flushPromises();
    expect(wrapper.text()).toContain("第二个会话的回答");

    stream!.enqueue({
      type: "turn_start",
      runId: "r2",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r2:user",
        text: "继续问",
        createdAt: "2026-12-16T10:01:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-stream", text: "" },
    });
    stream!.enqueue({ type: "item_delta", itemId: "a-stream", delta: "串台" });
    stream!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a-stream", text: "串台内容" },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r2",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s2");
    expect(wrapper.text()).toContain("第二个会话的回答");
    expect(wrapper.text()).not.toContain("串台");
    expect(wrapper.text()).not.toContain("继续问");
    expect(wrapper.findAll(".chat-row[data-item-type]")).toHaveLength(1);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find(".chat-composer textarea").attributes("disabled")).toBeUndefined();
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(s1HistoryCalls);
  });

  it("发送前普通 JSON 错误显示为错误项并恢复输入状态", async () => {
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () =>
        jsonResponse(
          {
            error: {
              code: "SESSION_BUSY",
              message: "当前会话已有运行中的回合。",
            },
          },
          409,
        ),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("再发一次");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-item-type="error"]').text()).toContain(
      "当前会话已有运行中的回合。",
    );
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find(".chat-composer textarea").attributes("disabled")).toBeUndefined();
    expect(router.currentRoute.value.path).toBe("/agents/demo/chat/s1");
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(1);
    // 原有历史保留并追加错误项。
    expect(wrapper.findAll(".chat-row[data-item-type]")).toHaveLength(3);
  });

  it("运行中点击停止调用取消接口，保留部分输出并恢复输入", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    let resolveCancel!: (response: Response) => void;
    const cancelGate = new Promise<Response>((resolve) => {
      resolveCancel = resolve;
    });
    const cancelUrl = "/api/agents/demo/chat/sessions/s1/cancel";
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
      [cancelUrl]: () => cancelGate,
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const historyCallsBefore = countCalls(
      fetchMock,
      "/api/agents/demo/chat/sessions/s1/messages",
    );

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("讲个长故事");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r-stop",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r-stop:user",
        text: "讲个长故事",
        createdAt: "2026-12-16T10:03:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-stop", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "a-stop",
      delta: "已经输出的部分",
    });
    await flushPromises();

    expect(wrapper.text()).toContain("已经输出的部分");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    const stopButton = wrapper.find("[data-stop-turn]");
    expect(stopButton.exists()).toBe(true);
    expect(stopButton.text()).toBe("停止");

    await stopButton.trigger("click");
    await flushPromises();
    const cancelCall = fetchMock.mock.calls.find(
      ([input]) => String(input) === cancelUrl,
    );
    expect(cancelCall).toBeDefined();
    const cancelInit = cancelCall![1] as RequestInit;
    expect(cancelInit.method).toBe("POST");
    expect(new Headers(cancelInit.headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect(wrapper.find("[data-stop-turn]").attributes("disabled")).toBeDefined();
    expect(wrapper.find("[data-stop-turn]").text()).toContain("停止中");
    await wrapper.find("[data-stop-turn]").trigger("click");
    await flushPromises();
    expect(countCalls(fetchMock, cancelUrl)).toBe(1);

    resolveCancel(jsonResponse({ cancelled: true }));
    await flushPromises();
    expect(wrapper.find("[data-stop-turn]").attributes("disabled")).toBeDefined();
    expect(wrapper.find("[data-stop-turn]").text()).toContain("停止中");
    stream!.enqueue({
      type: "item_end",
      item: {
        type: "assistant_message",
        id: "a-stop",
        text: "已经输出的部分",
      },
    });
    stream!.enqueue({
      type: "turn_end",
      runId: "r-stop",
      status: "cancelled",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    const assistantRows = wrapper.findAll(
      '[data-item-type="assistant_message"]',
    );
    expect(assistantRows.at(-1)!.text()).toBe("已经输出的部分");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find(".chat-composer textarea").attributes("disabled")).toBeUndefined();
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(historyCallsBefore);
  });

  it("新会话在收到会话 id 前点击停止，会在 turn_start 后立即取消", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const cancelUrl = "/api/agents/demo/chat/sessions/new-session/cancel";
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
      [cancelUrl]: jsonResponse({ cancelled: true }),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat?new=1");

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("新会话");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    const stopButton = wrapper.find("[data-stop-turn]");
    expect(stopButton.exists()).toBe(true);
    expect(stopButton.attributes("disabled")).toBeUndefined();
    await stopButton.trigger("click");
    await flushPromises();
    expect(countCalls(fetchMock, cancelUrl)).toBe(0);
    expect(wrapper.find("[data-stop-turn]").attributes("disabled")).toBeDefined();
    expect(wrapper.find("[data-stop-turn]").text()).toContain("停止中");

    stream!.enqueue({
      type: "turn_start",
      runId: "r-new-stop",
      sessionId: "new-session",
      userItem: {
        type: "user_message",
        id: "r-new-stop:user",
        text: "新会话",
        createdAt: "2026-12-16T10:04:00",
      },
    });
    await flushPromises();
    await nextTick();

    expect(router.currentRoute.value.path).toBe(
      "/agents/demo/chat/new-session",
    );
    const cancelCall = fetchMock.mock.calls.find(
      ([input]) => String(input) === cancelUrl,
    );
    expect(cancelCall).toBeDefined();
    expect((cancelCall![1] as RequestInit).method).toBe("POST");
    expect(countCalls(fetchMock, cancelUrl)).toBe(1);

    stream!.enqueue({
      type: "turn_end",
      runId: "r-new-stop",
      status: "cancelled",
    });
    stream!.close();
    await flushPromises();
    await nextTick();

    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find(".chat-composer textarea").attributes("disabled")).toBeUndefined();
  });

  it("取消接口失败时显示错误并允许重新停止", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const cancelUrl = "/api/agents/demo/chat/sessions/s1/cancel";
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
      [cancelUrl]: jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "无法停止当前回合。",
          },
        },
        500,
      ),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("开始");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    await wrapper.find("[data-stop-turn]").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-item-type="error"]').text()).toContain(
      "无法停止当前回合。",
    );
    expect(wrapper.find("[data-stop-turn]").attributes("disabled")).toBeUndefined();
    expect(wrapper.find("[data-stop-turn]").text()).toBe("停止");

    stream!.enqueue({
      type: "turn_end",
      runId: "r-stop-error",
      status: "cancelled",
    });
    stream!.close();
    await flushPromises();
    await nextTick();
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
  });

  it("流式显示思考和工具过程组，摘要展示活跃项并保持手动展开", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("开始");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r3",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r3:user",
        text: "开始",
        createdAt: "2026-12-16T10:02:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "thinking", id: "t-live", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "t-live",
      delta: "先分析",
    });
    await flushPromises();

    let thinkingGroup = wrapper.find(".chat-row-process-group");
    expect(thinkingGroup.exists()).toBe(true);
    expect(thinkingGroup.attributes("data-item-type")).toBe("process_group");
    let thinkingSummary = thinkingGroup.find("button.process-group-summary");
    expect(thinkingSummary.attributes("aria-expanded")).toBe("false");
    expect(thinkingSummary.attributes("aria-label")).toContain("展开过程组");
    expect(thinkingSummary.attributes("aria-label")).toContain("正在思考…");
    expect(thinkingSummary.text()).toContain("过程");
    expect(thinkingSummary.text()).toContain("思考 ×1");
    expect(thinkingSummary.find(".process-group-active-text").text()).toBe(
      "正在思考…",
    );
    expect(thinkingSummary.find(".spinner").exists()).toBe(true);
    // 运行中默认折叠，不自动展开明细。
    expect(thinkingGroup.find(".process-item").exists()).toBe(false);

    await thinkingSummary.trigger("click");
    expect(thinkingSummary.attributes("aria-expanded")).toBe("true");
    expect(thinkingSummary.attributes("aria-label")).toContain("收起过程组");
    expect(thinkingSummary.attributes("title")).toBe("收起过程明细");
    const thinkingDetails = thinkingGroup.find("details.process-item");
    expect(thinkingDetails.exists()).toBe(true);
    expect((thinkingDetails.element as HTMLDetailsElement).open).toBe(false);
    expect(thinkingDetails.find(".process-body").text()).toContain("先分析");

    stream!.enqueue({
      type: "item_end",
      item: { type: "thinking", id: "t-live", text: "先分析完成" },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-live", text: "" },
    });
    stream!.enqueue({ type: "item_delta", itemId: "a-live", delta: "回答" });
    stream!.enqueue({
      type: "item_end",
      item: { type: "assistant_message", id: "a-live", text: "回答完成" },
    });
    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tool-live",
        name: "bash",
        status: "running",
        input: '{"command":"ls"}',
        startedAt: "2026-12-16T10:02:01.000Z",
      },
    });
    await flushPromises();

    const groups = wrapper.findAll(".chat-row-process-group");
    expect(groups).toHaveLength(2);
    thinkingGroup = groups[0]!;
    const toolGroup = groups[1]!;
    // 手动展开的思考组在流式新增过程项与后续分组后保持展开。
    expect(thinkingGroup.find("button.process-group-summary").attributes("aria-expanded")).toBe(
      "true",
    );

    let toolSummary = toolGroup.find("button.process-group-summary");
    expect(toolSummary.attributes("aria-expanded")).toBe("false");
    expect(toolSummary.text()).toContain("工具 ×1");
    expect(toolSummary.find(".process-group-active-text").text()).toBe(
      "bash · ls 运行中",
    );
    expect(toolSummary.find(".spinner").exists()).toBe(true);
    expect(toolGroup.find(".process-item").exists()).toBe(false);

    await toolSummary.trigger("click");
    let toolDetails = toolGroup.find("details.process-item");
    expect(toolDetails.attributes("data-tool-status")).toBe("running");
    expect(toolDetails.find(".process-name").text()).toBe("bash");
    expect(toolDetails.find(".process-meta").text()).toContain("ls");
    expect(toolDetails.find("[data-tool-output]").exists()).toBe(false);
    expect((toolDetails.element as HTMLDetailsElement).open).toBe(false);

    stream!.enqueue({
      type: "item_end",
      item: {
        type: "tool_call",
        id: "tool-live",
        name: "bash",
        status: "completed",
        input: '{"command":"ls"}',
        output: "a.txt\nb.txt",
        startedAt: "2026-12-16T10:02:01.000Z",
        endedAt: "2026-12-16T10:02:01.400Z",
      },
    });
    await flushPromises();

    const updatedGroups = wrapper.findAll(".chat-row-process-group");
    const updatedToolGroup = updatedGroups[1]!;
    toolSummary = updatedToolGroup.find("button.process-group-summary");
    expect(toolSummary.find(".process-group-active").exists()).toBe(false);
    expect(toolSummary.find(".spinner").exists()).toBe(false);
    expect(toolSummary.find(".process-group-stats").text()).toContain("0.4s");
    toolDetails = updatedToolGroup.find("details.process-item");
    expect(toolDetails.attributes("data-tool-status")).toBe("completed");
    expect(toolDetails.find(".process-status").text()).toContain("完成");
    expect(toolDetails.find(".process-status").text()).toContain("0.4s");
    await toolDetails.find("summary").trigger("click");
    expect(toolDetails.find("[data-tool-input]").text()).toBe('{"command":"ls"}');
    expect(toolDetails.find("[data-tool-output]").text()).toBe("a.txt\nb.txt");

    thinkingGroup = updatedGroups[0]!;
    expect(thinkingGroup.find(".process-body").text()).toBe("先分析完成");
    expect(
      wrapper
        .findAll(".chat-row[data-item-type]")
        .map((row) => row.attributes("data-item-type")),
    ).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "process_group",
      "assistant_message",
      "process_group",
    ]);

    stream!.enqueue({
      type: "turn_end",
      runId: "r3",
      status: "completed",
    });
    stream!.close();
    await flushPromises();
    await nextTick();
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);
  });
});

describe("加载更早历史", () => {
  const earlierItems = [
    {
      type: "user_message",
      id: "u0",
      text: "更早的问题",
      createdAt: "2026-12-14T07:00:00",
    },
    {
      type: "assistant_message",
      id: "a0",
      text: "更早的回答",
      createdAt: "2026-12-14T07:00:01",
    },
  ];

  it("首次加载最近一页，点击加载更早后插入到前面、去重并保持滚动位置", async () => {
    let releaseEarlier!: (response: Response) => void;
    const pendingEarlier = new Promise<Response>((resolve) => {
      releaseEarlier = resolve;
    });
    const urls: string[] = [];
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      "/api/agents/demo/chat/sessions/s1/messages": (url) => {
        urls.push(url);
        if (url.includes("before=cursor-1")) return pendingEarlier;
        return jsonResponse({
          items: historyItems,
          nextCursor: "cursor-1",
          running: false,
        });
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    expect(urls).toEqual([
      "/api/agents/demo/chat/sessions/s1/messages",
    ]);
    expect(wrapper.find("[data-load-earlier]").text()).toBe("加载更早");

    const scroller = wrapper.find(".chat-messages").element as HTMLElement;
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      get: () => wrapper.findAll(".chat-row").length * 100,
    });
    scroller.scrollTop = 120;

    await wrapper.find("[data-load-earlier]").trigger("click");
    await nextTick();

    expect(wrapper.find("[data-earlier-loading]").text()).toContain(
      "正在加载更早历史",
    );
    expect(wrapper.findAll(".chat-row")).toHaveLength(2);
    expect(scroller.scrollTop).toBe(120);

    // 加载中再次滚动或点击不会重复请求。
    scroller.scrollTop = 0;
    await wrapper.find(".chat-messages").trigger("scroll");
    await flushPromises();
    expect(urls).toHaveLength(2);
    scroller.scrollTop = 120;

    releaseEarlier(
      jsonResponse({
        items: [
          ...earlierItems,
          {
            ...historyItems[0],
            text: "重复项不应出现",
          },
        ],
        nextCursor: "cursor-2",
        running: false,
      }),
    );
    await flushPromises();
    await nextTick();

    const rows = wrapper.findAll(".chat-row");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.text()).toContain("更早的问题");
    expect(rows[1]!.text()).toContain("更早的回答");
    expect(rows[2]!.text()).toContain("请解释");
    expect(rows[3]!.text()).toContain("这是");
    expect(wrapper.text()).not.toContain("重复项不应出现");
    expect(wrapper.find("[data-earlier-loading]").exists()).toBe(false);
    expect(wrapper.find("[data-load-earlier]").exists()).toBe(true);
    expect(scroller.scrollTop).toBe(320);
  });

  it("向上滚动触发加载，失败显示原因并重试，不丢弃已有内容", async () => {
    let mode: "error" | "success" = "error";
    let requests = 0;
    const urls: string[] = [];
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      "/api/agents/demo/chat/sessions/s1/messages": (url) => {
        urls.push(url);
        if (!url.includes("before=cursor-1")) {
          return jsonResponse({
            items: historyItems,
            nextCursor: "cursor-1",
            running: false,
          });
        }
        requests += 1;
        if (mode === "error") {
          return jsonResponse(
            {
              error: {
                code: "READ_CHAT_HISTORY_FAILED",
                message: "更早历史读取失败。",
                hint: "稍后重试。",
              },
            },
            500,
          );
        }
        return jsonResponse({
          items: earlierItems,
          running: false,
        });
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const scroller = wrapper.find(".chat-messages");
    const scrollerElement = scroller.element as HTMLElement;
    // 仅移动到顶部阈值内但并非向上滚动时不触发。
    scrollerElement.scrollTop = 200;
    await scroller.trigger("scroll");
    await flushPromises();
    expect(requests).toBe(0);

    scrollerElement.scrollTop = 0;
    await scroller.trigger("scroll");
    await flushPromises();

    expect(requests).toBe(1);
    expect(wrapper.findAll(".chat-row")).toHaveLength(2);
    const error = wrapper.find("[data-earlier-error]");
    expect(error.text()).toContain("更早历史读取失败。");
    expect(error.find("[data-retry-earlier]").exists()).toBe(true);

    // 再次滚动不会在错误状态下重复请求。
    scrollerElement.scrollTop = 200;
    await scroller.trigger("scroll");
    scrollerElement.scrollTop = 0;
    await scroller.trigger("scroll");
    await flushPromises();
    expect(requests).toBe(1);

    mode = "success";
    await wrapper.find("[data-retry-earlier]").trigger("click");
    await flushPromises();
    expect(requests).toBe(2);
    expect(urls.at(-1)).toBe(
      "/api/agents/demo/chat/sessions/s1/messages?before=cursor-1",
    );
    expect(wrapper.findAll(".chat-row")).toHaveLength(4);
    expect(wrapper.find("[data-earlier-error]").exists()).toBe(false);
    expect(wrapper.find("[data-load-earlier]").exists()).toBe(false);
  });

  it("切换会话后忽略仍在进行的更早历史响应", async () => {
    let releaseEarlier!: (response: Response) => void;
    const pendingEarlier = new Promise<Response>((resolve) => {
      releaseEarlier = resolve;
    });
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      "/api/agents/demo/chat/sessions/s1/messages": (url) => {
        if (url.includes("before=cursor-1")) return pendingEarlier;
        return jsonResponse({
          items: historyItems,
          nextCursor: "cursor-1",
          running: false,
        });
      },
      "/api/agents/demo/chat/sessions/s2/messages": jsonResponse({
        items: [
          {
            type: "assistant_message",
            id: "a2",
            text: "第二个会话的回答",
          },
        ],
        running: false,
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    await wrapper.find("[data-load-earlier]").trigger("click");
    await wrapper.find('[data-session-id="s2"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("第二个会话的回答");

    releaseEarlier(
      jsonResponse({
        items: earlierItems,
        running: false,
      }),
    );
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain("第二个会话的回答");
    expect(wrapper.text()).not.toContain("更早的问题");
    expect(wrapper.findAll(".chat-row")).toHaveLength(1);
    expect(wrapper.find("[data-earlier-loading]").exists()).toBe(false);
  });

  it("没有更早内容时不显示加载更早，滚动也不请求", async () => {
    const fetchMock = mockFetch(standardHandlers());
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    expect(wrapper.find("[data-load-earlier]").exists()).toBe(false);
    await wrapper.find(".chat-messages").trigger("scroll");
    await flushPromises();

    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(1);
  });
});

describe("过程条目展示", () => {
  const longOutput = Array.from(
    { length: 200 },
    (_, index) => `输出行 ${index}`,
  ).join("\n");

  it("默认展开含失败的过程组，摘要展示失败与统计，展开项显示思考或输入输出", async () => {
    const readInput = JSON.stringify({ path: "src/a.ts" }, null, 2);
    const processItems = [
      {
        type: "user_message",
        id: "u1",
        text: "检查项目",
        createdAt: "2026-12-16T02:03:04.000Z",
      },
      {
        type: "thinking",
        id: "t1",
        text: "完整的思考内容",
      },
      {
        type: "tool_call",
        id: "tc1",
        name: "read",
        status: "completed",
        input: readInput,
        output: `${longOutput}\n[图片]`,
        startedAt: "2026-12-16T02:03:04.000Z",
        endedAt: "2026-12-16T02:03:04.400Z",
      },
      {
        type: "tool_call",
        id: "tc2",
        name: "bash",
        status: "failed",
        input: '{"command":"false"}',
        output: "命令失败：退出码 1",
        startedAt: "2026-12-16T02:03:05.000Z",
        endedAt: "2026-12-16T02:03:06.000Z",
      },
      {
        type: "tool_call",
        id: "tc3",
        name: "bash",
        status: "running",
        input: '{"command":"sleep 10"}',
        startedAt: "2026-12-16T02:03:07.000Z",
      },
      {
        type: "assistant_message",
        id: "a1",
        text: "检查完成",
      },
    ];
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items: processItems,
        running: false,
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    expect(
      wrapper
        .findAll(".chat-row[data-item-type]")
        .map((row) => row.attributes("data-item-type")),
    ).toEqual(["user_message", "process_group", "assistant_message"]);

    const group = wrapper.find(".chat-row-process-group");
    const summary = group.find("button.process-group-summary");
    expect(summary.element.tagName).toBe("BUTTON");
    expect(summary.attributes("aria-expanded")).toBe("true");
    expect(summary.attributes("aria-label")).toContain("收起过程组");
    expect(summary.attributes("aria-label")).toContain("思考 ×1");
    expect(summary.attributes("aria-label")).toContain("工具 ×3");
    expect(summary.attributes("aria-label")).toContain("1 项失败");
    expect(summary.attributes("title")).toBe("收起过程明细");
    expect(summary.text()).toContain("过程");
    expect(summary.find(".process-group-stats").text()).toContain("思考 ×1");
    expect(summary.find(".process-group-stats").text()).toContain("工具 ×3");
    expect(summary.find(".process-group-failure").text()).toContain(
      "1 项失败",
    );
    expect(summary.find(".process-group-failure .icon").exists()).toBe(true);
    // 存在运行中工具时省略总耗时；非运行中会话不产生活跃项。
    expect(summary.find(".process-group-stats").text()).not.toContain("s");
    expect(summary.find(".process-group-active").exists()).toBe(false);
    expect(summary.find(".spinner").exists()).toBe(false);

    const details = group.findAll("details.process-item");
    expect(details).toHaveLength(4);
    for (const item of details) {
      expect((item.element as HTMLDetailsElement).open).toBe(false);
    }

    const thinkingDetails = group.find(
      'details.process-item[data-process-item="t1"]',
    );
    expect(thinkingDetails.find(".process-chevron").exists()).toBe(true);
    expect(thinkingDetails.find(".process-kind").exists()).toBe(true);
    expect(thinkingDetails.find(".process-name").text()).toBe("思考");
    expect(thinkingDetails.find(".process-meta").text()).toContain("思考过程");
    await thinkingDetails.find("summary").trigger("click");
    expect((thinkingDetails.element as HTMLDetailsElement).open).toBe(true);
    expect(thinkingDetails.find(".thinking-body").text()).toBe("完整的思考内容");

    const completed = group.find(
      'details.process-item[data-process-item="tc1"]',
    );
    expect(completed.attributes("data-tool-status")).toBe("completed");
    expect(completed.find(".process-name").text()).toBe("read");
    expect(completed.find(".process-meta").text()).toContain("src/a.ts");
    expect(completed.find(".process-status").classes()).toEqual(
      expect.arrayContaining(["is-done"]),
    );
    expect(completed.find(".process-status").text()).toContain("完成");
    expect(completed.find(".process-status").text()).toContain("0.4s");
    await completed.find("summary").trigger("click");
    expect(completed.find("[data-tool-input]").text()).toBe(readInput);
    expect(completed.find("[data-tool-output]").text()).toBe(
      `${longOutput}\n[图片]`,
    );
    expect(completed.find("[data-tool-output]").text()).toContain("输出行 199");
    expect(completed.find("[data-tool-output]").text()).toContain("[图片]");

    const failed = group.find(
      'details.process-item[data-process-item="tc2"]',
    );
    expect(failed.attributes("data-tool-status")).toBe("failed");
    expect(failed.classes()).toContain("is-failed");
    expect(failed.find(".process-status").classes()).toEqual(
      expect.arrayContaining(["is-failed"]),
    );
    expect(failed.find(".process-status").text()).toContain("失败");
    expect(failed.find(".process-status").text()).toContain("1.0s");
    await failed.find("summary").trigger("click");
    expect(failed.findAll(".io-label").map((label) => label.text())).toEqual([
      "输入",
      "错误",
    ]);
    expect(failed.find("[data-tool-output]").text()).toBe("命令失败：退出码 1");

    const running = group.find(
      'details.process-item[data-process-item="tc3"]',
    );
    expect(running.attributes("data-tool-status")).toBe("running");
    expect(running.find(".process-status").classes()).toEqual(
      expect.arrayContaining(["is-running"]),
    );
    expect(running.find(".process-status").text()).toContain("运行中");
    expect(running.find(".spinner").exists()).toBe(true);
    expect(running.find(".process-meta").text()).toContain("sleep 10");
    expect(running.find("[data-tool-output]").exists()).toBe(false);
  });
});

describe("过程组展示与状态", () => {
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
        controller.close();
      },
    };
  }

  it("连续过程项合并为一个摘要条，非过程项保持独立行并展示统计耗时", async () => {
    const items = [
      {
        type: "user_message",
        id: "u1",
        text: "检查",
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      { type: "thinking", id: "t1", text: "先思考" },
      {
        type: "tool_call",
        id: "tc1",
        name: "read",
        status: "completed",
        input: '{"path":"src/a.ts"}',
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.400Z",
      },
      {
        type: "tool_call",
        id: "tc2",
        name: "bash",
        status: "completed",
        input: '{"command":"ls"}',
        output: "a.ts",
        startedAt: "2026-12-16T10:00:01.000Z",
        endedAt: "2026-12-16T10:00:02.000Z",
      },
      {
        type: "assistant_message",
        id: "a1",
        text: "回答",
      },
      { type: "error", id: "e1", message: "模型调用失败。", code: "MODEL_ERROR" },
      {
        type: "tool_call",
        id: "tc3",
        name: "bash",
        status: "completed",
        startedAt: "2026-12-16T10:00:02.500Z",
        endedAt: "2026-12-16T10:00:03.000Z",
      },
    ];
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items,
        running: false,
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    const rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "process_group",
      "assistant_message",
      "error",
      "process_group",
    ]);
    expect(wrapper.findAll(".chat-row")).toHaveLength(5);

    const firstGroup = rows[1]!;
    const summary = firstGroup.find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("false");
    expect(summary.attributes("aria-label")).toBe(
      "展开过程组：过程，思考 ×1，工具 ×2，2.0s",
    );
    expect(summary.attributes("title")).toBe("展开过程明细");
    expect(summary.attributes("type")).toBe("button");
    expect(summary.find(".process-group-label").text()).toBe("过程");
    expect(summary.find(".process-group-sep").text()).toBe("·");
    expect(summary.find(".process-group-stats").text()).toBe(
      "思考 ×1 · 工具 ×2 · 2.0s",
    );
    const hintId = summary.attributes("aria-describedby");
    expect(hintId).toBe("process-group-hint-t1");
    expect(firstGroup.find(`#${hintId}`).text()).toBe("展开过程明细");
    (summary.element as HTMLButtonElement).focus();
    expect(document.activeElement).toBe(summary.element);
    expect(firstGroup.find(".process-item").exists()).toBe(false);

    await summary.trigger("click");
    expect(summary.attributes("aria-expanded")).toBe("true");
    expect(summary.attributes("aria-label")).toBe(
      "收起过程组：过程，思考 ×1，工具 ×2，2.0s",
    );
    expect(summary.attributes("title")).toBe("收起过程明细");
    expect(firstGroup.find(`#${hintId}`).text()).toBe("收起过程明细");
    const groupItems = firstGroup.findAll(".process-group-items details.process-item");
    expect(groupItems).toHaveLength(3);
    expect(groupItems.map((item) => item.attributes("data-process-item"))).toEqual([
      "t1",
      "tc1",
      "tc2",
    ]);
    expect(groupItems.map((item) => item.find(".process-name").text())).toEqual([
      "思考",
      "read",
      "bash",
    ]);
    for (const item of groupItems) {
      expect(item.find("summary").element.tagName).toBe("SUMMARY");
    }
    expect(firstGroup.find("img").exists()).toBe(false);

    const secondGroup = rows[4]!;
    expect(secondGroup.find("button.process-group-summary").attributes("aria-expanded")).toBe(
      "false",
    );
    expect(secondGroup.find(".process-group-stats").text()).toBe(
      "工具 ×1 · 0.5s",
    );
  });

  it("运行中摘要显示活跃工具或正在思考，且不自动展开明细", async () => {
    const runningToolItems = [
      {
        type: "user_message",
        id: "u1",
        text: "执行",
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      { type: "thinking", id: "t1", text: "准备命令" },
      {
        type: "tool_call",
        id: "tc1",
        name: "bash",
        status: "running",
        input: '{"command":"sleep 10"}',
        startedAt: "2026-12-16T10:00:01.000Z",
      },
    ];
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items: runningToolItems,
        running: true,
      }),
    });
    const first = await mountChat("/agents/demo/chat/s1");

    const toolGroup = first.wrapper.find(".chat-row-process-group");
    const toolSummary = toolGroup.find("button.process-group-summary");
    expect(toolSummary.attributes("aria-expanded")).toBe("false");
    expect(toolSummary.find(".process-group-stats").text()).toBe(
      "思考 ×1 · 工具 ×1",
    );
    expect(toolSummary.find(".process-group-active-text").text()).toBe(
      "bash · sleep 10 运行中",
    );
    expect(toolSummary.find(".spinner").exists()).toBe(true);
    expect(toolGroup.find(".process-item").exists()).toBe(false);

    const runningThinkingItems = [
      {
        type: "user_message",
        id: "u2",
        text: "分析",
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      {
        type: "tool_call",
        id: "tc2",
        name: "read",
        status: "completed",
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.400Z",
      },
      { type: "thinking", id: "t2", text: "继续分析" },
    ];
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items: runningThinkingItems,
        running: true,
      }),
    });
    const second = await mountChat("/agents/demo/chat/s1");
    const thinkingGroup = second.wrapper.find(".chat-row-process-group");
    const thinkingSummary = thinkingGroup.find("button.process-group-summary");
    expect(thinkingSummary.attributes("aria-expanded")).toBe("false");
    expect(thinkingSummary.find(".process-group-stats").text()).toBe(
      "思考 ×1 · 工具 ×1 · 0.4s",
    );
    expect(thinkingSummary.find(".process-group-active-text").text()).toBe(
      "正在思考…",
    );
    expect(thinkingSummary.find(".spinner").exists()).toBe(true);
    expect(thinkingGroup.find(".process-item").exists()).toBe(false);
  });

  it("手动展开的过程组在流式新增过程项重新分组后保持展开", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("开始");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r-manual",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r-manual:user",
        text: "开始",
        createdAt: "2026-12-16T10:02:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tc-live-1",
        name: "bash",
        status: "running",
        input: '{"command":"ls"}',
        startedAt: "2026-12-16T10:02:01.000Z",
      },
    });
    await flushPromises();

    const group = () => wrapper.find(".chat-row-process-group");
    let summary = group().find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("false");
    await summary.trigger("click");
    expect(summary.attributes("aria-expanded")).toBe("true");

    stream!.enqueue({
      type: "item_end",
      item: {
        type: "tool_call",
        id: "tc-live-1",
        name: "bash",
        status: "completed",
        input: '{"command":"ls"}',
        output: "a.txt",
        startedAt: "2026-12-16T10:02:01.000Z",
        endedAt: "2026-12-16T10:02:01.400Z",
      },
    });
    await flushPromises();
    expect(summary.attributes("aria-expanded")).toBe("true");

    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tc-live-2",
        name: "read",
        status: "running",
        input: '{"path":"b.txt"}',
        startedAt: "2026-12-16T10:02:02.000Z",
      },
    });
    await flushPromises();

    expect(wrapper.findAll(".chat-row-process-group")).toHaveLength(1);
    summary = group().find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("true");
    expect(summary.find(".process-group-stats").text()).toContain("工具 ×2");
    expect(summary.find(".process-group-active-text").text()).toBe(
      "read · b.txt 运行中",
    );
    const itemRows = group().findAll("details.process-item");
    expect(itemRows).toHaveLength(2);
    expect(itemRows.map((item) => item.attributes("data-process-item"))).toEqual([
      "tc-live-1",
      "tc-live-2",
    ]);
  });

  it("含失败过程组流式默认展开，手动折叠后新失败不会被强制重新展开", async () => {
    let stream: ReturnType<typeof sseResponse> | undefined;
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        stream = sseResponse();
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("运行工具");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r-fail",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r-fail:user",
        text: "运行工具",
        createdAt: "2026-12-16T10:03:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tc-fail-1",
        name: "bash",
        status: "running",
        input: '{"command":"false"}',
        startedAt: "2026-12-16T10:03:01.000Z",
      },
    });
    stream!.enqueue({
      type: "item_end",
      item: {
        type: "tool_call",
        id: "tc-fail-1",
        name: "bash",
        status: "failed",
        input: '{"command":"false"}',
        output: "退出码 1",
        startedAt: "2026-12-16T10:03:01.000Z",
        endedAt: "2026-12-16T10:03:01.200Z",
      },
    });
    await flushPromises();

    let group = wrapper.find(".chat-row-process-group");
    let summary = group.find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("true");
    expect(summary.find(".process-group-failure").text()).toContain("1 项失败");
    expect(group.find("details.process-item").exists()).toBe(true);

    await summary.trigger("click");
    expect(summary.attributes("aria-expanded")).toBe("false");
    expect(group.find(".process-item").exists()).toBe(false);

    stream!.enqueue({
      type: "item_start",
      item: {
        type: "tool_call",
        id: "tc-fail-2",
        name: "bash",
        status: "running",
        input: '{"command":"false"}',
        startedAt: "2026-12-16T10:03:02.000Z",
      },
    });
    await flushPromises();
    group = wrapper.find(".chat-row-process-group");
    summary = group.find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("false");
    expect(group.find(".process-item").exists()).toBe(false);

    stream!.enqueue({
      type: "item_end",
      item: {
        type: "tool_call",
        id: "tc-fail-2",
        name: "bash",
        status: "failed",
        input: '{"command":"false"}',
        output: "退出码 1",
        startedAt: "2026-12-16T10:03:02.000Z",
        endedAt: "2026-12-16T10:03:02.300Z",
      },
    });
    await flushPromises();
    group = wrapper.find(".chat-row-process-group");
    summary = group.find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("false");
    expect(summary.find(".process-group-failure").text()).toContain("2 项失败");
    expect(group.find(".process-item").exists()).toBe(false);
    expect(summary.find(".process-group-stats").text()).toContain("工具 ×2");
  });

  it("加载更早历史时跨分页边界合并过程组并更新统计，保留手动展开状态", async () => {
    const recentPage = [
      { type: "thinking", id: "t2", text: "当前页思考" },
      {
        type: "tool_call",
        id: "tc2",
        name: "bash",
        status: "completed",
        startedAt: "2026-12-16T10:00:01.000Z",
        endedAt: "2026-12-16T10:00:01.700Z",
      },
      { type: "assistant_message", id: "a1", text: "回答" },
    ];
    const earlierPage = [
      {
        type: "user_message",
        id: "u1",
        text: "更早问题",
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      { type: "thinking", id: "t1", text: "更早思考" },
      {
        type: "tool_call",
        id: "tc1",
        name: "read",
        status: "completed",
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.500Z",
      },
    ];
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": (url) => {
        if (url.includes("before=cursor-1")) {
          return jsonResponse({ items: earlierPage, running: false });
        }
        return jsonResponse({
          items: recentPage,
          nextCursor: "cursor-1",
          running: false,
        });
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    let group = wrapper.find(".chat-row-process-group");
    let summary = group.find("button.process-group-summary");
    expect(summary.attributes("aria-expanded")).toBe("false");
    expect(summary.find(".process-group-stats").text()).toBe(
      "思考 ×1 · 工具 ×1 · 0.7s",
    );
    await summary.trigger("click");
    expect(summary.attributes("aria-expanded")).toBe("true");

    await wrapper.find("[data-load-earlier]").trigger("click");
    await flushPromises();
    await nextTick();

    const rows = wrapper.findAll(".chat-row[data-item-type]");
    expect(rows.map((row) => row.attributes("data-item-type"))).toEqual([
      "user_message",
      "process_group",
      "assistant_message",
    ]);
    expect(wrapper.findAll(".chat-row-process-group")).toHaveLength(1);
    group = wrapper.find(".chat-row-process-group");
    summary = group.find("button.process-group-summary");
    expect(group.find(".process-group").attributes("data-process-group")).toBe(
      "t1",
    );
    expect(summary.attributes("aria-expanded")).toBe("true");
    expect(summary.find(".process-group-stats").text()).toBe(
      "思考 ×2 · 工具 ×2 · 1.7s",
    );
    const itemRows = group.findAll("details.process-item");
    expect(itemRows.map((item) => item.attributes("data-process-item"))).toEqual([
      "t1",
      "tc1",
      "t2",
      "tc2",
    ]);
  });
});

describe("运行中状态与断开恢复", () => {
  const encoder = new TextEncoder();

  function streamEvent(event: Record<string, unknown>): string {
    return `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
  }

  function controlledStream() {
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
      fail() {
        controller.error(new TypeError("network down"));
      },
      close() {
        try {
          controller.close();
        } catch {
          // 流已关闭。
        }
      },
    };
  }

  function usePollingTimers(): void {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  }

  it("重新打开运行中的会话显示运行状态、不连接事件流，轮询结束后重载历史并恢复输入", async () => {
    usePollingTimers();
    const partialItems = [
      {
        type: "user_message",
        id: "u-live",
        text: "继续写",
        createdAt: "2026-12-16T10:00:00",
      },
      {
        type: "assistant_message",
        id: "a-live",
        text: "已经保存的部分",
        createdAt: "2026-12-16T10:00:01",
      },
    ];
    const finalItems = [
      ...partialItems,
      {
        type: "assistant_message",
        id: "a-final",
        text: "完整回答",
        createdAt: "2026-12-16T10:01:00",
      },
    ];
    let running = true;
    const historyUrl = "/api/agents/demo/chat/sessions/s1/messages";
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({
        sessions: [
          { ...sessions[0]!, running: false },
          { ...sessions[1]!, running: false },
        ],
      }),
      [historyUrl]: () =>
        jsonResponse({
          items: running ? partialItems : finalItems,
          running,
        }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    expect(countCalls(fetchMock, historyUrl)).toBe(1);
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);
    expect(wrapper.find("[data-running-notice]").text()).toContain("运行中");
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();
    expect(
      wrapper.find("[data-send-message]").attributes("disabled"),
    ).toBeDefined();
    const stopButton = wrapper.find("[data-stop-turn]");
    expect(stopButton.exists()).toBe(true);
    expect(stopButton.attributes("disabled")).toBeUndefined();
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(true);
    expect(
      wrapper.find('[data-session-id="s2"] [data-session-running]').exists(),
    ).toBe(false);
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(0);
    expect(wrapper.text()).toContain("已经保存的部分");

    await vi.advanceTimersByTimeAsync(RUNNING_POLL_INTERVAL_MS);
    await flushPromises();
    expect(countCalls(fetchMock, historyUrl)).toBe(2);
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(true);

    running = false;
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_INTERVAL_MS);
    await flushPromises();
    expect(countCalls(fetchMock, historyUrl)).toBe(3);
    expect(wrapper.text()).toContain("完整回答");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(false);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(false);
  });

  it("重新打开运行中会话停止后按已保存历史展示并恢复输入", async () => {
    usePollingTimers();
    const partialItems = [
      {
        type: "user_message",
        id: "u-stop",
        text: "继续写",
        createdAt: "2026-12-16T10:00:00",
      },
    ];
    const finalItems = [
      ...partialItems,
      {
        type: "assistant_message",
        id: "a-stopped",
        text: "已停止的回答",
        createdAt: "2026-12-16T10:00:01",
      },
    ];
    let historyCalls = 0;
    const historyUrl = "/api/agents/demo/chat/sessions/s1/messages";
    const cancelUrl = "/api/agents/demo/chat/sessions/s1/cancel";
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({
        sessions: [
          { ...sessions[0]!, running: false },
          { ...sessions[1]!, running: true },
        ],
      }),
      [historyUrl]: () => {
        historyCalls += 1;
        return jsonResponse({
          items: historyCalls === 1 ? partialItems : finalItems,
          running: historyCalls === 1,
        });
      },
      [cancelUrl]: jsonResponse({ cancelled: true }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);

    await wrapper.find("[data-stop-turn]").trigger("click");
    await flushPromises();

    const cancelCall = fetchMock.mock.calls.find(
      ([input]) => String(input) === cancelUrl,
    );
    expect(cancelCall).toBeDefined();
    expect((cancelCall![1] as RequestInit).method).toBe("POST");
    expect(countCalls(fetchMock, cancelUrl)).toBe(1);
    expect(historyCalls).toBe(2);
    expect(wrapper.text()).toContain("已停止的回答");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(false);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(false);
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(0);
  });

  it("发送后事件流网络中断不取消回合，进入运行中并轮询至结束重载历史", async () => {
    usePollingTimers();
    const historyUrl = "/api/agents/demo/chat/sessions/s1/messages";
    const cancelUrl = "/api/agents/demo/chat/sessions/s1/cancel";
    let stream: ReturnType<typeof controlledStream> | undefined;
    const finalItems = [
      ...historyItems,
      {
        type: "user_message",
        id: "r-net:user",
        text: "继续",
        createdAt: "2026-12-16T10:05:00",
      },
      {
        type: "assistant_message",
        id: "a-net",
        text: "后台完成的回答",
        createdAt: "2026-12-16T10:05:05",
      },
    ];
    let phase: "idle" | "running" | "finished" = "idle";
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      [historyUrl]: () => {
        if (phase === "idle") {
          return jsonResponse({ items: historyItems, running: false });
        }
        if (phase === "running") {
          return jsonResponse({ items: [], running: true });
        }
        return jsonResponse({ items: finalItems, running: false });
      },
      "/api/agents/demo/chat/messages": () => {
        stream = controlledStream();
        return stream.response;
      },
      [cancelUrl]: jsonResponse({ cancelled: true }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("继续");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r-net",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r-net:user",
        text: "继续",
        createdAt: "2026-12-16T10:05:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-net", text: "" },
    });
    stream!.enqueue({
      type: "item_delta",
      itemId: "a-net",
      delta: "后台输",
    });
    await flushPromises();
    expect(wrapper.text()).toContain("后台输");

    phase = "running";
    stream!.fail();
    await flushPromises();

    expect(countCalls(fetchMock, cancelUrl)).toBe(0);
    expect(wrapper.find("[data-running-notice]").exists()).toBe(true);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "true",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeDefined();
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(true);
    expect(wrapper.text()).toContain("后台输");
    expect(wrapper.findAll('[data-item-type="error"]')).toHaveLength(0);
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(true);
    expect(countCalls(fetchMock, historyUrl)).toBe(2);

    phase = "finished";
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_INTERVAL_MS);
    await flushPromises();
    expect(countCalls(fetchMock, historyUrl)).toBe(3);
    expect(wrapper.text()).toContain("后台完成的回答");
    expect(wrapper.find("[data-running-notice]").exists()).toBe(false);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(false);
    expect(countCalls(fetchMock, cancelUrl)).toBe(0);
  });

  it("事件流中断且回合已结束时按历史展示保存内容，不标记错误也不自动重试", async () => {
    usePollingTimers();
    const historyUrl = "/api/agents/demo/chat/sessions/s1/messages";
    let stream: ReturnType<typeof controlledStream> | undefined;
    const savedItems = [
      ...historyItems,
      {
        type: "user_message",
        id: "r-eof:user",
        text: "你好",
        createdAt: "2026-12-16T10:06:00",
      },
      {
        type: "assistant_message",
        id: "a-eof",
        text: "已保存的回答",
        createdAt: "2026-12-16T10:06:05",
      },
    ];
    let calls = 0;
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      [historyUrl]: () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({ items: historyItems, running: false });
        }
        return jsonResponse({ items: savedItems, running: false });
      },
      "/api/agents/demo/chat/messages": () => {
        stream = controlledStream();
        return stream.response;
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("你好");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    stream!.enqueue({
      type: "turn_start",
      runId: "r-eof",
      sessionId: "s1",
      userItem: {
        type: "user_message",
        id: "r-eof:user",
        text: "你好",
        createdAt: "2026-12-16T10:06:00",
      },
    });
    stream!.enqueue({
      type: "item_start",
      item: { type: "assistant_message", id: "a-eof", text: "" },
    });
    stream!.enqueue({ type: "item_delta", itemId: "a-eof", delta: "半截" });
    await flushPromises();
    expect(wrapper.text()).toContain("半截");

    stream!.close();
    await flushPromises();

    expect(countCalls(fetchMock, historyUrl)).toBe(2);
    expect(wrapper.text()).toContain("已保存的回答");
    expect(wrapper.findAll('[data-item-type="error"]')).toHaveLength(0);
    expect(wrapper.find("[data-running-notice]").exists()).toBe(false);
    expect(wrapper.find("[data-stop-turn]").exists()).toBe(false);
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);

    await vi.advanceTimersByTimeAsync(RUNNING_POLL_INTERVAL_MS * 3);
    await flushPromises();
    expect(countCalls(fetchMock, historyUrl)).toBe(2);
  });

  it("发送请求阶段网络失败时显示错误并恢复空闲，不残留运行标记", async () => {
    usePollingTimers();
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/messages": () => {
        throw new Error("offline");
      },
      "/api/agents/demo/chat/sessions/s1/cancel": jsonResponse({
        cancelled: false,
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    const textarea = wrapper.find(".chat-composer textarea");
    await textarea.setValue("离线发送");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    expect(wrapper.find('[data-item-type="error"]').text()).toContain(
      "无法连接服务器",
    );
    expect(wrapper.find(".chat-page").attributes("data-chat-running")).toBe(
      "false",
    );
    expect(
      wrapper.find(".chat-composer textarea").attributes("disabled"),
    ).toBeUndefined();
    expect(wrapper.find("[data-running-notice]").exists()).toBe(false);
    expect(
      wrapper.find('[data-session-id="s1"] [data-session-running]').exists(),
    ).toBe(false);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/messages"),
    ).toBe(1);
    expect(
      countCalls(fetchMock, "/api/agents/demo/chat/sessions/s1/cancel"),
    ).toBe(0);
  });

  it("卸载对话页后停止运行状态轮询", async () => {
    usePollingTimers();
    const historyUrl = "/api/agents/demo/chat/sessions/s1/messages";
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions }),
      [historyUrl]: jsonResponse({ items: [], running: true }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    expect(countCalls(fetchMock, historyUrl)).toBe(1);

    wrappers.pop();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_INTERVAL_MS * 2);
    await flushPromises();
    expect(countCalls(fetchMock, historyUrl)).toBe(1);
  });
});

describe("会话分支界面", () => {
  const branchTree = {
    roots: [
      {
        entryId: "u1",
        kind: "user_message",
        text: "请解释 **加粗**",
        createdAt: "2026-12-15T09:30:00.000Z",
        isActive: true,
        isCurrent: false,
        children: [
          {
            entryId: "a1",
            kind: "assistant_message",
            text: "这是 **回答**",
            createdAt: "2026-12-15T09:30:01.000Z",
            isActive: true,
            isCurrent: true,
            children: [
              {
                entryId: "u2",
                kind: "user_message",
                text: "另一条分支消息",
                createdAt: "2026-12-15T09:31:00.000Z",
                isActive: false,
                isCurrent: false,
                children: [],
              },
            ],
          },
        ],
      },
    ],
    activeLeafId: "a1",
  };

  it("打开分支树、切换过程项、确认切换并刷新历史与输入框", async () => {
    const treeRequests: string[] = [];
    let navigateBody: unknown;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/tree": (url) => {
        treeRequests.push(url);
        return jsonResponse(branchTree);
      },
      "/api/agents/demo/chat/sessions/s1/tree/navigate": (_url, init) => {
        navigateBody = JSON.parse(String(init?.body));
        return jsonResponse({ editorText: "回到这条用户消息" });
      },
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");

    await wrapper.find("[data-branch-tree-toggle]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-branch-tree]").exists()).toBe(true);
    expect(treeRequests).toEqual([
      "/api/agents/demo/chat/sessions/s1/tree",
    ]);
    expect(wrapper.findAll("[data-branch-node]")).toHaveLength(3);
    expect(
      wrapper.find('[data-branch-node="a1"] .chat-branch-current').exists(),
    ).toBe(true);

    await wrapper.find("[data-branch-process-toggle]").setValue(true);
    await flushPromises();
    expect(treeRequests.at(-1)).toBe(
      "/api/agents/demo/chat/sessions/s1/tree?process=1",
    );

    await wrapper.find('[data-branch-node="u1"]').trigger("click");
    await nextTick();
    expect(wrapper.find("[data-branch-dialog]").exists()).toBe(true);
    expect(wrapper.find("[data-branch-summary-option]").exists()).toBe(true);
    await wrapper.find("[data-branch-confirm]").trigger("click");
    await flushPromises();

    expect(navigateBody).toEqual({ entryId: "u1", summarize: false });
    expect(
      (wrapper.find(".chat-composer textarea").element as HTMLTextAreaElement)
        .value,
    ).toBe("回到这条用户消息");
    expect(wrapper.find("[data-branch-tree]").exists()).toBe(false);
    expect(treeRequests).toHaveLength(2);
    expect(countCalls(
      fetchMock,
      "/api/agents/demo/chat/sessions/s1/messages",
    )).toBe(2);

    await wrapper.find("[data-branch-tree-toggle]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-branch-tree]").exists()).toBe(true);
    expect(treeRequests.at(-1)).toBe(
      "/api/agents/demo/chat/sessions/s1/tree?process=1",
    );
    await wrapper.find('[data-branch-node="u1"]').trigger("click");
    await nextTick();
    await wrapper.find("[data-branch-summary-checkbox]").setValue(true);
    await wrapper.find("[data-branch-confirm]").trigger("click");
    await flushPromises();
    expect(navigateBody).toEqual({ entryId: "u1", summarize: true });
  });

  it("从用户消息切出新会话并预填输入框", async () => {
    let forkBody: unknown;
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/fork": (_url, init) => {
        forkBody = JSON.parse(String(init?.body));
        return jsonResponse({
          editorText: "请解释 **加粗** 和 <img src=x onerror=alert(1)>",
          session: {
            id: "forked-session",
            name: "第一个会话（分支）",
            nameSource: "custom",
            createdAt: "2026-12-16T11:00:00.000Z",
            running: false,
          },
        });
      },
      "/api/agents/demo/chat/sessions/forked-session/messages": jsonResponse({
        items: [],
        running: false,
      }),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    const forkButton = wrapper.find("[data-fork-message]");
    expect(forkButton.exists()).toBe(true);
    expect(forkButton.attributes("data-fork-entry")).toBe("u1");
    await forkButton.trigger("click");
    await flushPromises();

    expect(forkBody).toEqual({ entryId: "u1" });
    expect(router.currentRoute.value.path).toBe(
      "/agents/demo/chat/forked-session",
    );
    expect(
      (wrapper.find(".chat-composer textarea").element as HTMLTextAreaElement)
        .value,
    ).toBe("请解释 **加粗** 和 <img src=x onerror=alert(1)>");
  });

  it("从会话侧栏复制当前会话为新会话", async () => {
    let cloneCalls = 0;
    mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/clone": () => {
        cloneCalls += 1;
        return jsonResponse({
          session: {
            id: "cloned-session",
            name: "第一个会话（副本）",
            nameSource: "custom",
            createdAt: "2026-12-16T11:05:00.000Z",
            running: false,
          },
        });
      },
      "/api/agents/demo/chat/sessions/cloned-session/messages": jsonResponse({
        items: [],
        running: false,
      }),
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    const cloneButton = wrapper.find("[data-clone-session]");
    expect(cloneButton.exists()).toBe(true);
    await cloneButton.trigger("click");
    await flushPromises();

    expect(cloneCalls).toBe(1);
    expect(router.currentRoute.value.path).toBe(
      "/agents/demo/chat/cloned-session",
    );
  });

  it("运行中切换分支前先确认停止当前回复", async () => {
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/messages": jsonResponse({
        items: historyItems,
        running: true,
      }),
      "/api/agents/demo/chat/sessions/s1/tree": jsonResponse(branchTree),
      "/api/agents/demo/chat/sessions/s1/tree/navigate": jsonResponse({}),
      "/api/agents/demo/chat/sessions/s1/cancel": jsonResponse({
        cancelled: true,
      }),
    });
    const { wrapper } = await mountChat("/agents/demo/chat/s1");
    await wrapper.find("[data-branch-tree-toggle]").trigger("click");
    await flushPromises();
    await wrapper.find('[data-branch-node="u1"]').trigger("click");
    await nextTick();

    expect(wrapper.find("[data-branch-running-warning]").exists()).toBe(true);
    await wrapper.find("[data-branch-confirm]").trigger("click");
    await flushPromises();
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/chat/sessions/s1/cancel",
      ),
    ).toBe(1);
  });
});

describe("草稿分叉会话发送", () => {
  it("发送首条消息时携带父会话与分支名称", async () => {
    let sentBody: Record<string, unknown> | null = null;
    const fetchMock = mockFetch({
      ...standardHandlers(),
      "/api/agents/demo/chat/sessions/s1/fork": jsonResponse({
        editorText: "请解释 **加粗**",
        draft: {
          sourceSessionId: "s1",
          sessionName: "第一个会话（分支）",
        },
      }),
      "/api/agents/demo/chat/messages": (_url, init) => {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse(
          { error: { code: "SEND_FAILED", message: "发送失败。" } },
          500,
        );
      },
    });
    const { wrapper, router } = await mountChat("/agents/demo/chat/s1");

    const forkButton = wrapper.find("[data-fork-message]");
    await forkButton.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents/demo/chat");
    const textarea = wrapper.find(".chat-composer textarea");
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      "请解释 **加粗**",
    );

    await textarea.setValue("修改后的问题");
    await textarea.trigger("keydown", { key: "Enter" });
    await flushPromises();

    expect(sentBody).toEqual({
      message: "修改后的问题",
      parentSessionId: "s1",
      sessionName: "第一个会话（分支）",
    });
    expect(countCalls(fetchMock, "/api/agents/demo/chat/messages")).toBe(1);
  });
});
