import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type Router,
} from "vue-router";
import type { AgentMeta } from "../src/api/types.js";
import { createAppRouter, routes as appRoutes } from "../src/router.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const meta: AgentMeta = {
  thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  defaultTools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
  builtinTools: [
    "read",
    "bash",
    "powershell",
    "edit",
    "write",
    "grep",
    "find",
    "ls",
    "codemode",
    "tool_search",
  ],
  kinds: ["conversational", "tool", "program"],
  runtimes: ["pi-cli", "pi-sdk", "command", "http"],
  promptModes: ["append", "replace"],
  defaultModel: "anthropic/claude-sonnet-5",
};

interface Summary {
  id: string;
  name: string;
  description: string;
  model: string;
}

const summaries: Summary[] = [
  {
    id: "writer",
    name: "写作助手",
    description: "起草和改写中文长文。",
    model: "anthropic/claude-opus-4-5",
  },
  {
    id: "coder",
    name: "代码评审",
    description: "审查未提交改动。",
    model: "openai/gpt-5.1",
  },
];

function agentDetail(
  overrides: { id?: string; name?: string } = {},
): {
  config: Record<string, unknown>;
  unknownFields: Record<string, unknown>;
  warnings: string[];
} {
  const id = overrides.id ?? "writer";
  const name = overrides.name ?? "写作助手";
  return {
    config: {
      id,
      name,
      description: "起草和改写中文长文。",
      model: "anthropic/claude-opus-4-5",
      thinking: "high",
      tools: ["read"],
      prompt: "演示提示词。",
      promptMode: "append",
      extensions: [],
      skills: [],
      kind: "conversational",
      runtime: "pi-cli",
    },
    unknownFields: {},
    warnings: [],
  };
}

type FetchHandler = (
  url: string,
  method: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

function mockFetch(handler: FetchHandler): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = init?.method ?? "GET";
      const response = await handler(url, method, init);
      if (response === undefined) {
        throw new Error(`unexpected request ${method} ${url}`);
      }
      return response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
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

function buttonByText(
  wrapper: VueWrapper,
  text: string,
): ReturnType<VueWrapper["find"]> {
  const button = wrapper.findAll("button").find((node) => node.text() === text);
  if (button === undefined) {
    throw new Error(`button not found: ${text}`);
  }
  return button;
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

describe("Agent 管理路由守卫", () => {
  const paths = [
    "/agents",
    "/agents/writer",
    "/agents/new",
    "/agents/writer/edit",
  ];

  afterEach(() => {
    window.history.replaceState({}, "", "/");
  });

  for (const path of paths) {
    it(`未登录访问 ${path} 跳转登录页并保留返回地址`, async () => {
      window.localStorage.clear();
      window.history.replaceState({}, "", "/");
      const router = createAppRouter();
      await router.push(path);

      expect(router.currentRoute.value.path).toBe("/login");
      expect(router.currentRoute.value.query.redirect).toBe(path);
    });
  }
});

describe("Agent 管理页壳", () => {
  it("宽屏展示 Lime Agent 标题、按钮功能区、Agent 列表、空状态和更多菜单", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents");

    const sidebar = wrapper.find("[data-agents-sidebar]");
    expect(sidebar.exists()).toBe(true);
    expect(sidebar.text()).toContain("Lime Agent");
    expect(wrapper.find("[data-create-agent]").text()).toBe("新建 Agent");
    expect(wrapper.find("[data-create-agent]").attributes("href")).toBe(
      "/agents/new",
    );
    expect(wrapper.find("[data-agent-menu]").text()).toBe("更多");

    const items = wrapper.findAll("[data-agent-nav-id]");
    expect(items).toHaveLength(2);
    expect(items[0].attributes("data-agent-nav-id")).toBe("writer");
    expect(items[0].text()).toContain("写作助手");
    expect(items[0].text()).toContain("writer");
    expect(items[0].find(".avatar").exists()).toBe(true);
    expect(items[0].attributes("href")).toBe("/agents/writer");
    expect(items[1].text()).toContain("代码评审");
    expect(items[1].text()).toContain("coder");

    expect(wrapper.find("[data-agents-empty]").text()).toBe(
      "选择左侧 Agent，或新建 Agent",
    );

    expect(wrapper.find(".app-more-menu").exists()).toBe(false);
    await wrapper.find("[data-agent-menu]").trigger("click");
    const menu = wrapper.find(".app-more-menu");
    expect(menu.exists()).toBe(true);
    expect(
      menu.findAll('[role="menuitem"]').map((item) => item.text()),
    ).toEqual(["会话", "Agent 管理", "回收站", "背景", "退出登录"]);
    expect(menu.text()).not.toContain("新建 Agent");
  });

  it("列表页无返回按钮，详情页返回 Agent 列表且布局模式随路由切换", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const list = await mountApp("/agents");
    expect(list.wrapper.find("[data-agent-shell]").attributes("data-agents-layout")).toBe(
      "list",
    );
    expect(list.wrapper.find("[data-mobile-back]").exists()).toBe(false);

    const detail = await mountApp("/agents/writer");
    expect(
      detail.wrapper.find("[data-agent-shell]").attributes("data-agents-layout"),
    ).toBe("content");
    const back = detail.wrapper.find("[data-mobile-back]");
    expect(back.exists()).toBe(true);
    expect(back.attributes("href")).toBe("/agents");
    expect(back.attributes("aria-label")).toBe("返回 Agent 列表");

    await back.trigger("click");
    await flushPromises();
    expect(detail.router.currentRoute.value.path).toBe("/agents");
  });

  it("新建与编辑页以内容页模式全屏展示并返回对应上一级页面", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const create = await mountApp("/agents/new");
    expect(
      create.wrapper.find("[data-agent-shell]").attributes("data-agents-layout"),
    ).toBe("content");
    const createBack = create.wrapper.find("[data-mobile-back]");
    expect(createBack.exists()).toBe(true);
    expect(createBack.attributes("href")).toBe("/agents");
    expect(createBack.attributes("aria-label")).toBe("返回 Agent 列表");

    const edit = await mountApp("/agents/writer/edit");
    expect(
      edit.wrapper.find("[data-agent-shell]").attributes("data-agents-layout"),
    ).toBe("content");
    const editBack = edit.wrapper.find("[data-mobile-back]");
    expect(editBack.exists()).toBe(true);
    expect(editBack.attributes("href")).toBe("/agents/writer");
    expect(editBack.attributes("aria-label")).toBe("返回 Agent 详情");

    await editBack.trigger("click");
    await flushPromises();
    expect(edit.router.currentRoute.value.path).toBe("/agents/writer");
  });

  it("从 Agent 详情进入会话后返回详情，取消编辑不重复写入历史", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/chat/sessions" && method === "GET") {
        return jsonResponse({ sessions: [] });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents", true);
    await router.push("/agents/writer");
    await flushPromises();

    await wrapper.find("[data-chat-agent]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents/writer/chat");

    await wrapper.find("[data-mobile-back]").trigger("click");
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe("/agents/writer");
    });

    await router.push("/agents/writer/edit");
    await flushPromises();
    await buttonByText(wrapper, "取消").trigger("click");
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe("/agents/writer");
    });

    router.back();
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe("/agents");
    });
  });

  it("更多菜单的会话与 Agent 管理入口可在一级页面间跳转", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer");
    await wrapper.find("[data-agent-menu]").trigger("click");
    await wrapper.find("[data-nav-agents]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents");
    expect(wrapper.find(".app-more-menu").exists()).toBe(false);

    await wrapper.find("[data-agent-menu]").trigger("click");
    await wrapper.find("[data-nav-chat]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/");
  });

  it("更多菜单退出登录清除令牌并进入登录页", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents");
    await wrapper.find("[data-agent-menu]").trigger("click");
    await wrapper.find("[data-logout]").trigger("click");
    await flushPromises();

    expect(window.localStorage.getItem("lime.token")).toBeNull();
    expect(router.currentRoute.value.path).toBe("/login");
  });

  it("点击 Agent 进入详情，高亮当前项并保留会话、文件、同步、复制、编辑、归档操作", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({
          agent: agentDetail({ id: "writer", name: "写作助手" }),
        });
      }
      if (url === "/api/agents/coder" && method === "GET") {
        return jsonResponse({
          agent: agentDetail({ id: "coder", name: "代码评审" }),
        });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents");
    await wrapper.find('[data-agent-nav-id="writer"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer");
    expect(wrapper.find('[data-agent-nav-id="writer"]').classes()).toContain(
      "is-active",
    );
    expect(wrapper.find('[data-agent-nav-id="coder"]').classes()).not.toContain(
      "is-active",
    );

    const main = wrapper.find(".agents-main");
    expect(main.text()).toContain("写作助手");
    const chat = main.find("[data-chat-agent]");
    expect(chat.text()).toBe("会话");
    expect(chat.attributes("href")).toBe("/agents/writer/chat");
    const files = main.find("[data-files-link]");
    expect(files.text()).toBe("文件");
    expect(files.attributes("href")).toBe("/agents/writer/files");
    expect(files.attributes("target")).toBe("_blank");
    expect(files.attributes("rel")).toContain("noopener");
    expect(main.find("[data-sync-agent]").exists()).toBe(true);
    expect(main.find("[data-copy-agent]").exists()).toBe(true);
    expect(main.find("[data-archive-agent]").exists()).toBe(true);
    expect(
      main
        .findAll("a")
        .some((link) => link.text() === "编辑" && link.attributes("href") === "/agents/writer/edit"),
    ).toBe(true);

    await wrapper.find('[data-agent-nav-id="coder"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents/coder");
    expect(wrapper.find('[data-agent-nav-id="coder"]').classes()).toContain(
      "is-active",
    );
    expect(wrapper.find('[data-agent-nav-id="writer"]').classes()).not.toContain(
      "is-active",
    );
    expect(wrapper.find(".agents-main").text()).toContain("代码评审");
  });

  it("Agent 列表加载失败显示错误并可重试", async () => {
    let calls = 0;
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "列表加载失败。" } },
            500,
          );
        }
        return jsonResponse({ agents: summaries });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents");
    expect(wrapper.find("[data-agents-sidebar]").text()).toContain("列表加载失败。");
    await wrapper.find("[data-retry-agents]").trigger("click");
    await flushPromises();
    expect(wrapper.findAll("[data-agent-nav-id]")).toHaveLength(2);
  });

  it("详情加载失败展示错误并可重试", async () => {
    let calls = 0;
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(
            {
              error: {
                code: "INTERNAL_ERROR",
                message: "详情加载失败。",
                hint: "请稍后再试。",
              },
            },
            500,
          );
        }
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents/writer");
    const main = wrapper.find(".agents-main");
    expect(main.text()).toContain("详情加载失败。");
    await buttonByText(wrapper, "重试").trigger("click");
    await flushPromises();
    expect(main.text()).toContain("写作助手");
  });
});

describe("Agent 管理子路由内容", () => {
  it("/agents/new 在右侧展示新建表单，取消回到 /agents", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/new");
    expect(wrapper.find("[data-agents-sidebar]").exists()).toBe(true);
    expect(wrapper.find(".agents-main").text()).toContain("新建 Agent");
    expect(wrapper.find(".agents-main form").exists()).toBe(true);

    await buttonByText(wrapper, "取消").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents");
    expect(wrapper.find("[data-agents-empty]").exists()).toBe(true);
  });

  it("创建成功进入新 Agent 详情并刷新侧栏列表", async () => {
    let agents = [...summaries];
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      if (url === "/api/agents" && method === "POST") {
        agents = [
          ...agents,
          {
            id: "created",
            name: "新 Agent",
            description: "描述",
            model: "anthropic/claude-sonnet-5",
          },
        ];
        return jsonResponse(
          { agent: agentDetail({ id: "created", name: "新 Agent" }) },
          201,
        );
      }
      if (url === "/api/agents/created" && method === "GET") {
        return jsonResponse({
          agent: agentDetail({ id: "created", name: "新 Agent" }),
        });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/new");
    await wrapper.find('input[name="id"]').setValue("created");
    await wrapper.find('input[name="name"]').setValue("新 Agent");
    await wrapper.find('textarea[name="prompt"]').setValue("提示词");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/created");
    const navItems = wrapper.findAll("[data-agent-nav-id]");
    expect(navItems).toHaveLength(3);
    expect(
      wrapper.find('[data-agent-nav-id="created"]').text(),
    ).toContain("新 Agent");
    expect(wrapper.find(".agents-main").text()).toContain("新 Agent");
  });

  it("/agents/:id/edit 在右侧展示编辑表单并让侧栏当前 Agent 保持高亮", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer/edit");
    expect(wrapper.find('.agents-main h1').text()).toBe("编辑 Agent");
    expect(wrapper.find('[data-agent-nav-id="writer"]').classes()).toContain(
      "is-active",
    );

    await buttonByText(wrapper, "取消").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/agents/writer");
    expect(wrapper.find(".agents-main").text()).toContain("写作助手");
  });

  it("编辑保存成功后更新侧栏中的 Agent 信息并保留保存成功提示", async () => {
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: summaries });
      }
      if (url === "/api/meta" && method === "GET") {
        return jsonResponse(meta);
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      if (url === "/api/agents/writer" && method === "PATCH") {
        return jsonResponse({
          agent: agentDetail({ id: "writer", name: "写作助手新版" }),
        });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer/edit");
    await wrapper.find('input[name="name"]').setValue("写作助手新版");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer/edit");
    expect(wrapper.find(".agents-main").text()).toContain("保存成功。");
    expect(wrapper.find('[data-agent-nav-id="writer"]').text()).toContain(
      "写作助手新版",
    );
  });

  it("详情复制成功跳转新 Agent 并刷新侧栏列表", async () => {
    let agents = [...summaries];
    const fetchMock = mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      if (url === "/api/agents/writer/copy" && method === "POST") {
        agents = [
          ...agents,
          {
            id: "writer-copy",
            name: "写作助手副本",
            description: "起草和改写中文长文。",
            model: "anthropic/claude-opus-4-5",
          },
        ];
        return jsonResponse(
          {
            agent: agentDetail({ id: "writer-copy", name: "写作助手副本" }),
          },
          201,
        );
      }
      if (url === "/api/agents/writer-copy" && method === "GET") {
        return jsonResponse({
          agent: agentDetail({ id: "writer-copy", name: "写作助手副本" }),
        });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer");
    await wrapper.find("[data-copy-agent]").trigger("click");
    await wrapper.find('input[name="targetId"]').setValue("writer-copy");
    await wrapper.find('[role="dialog"] form').trigger("submit");
    await flushPromises();

    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === "/api/agents/writer/copy" &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(true);
    expect(router.currentRoute.value.path).toBe("/agents/writer-copy");
    expect(wrapper.findAll("[data-agent-nav-id]")).toHaveLength(3);
    expect(
      wrapper.find('[data-agent-nav-id="writer-copy"]').text(),
    ).toContain("写作助手副本");
    expect(
      wrapper.find('[data-agent-nav-id="writer-copy"]').classes(),
    ).toContain("is-active");
    expect(wrapper.find(".agents-main").text()).toContain("写作助手副本");
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          url === "/api/agents" &&
          ((init as RequestInit | undefined)?.method ?? "GET") === "GET",
      ),
    ).toHaveLength(2);
  });

  it("详情复制后刷新侧栏失败时保留现有列表并可重试", async () => {
    let agents = [...summaries];
    let listCalls = 0;
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        listCalls += 1;
        if (listCalls === 2) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "列表刷新失败。" } },
            500,
          );
        }
        return jsonResponse({ agents });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      if (url === "/api/agents/writer/copy" && method === "POST") {
        agents = [
          ...agents,
          {
            id: "writer-copy",
            name: "写作助手副本",
            description: "起草和改写中文长文。",
            model: "anthropic/claude-opus-4-5",
          },
        ];
        return jsonResponse(
          {
            agent: agentDetail({ id: "writer-copy", name: "写作助手副本" }),
          },
          201,
        );
      }
      if (url === "/api/agents/writer-copy" && method === "GET") {
        return jsonResponse({
          agent: agentDetail({ id: "writer-copy", name: "写作助手副本" }),
        });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer");
    await wrapper.find("[data-copy-agent]").trigger("click");
    await wrapper.find('input[name="targetId"]').setValue("writer-copy");
    await wrapper.find('[role="dialog"] form').trigger("submit");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer-copy");
    expect(wrapper.findAll("[data-agent-nav-id]")).toHaveLength(2);
    expect(wrapper.find("[data-agents-sidebar]").text()).toContain(
      "列表刷新失败。",
    );

    await wrapper.find("[data-retry-agents]").trigger("click");
    await flushPromises();
    expect(wrapper.findAll("[data-agent-nav-id]")).toHaveLength(3);
    expect(
      wrapper.find('[data-agent-nav-id="writer-copy"]').classes(),
    ).toContain("is-active");
  });

  it("详情归档成功回到 /agents 并从侧栏列表移除", async () => {
    let agents = [...summaries];
    mockFetch((url, method) => {
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail() });
      }
      if (url === "/api/agents/writer" && method === "DELETE") {
        agents = agents.filter((agent) => agent.id !== "writer");
        return jsonResponse({ ok: true });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer");
    await wrapper.find("[data-archive-agent]").trigger("click");
    await wrapper.find("[data-confirm-archive]").trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents");
    expect(wrapper.find('[data-agent-nav-id="writer"]').exists()).toBe(false);
    expect(wrapper.findAll("[data-agent-nav-id]")).toHaveLength(1);
    expect(wrapper.find('[data-agent-nav-id="coder"]').exists()).toBe(true);
    expect(wrapper.find("[data-agents-empty]").exists()).toBe(true);
  });
});
