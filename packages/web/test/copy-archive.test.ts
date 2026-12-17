import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
  component: typeof AgentDetailView,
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

async function mountDetail(): Promise<{ wrapper: VueWrapper; router: Router }> {
  return mountView(AgentDetailView, "/agents/demo", [
    { path: "/agents", component: { template: "<div>agents</div>" } },
    { path: "/agents/:id", component: AgentDetailView },
  ]);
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
