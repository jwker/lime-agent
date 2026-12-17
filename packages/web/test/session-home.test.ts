import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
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

const wrappers: VueWrapper[] = [];

async function mountApp(
  path: string,
): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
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
      Array.from(actions.element.children).map((child) =>
        child.textContent?.trim(),
      ),
    ).toEqual(["新建会话", "文件", "更多"]);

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
    expect(wrapper.find(".grid").exists()).toBe(false);
    expect(wrapper.find(".cell").exists()).toBe(false);
    expect(wrapper.find("input[type='search']").exists()).toBe(false);
    expect(wrapper.find(".list-search").exists()).toBe(false);
    expect(wrapper.find(".list-more-menu").exists()).toBe(false);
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
    ).toEqual(["会话", "Agent 管理", "退出登录"]);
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
