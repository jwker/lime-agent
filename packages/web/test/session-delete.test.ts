import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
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

function sessionsFixture() {
  return [
    {
      id: "s1",
      name: "写作会话",
      nameSource: "custom",
      createdAt: "2026-12-16T10:00:00",
      running: false,
      agent: { id: "writer", name: "写作助手" },
    },
    {
      id: "s2",
      name: "评审会话",
      nameSource: "custom",
      createdAt: "2026-12-15T10:00:00",
      running: true,
      agent: { id: "coder", name: "代码评审" },
    },
  ];
}

function trashFixture() {
  return [
    {
      agent: { id: "writer", name: "写作助手" },
      sessionId: "trashed-1",
      name: "已删除的写作会话",
      deletedAt: "2026-12-20T00:00:00.000Z",
    },
    {
      agent: { id: "direct-model", name: "直连模型" },
      sessionId: "trashed-2",
      name: "直连模型会话",
      deletedAt: "2026-12-19T00:00:00.000Z",
    },
  ];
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

function calls(
  fetchMock: ReturnType<typeof vi.fn>,
  method: string,
  url: string,
): number {
  return fetchMock.mock.calls.filter(([input, init]) => {
    const target =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return (
      String((init as RequestInit | undefined)?.method ?? "GET") === method &&
      target === url
    );
  }).length;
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

function rows(wrapper: VueWrapper) {
  return wrapper.findAll(".chat-session-row");
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  while (wrappers.length > 0) {
    wrappers.pop()?.unmount();
  }
  vi.unstubAllGlobals();
});

describe("删除会话（Web）", () => {
  it("更多菜单提供回收站入口，侧栏提供删除按钮且运行中会话禁用", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: sessionsFixture() }),
    });
    const { wrapper } = await mountApp("/");

    expect(wrapper.find("[data-trash-link]").exists()).toBe(false);
    await wrapper.find("[data-agent-menu]").trigger("click");
    const trashLink = wrapper.find(".app-more-menu [data-trash-link]");
    expect(trashLink.text()).toBe("回收站");
    expect(trashLink.attributes("href")).toBe("/trash");

    const deleteButtons = wrapper.findAll("[data-delete-session]");
    expect(deleteButtons).toHaveLength(2);
    expect(deleteButtons[0]!.attributes("aria-label")).toBe("删除会话");
    expect(deleteButtons[0]!.attributes("disabled")).toBeUndefined();
    expect(deleteButtons[1]!.attributes("disabled")).toBeDefined();
    expect(deleteButtons[1]!.attributes("title")).toBe("运行中不可删除");
  });

  it("点击删除弹出确认框，取消不发送请求，确认后移除会话", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: sessionsFixture() }),
      "DELETE /api/agents/writer/chat/sessions/s1": () =>
        jsonResponse({ ok: true }),
    });
    const { wrapper } = await mountApp("/");

    await rows(wrapper)[0]!
      .find("[data-delete-session]")
      .trigger("click");
    expect(wrapper.find(".dialog").exists()).toBe(true);
    expect(wrapper.find("#danger-dialog-title").text()).toBe("删除会话？");
    expect(wrapper.find(".dialog").text()).toContain("删除会话「写作会话」？");
    expect(wrapper.find(".dialog-warning").text()).toContain("移到回收站");
    expect(wrapper.find(".dialog-warning").text()).toContain("恢复");

    const cancel = wrapper
      .findAll(".dialog-actions button")
      .find((button) => button.text() === "取消")!;
    await cancel.trigger("click");
    expect(wrapper.find(".dialog").exists()).toBe(false);
    expect(calls(fetchMock, "DELETE", "/api/agents/writer/chat/sessions/s1")).toBe(0);

    await rows(wrapper)[0]!
      .find("[data-delete-session]")
      .trigger("click");
    await wrapper.find('[data-confirm-danger="delete-session"]').trigger("click");
    await flushPromises();

    expect(calls(fetchMock, "DELETE", "/api/agents/writer/chat/sessions/s1")).toBe(1);
    expect(wrapper.find(".dialog").exists()).toBe(false);
    expect(rows(wrapper).map((row) => row.find(".chat-session-name").text())).toEqual([
      "评审会话",
    ]);
  });

  it("删除失败时确认框显示错误且会话保留", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: sessionsFixture() }),
      "DELETE /api/agents/writer/chat/sessions/s1": () =>
        jsonResponse(
          {
            error: {
              code: "DELETE_CHAT_SESSION_FAILED",
              message: "删除会话失败。",
              hint: "检查目录权限。",
            },
          },
          500,
        ),
    });
    const { wrapper } = await mountApp("/");

    await rows(wrapper)[0]!
      .find("[data-delete-session]")
      .trigger("click");
    await wrapper.find('[data-confirm-danger="delete-session"]').trigger("click");
    await flushPromises();

    expect(wrapper.find(".dialog").exists()).toBe(true);
    expect(wrapper.find(".dialog .dialog-error").text()).toContain("删除会话失败。");
    expect(wrapper.find(".dialog .dialog-error").text()).toContain("检查目录权限。");
    expect(rows(wrapper)).toHaveLength(2);
  });

  it("删除当前打开的会话后进入同一 Agent 的新建会话页", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({ sessions: sessionsFixture() }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
      "DELETE /api/agents/writer/chat/sessions/s1": () =>
        jsonResponse({ ok: true }),
    });
    const { wrapper, router } = await mountApp("/agents/writer/chat/s1");

    await rows(wrapper)[0]!
      .find("[data-delete-session]")
      .trigger("click");
    await wrapper.find('[data-confirm-danger="delete-session"]').trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/writer/chat");
  });

  it("删除非当前会话不跳转", async () => {
    const sessions = sessionsFixture();
    sessions[1]!.running = false;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
      "DELETE /api/agents/coder/chat/sessions/s2": () =>
        jsonResponse({ ok: true }),
    });
    const { wrapper, router } = await mountApp("/agents/writer/chat/s1");
    const coderRow = rows(wrapper).find((row) =>
      row.find('[data-session-agent-id="coder"]').exists(),
    )!;
    await coderRow.find("[data-delete-session]").trigger("click");
    await wrapper.find('[data-confirm-danger="delete-session"]').trigger("click");
    await flushPromises();

    expect(calls(fetchMock, "DELETE", "/api/agents/coder/chat/sessions/s2")).toBe(1);
    expect(router.currentRoute.value.path).toBe("/agents/writer/chat/s1");
    expect(rows(wrapper)).toHaveLength(1);
  });
});

describe("回收站页面（Web）", () => {
  it("展示跨 Agent 已删除会话、空状态与恢复流程", async () => {
    let trashLoaded = 0;
    const fetchMock = mockFetch({
      "GET /api/chat/trash": () => {
        trashLoaded += 1;
        return jsonResponse({ items: trashFixture() });
      },
      "POST /api/chat/trash/writer/trashed-1/restore": () =>
        jsonResponse({ ok: true }),
    });
    const { wrapper } = await mountApp("/trash");
    expect(trashLoaded).toBe(1);

    const items = wrapper.findAll(".trash-item");
    expect(items).toHaveLength(2);
    expect(items[0]!.text()).toContain("已删除的写作会话");
    expect(items[0]!.text()).toContain("写作助手");
    expect(items[0]!.find("[data-trash-deleted-at]").text().length).toBeGreaterThan(
      0,
    );
    expect(items[1]!.text()).toContain("直连模型会话");
    expect(items[1]!.text()).toContain("直连模型");

    await items[0]!.find("[data-restore-trash-item]").trigger("click");
    await flushPromises();

    expect(
      calls(fetchMock, "POST", "/api/chat/trash/writer/trashed-1/restore"),
    ).toBe(1);
    expect(wrapper.findAll(".trash-item")).toHaveLength(1);
  });

  it("永久删除与清空回收站需要确认", async () => {
    const fetchMock = mockFetch({
      "GET /api/chat/trash": () => jsonResponse({ items: trashFixture() }),
      "DELETE /api/chat/trash/writer/trashed-1": () =>
        jsonResponse({ ok: true }),
      "DELETE /api/chat/trash": () => jsonResponse({ ok: true }),
    });
    const { wrapper } = await mountApp("/trash");

    await wrapper
      .findAll(".trash-item")[0]!
      .find("[data-permanent-delete-trash-item]")
      .trigger("click");
    expect(wrapper.find(".dialog-warning").text()).toBe("永久删除后无法恢复。");
    expect(
      calls(fetchMock, "DELETE", "/api/chat/trash/writer/trashed-1"),
    ).toBe(0);

    await wrapper
      .find('[data-confirm-danger="permanent-delete-session"]')
      .trigger("click");
    await flushPromises();

    expect(calls(fetchMock, "DELETE", "/api/chat/trash/writer/trashed-1")).toBe(1);
    expect(wrapper.findAll(".trash-item")).toHaveLength(1);

    await wrapper.find("[data-clear-trash]").trigger("click");
    expect(wrapper.find("#danger-dialog-title").text()).toBe("清空回收站？");
    expect(calls(fetchMock, "DELETE", "/api/chat/trash")).toBe(0);
    await wrapper.find('[data-confirm-danger="clear-trash"]').trigger("click");
    await flushPromises();

    expect(calls(fetchMock, "DELETE", "/api/chat/trash")).toBe(1);
    expect(wrapper.find("[data-trash-empty]").text()).toBe("回收站为空");
  });

  it("回收站为空时显示空状态并禁用清空按钮", async () => {
    mockFetch({
      "GET /api/chat/trash": () => jsonResponse({ items: [] }),
    });
    const { wrapper } = await mountApp("/trash");

    expect(wrapper.find("[data-trash-empty]").text()).toBe("回收站为空");
    expect(wrapper.find("[data-clear-trash]").attributes("disabled")).toBeDefined();
  });

  it("加载失败显示错误与重试", async () => {
    let attempts = 0;
    mockFetch({
      "GET /api/chat/trash": () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "LIST_CHAT_TRASH_FAILED", message: "读取失败。" } },
            500,
          );
        }
        return jsonResponse({ items: trashFixture() });
      },
    });
    const { wrapper } = await mountApp("/trash");

    expect(wrapper.find(".trash-state.is-error").text()).toContain("读取失败。");
    await wrapper.find("[data-retry-trash]").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".trash-item")).toHaveLength(2);
  });
});
