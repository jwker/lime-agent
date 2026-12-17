import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from "vue-router";
import ArchiveAgentDialog from "../src/components/ArchiveAgentDialog.vue";
import CopyAgentDialog from "../src/components/CopyAgentDialog.vue";
import AgentDetailView from "../src/views/AgentDetailView.vue";
import AgentListView from "../src/views/AgentListView.vue";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const summaries = [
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
  return {
    config: {
      id: "demo",
      name: "演示 Agent",
      description: "演示描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read"],
      prompt: "演示提示词。",
      promptMode: "replace",
      extensions: [],
      skills: [],
      kind: "tool",
      runtime: "pi-cli",
      ...overrides,
    },
    unknownFields: {},
    warnings: [],
  };
}

async function mountView(
  component: typeof AgentListView | typeof AgentDetailView,
  path: string,
  routes: RouteRecordRaw[],
): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { template: "<div>home</div>" } },
      ...routes,
    ],
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(component, { global: { plugins: [router] } });
  return { wrapper, router };
}

async function mountList(): Promise<{ wrapper: VueWrapper; router: Router }> {
  return mountView(AgentListView, "/", [
    { path: "/agents/:id", component: AgentDetailView },
  ]);
}

async function mountDetail(): Promise<{ wrapper: VueWrapper; router: Router }> {
  return mountView(AgentDetailView, "/agents/demo", [
    { path: "/agents", component: { template: "<div>agents</div>" } },
    { path: "/agents/:id", component: AgentDetailView },
  ]);
}

async function openCellMenu(wrapper: VueWrapper, index = 0) {
  vi.useFakeTimers();
  await wrapper.findAll(".cell")[index].trigger("pointerdown", {
    pointerType: "touch",
    clientX: 30,
    clientY: 40,
  });
  vi.advanceTimersByTime(500);
  vi.useRealTimers();
  await nextTick();
  await flushPromises();
  return wrapper.find(".cell-menu");
}

describe("CopyAgentDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("校验必填目标 id，关闭和提交时发出对应事件", async () => {
    const wrapper = mount(CopyAgentDialog, {
      props: { agent: { id: "demo", name: "演示 Agent" } },
    });

    await wrapper.find("form").trigger("submit");
    expect(wrapper.emitted("submit")).toBeUndefined();
    expect(wrapper.text()).toContain("请输入目标 id。");

    await wrapper.find('input[name="targetId"]').setValue("demo-copy");
    await wrapper.find('input[name="name"]').setValue("  新名称  ");
    expect(wrapper.text()).not.toContain("请输入目标 id。");
    await wrapper.find("form").trigger("submit");

    expect(wrapper.emitted("submit")).toEqual([
      [{ targetId: "demo-copy", name: "新名称" }],
    ]);

    await wrapper.find('button[aria-label="关闭"]').trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("留空副本名称时只提交目标 id", async () => {
    const wrapper = mount(CopyAgentDialog, {
      props: { agent: { id: "demo", name: "演示 Agent" } },
    });
    await wrapper.find('input[name="targetId"]').setValue("  copy  ");
    await wrapper.find("form").trigger("submit");

    expect(wrapper.emitted("submit")).toEqual([[{ targetId: "copy" }]]);
  });

  it("提交中禁用操作并展示服务端错误", async () => {
    const wrapper = mount(CopyAgentDialog, {
      props: {
        agent: { id: "demo", name: "演示 Agent" },
        submitting: true,
      },
    });

    expect(
      wrapper.find("[data-submit-copy]").attributes("disabled"),
    ).toBeDefined();
    expect(wrapper.text()).toContain("正在复制…");
    await wrapper.find("form").trigger("submit");
    expect(wrapper.emitted("submit")).toBeUndefined();

    await wrapper.setProps({
      submitting: false,
      serverError: {
        message: "目标 Agent 已存在。",
        hint: "请换一个目标 id。",
      },
    });
    expect(wrapper.text()).toContain("目标 Agent 已存在。");
    expect(wrapper.text()).toContain("请换一个目标 id。");
    expect(wrapper.find(".notice-warn").exists()).toBe(true);
  });
});

describe("ArchiveAgentDialog", () => {
  it("展示不可恢复说明并支持关闭和确认", async () => {
    const wrapper = mount(ArchiveAgentDialog, {
      props: { agent: { id: "demo", name: "演示 Agent" } },
    });

    expect(wrapper.text()).toContain(".trash/");
    expect(wrapper.text()).toContain("第二期不提供恢复功能");
    expect(wrapper.text()).toContain("演示 Agent");

    await wrapper.find("button.btn-danger").trigger("click");
    expect(wrapper.emitted("confirm")).toHaveLength(1);

    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("提交中禁用按钮并展示服务端错误", async () => {
    const wrapper = mount(ArchiveAgentDialog, {
      props: {
        agent: { id: "demo", name: "演示 Agent" },
        submitting: true,
      },
    });

    expect(
      wrapper.find("[data-confirm-archive]").attributes("disabled"),
    ).toBeDefined();
    expect(wrapper.text()).toContain("正在归档…");
    await wrapper.find("[data-confirm-archive]").trigger("click");
    expect(wrapper.emitted("confirm")).toBeUndefined();

    await wrapper.setProps({
      submitting: false,
      serverError: { message: "Agent 不存在。" },
    });
    expect(wrapper.text()).toContain("Agent 不存在。");
  });
});

describe("列表页复制与归档", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("复制提交中显示状态，成功后刷新列表并展示结果", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents" && method === "GET") {
          return jsonResponse({ agents: summaries });
        }
        if (url === "/api/agents/writer/copy" && method === "POST") {
          return pending;
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountList();
    await flushPromises();

    const menu = await openCellMenu(wrapper);
    await menu.find("[data-copy-agent]").trigger("click");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    await wrapper.find('input[name="targetId"]').setValue("writer-copy");
    await wrapper.find('input[name="name"]').setValue("写作助手副本");
    await wrapper.find('[role="dialog"] form').trigger("submit");

    const submitButton = wrapper.find("[data-submit-copy]");
    expect(submitButton.attributes("disabled")).toBeDefined();
    expect(submitButton.text()).toContain("正在复制…");

    release(
      jsonResponse(
        {
          agent: agentDetail({ id: "writer-copy", name: "写作助手副本" }),
        },
        201,
      ),
    );
    await flushPromises();

    const copyCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents/writer/copy" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(copyCall).toBeDefined();
    expect((copyCall![1] as RequestInit).body).toBe(
      JSON.stringify({ targetId: "writer-copy", name: "写作助手副本" }),
    );
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("已复制为 写作助手副本（writer-copy）。");
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          url === "/api/agents" &&
          ((init as RequestInit | undefined)?.method ?? "GET") === "GET",
      ),
    ).toHaveLength(2);
  });

  it("复制冲突时保留弹窗并展示错误和提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents" && method === "GET") {
          return jsonResponse({ agents: summaries });
        }
        if (url === "/api/agents/writer/copy" && method === "POST") {
          return jsonResponse(
            {
              error: {
                code: "AGENT_EXISTS",
                message: 'Agent "coder" 已存在。',
                hint: "请换一个目标 id。",
              },
            },
            409,
          );
        }
        throw new Error(`unexpected request ${method} ${url}`);
      }),
    );

    const { wrapper } = await mountList();
    await flushPromises();

    const menu = await openCellMenu(wrapper);
    await menu.find("[data-copy-agent]").trigger("click");
    await wrapper.find('input[name="targetId"]').setValue("coder");
    await wrapper.find('[role="dialog"] form').trigger("submit");
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Agent "coder" 已存在。');
    expect(wrapper.text()).toContain("请换一个目标 id。");
    expect(
      wrapper.find("[data-submit-copy]").attributes("disabled"),
    ).toBeUndefined();
  });

  it("归档需要二次确认，确认成功后从列表移除", async () => {
    let current = [...summaries];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents" && method === "GET") {
          return jsonResponse({ agents: current });
        }
        if (url === "/api/agents/writer" && method === "DELETE") {
          current = current.filter((agent) => agent.id !== "writer");
          return jsonResponse({ ok: true });
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountList();
    await flushPromises();

    let menu = await openCellMenu(wrapper);
    await menu.find("[data-archive-agent]").trigger("click");
    const dialogText = wrapper.find('[role="alertdialog"]').text();
    expect(dialogText).toContain(".trash/");
    expect(dialogText).toContain("第二期不提供恢复功能");

    await wrapper
      .findAll('[role="alertdialog"] button')
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === "/api/agents/writer" &&
          (init as RequestInit | undefined)?.method === "DELETE",
      ),
    ).toBe(false);

    menu = await openCellMenu(wrapper);
    await menu.find("[data-archive-agent]").trigger("click");
    await wrapper.find("[data-confirm-archive]").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agents/writer",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(wrapper.findAll(".cell")).toHaveLength(1);
    expect(wrapper.find(".cell").text()).not.toContain("写作助手");
    expect(wrapper.text()).toContain("已归档 写作助手。");
  });
});

describe("详情页复制与归档", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("复制成功后跳转到目标 Agent 详情", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: agentDetail() });
        }
        if (url === "/api/agents/demo/copy" && method === "POST") {
          return jsonResponse(
            {
              agent: agentDetail({ id: "demo-copy", name: "演示 Agent 副本" }),
            },
            201,
          );
        }
        if (url === "/api/agents/demo-copy" && method === "GET") {
          return jsonResponse({
            agent: agentDetail({ id: "demo-copy", name: "演示 Agent 副本" }),
          });
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper, router } = await mountDetail();
    await flushPromises();

    await wrapper.find("[data-copy-agent]").trigger("click");
    await wrapper.find('input[name="targetId"]').setValue("demo-copy");
    await wrapper.find('[role="dialog"] form').trigger("submit");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agents/demo/copy",
      expect.objectContaining({ method: "POST" }),
    );
    expect(router.currentRoute.value.path).toBe("/agents/demo-copy");
  });

  it("归档确认后返回列表页", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: agentDetail() });
        }
        if (url === "/api/agents/demo" && method === "DELETE") {
          return jsonResponse({ ok: true });
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper, router } = await mountDetail();
    await flushPromises();

    await wrapper.find("[data-archive-agent]").trigger("click");
    expect(wrapper.text()).toContain("第二期不提供恢复功能");
    await wrapper.find("[data-confirm-archive]").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agents/demo",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(router.currentRoute.value.path).toBe("/agents");
  });

  it("归档失败时保留弹窗并展示错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: agentDetail() });
        }
        if (url === "/api/agents/demo" && method === "DELETE") {
          return jsonResponse(
            {
              error: {
                code: "AGENT_NOT_FOUND",
                message: "Agent 不存在。",
                hint: "刷新列表后重试。",
              },
            },
            404,
          );
        }
        throw new Error(`unexpected request ${method} ${url}`);
      }),
    );

    const { wrapper } = await mountDetail();
    await flushPromises();

    await wrapper.find("[data-archive-agent]").trigger("click");
    await wrapper.find("[data-confirm-archive]").trigger("click");
    await flushPromises();

    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("Agent 不存在。");
    expect(wrapper.text()).toContain("刷新列表后重试。");
  });
});
