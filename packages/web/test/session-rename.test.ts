import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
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
      // 旧服务端缺少 nameSource，应按 default 处理。
      createdAt: "2026-12-15T10:00:00",
      running: true,
      agent: { id: "coder", name: "代码评审" },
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

function countCalls(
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
    return String((init as RequestInit | undefined)?.method ?? "GET") === method && target === url;
  }).length;
}

function patchCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(
      ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
    )
    .map(([input, init]) => ({
      url: String(input),
      body: JSON.parse(String((init as RequestInit).body)) as unknown,
    }));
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
    {
      global: { plugins: [router] },
      attachTo: document.body,
    },
  );
  wrappers.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

function rows(wrapper: VueWrapper) {
  return wrapper.findAll(".chat-session-row");
}

function rowByName(wrapper: VueWrapper, name: string) {
  const row = rows(wrapper).find(
    (entry) =>
      entry.find(".chat-session-name").exists() &&
      entry.find(".chat-session-name").text() === name,
  );
  if (row === undefined) throw new Error(`row not found: ${name}`);
  return row;
}

function editor(wrapper: VueWrapper) {
  return wrapper.find("[data-session-rename-editor]");
}

function nameInput(wrapper: VueWrapper) {
  return wrapper.find<HTMLInputElement>("[data-session-name-input]");
}

function renameResponse(
  input: {
    id: string;
    name: string;
    nameSource?: string;
    createdAt?: string;
    running?: boolean;
  },
) {
  return jsonResponse({
    session: {
      id: input.id,
      name: input.name,
      nameSource: input.nameSource ?? "custom",
      createdAt: input.createdAt ?? "2026-12-16T10:00:00",
      running: input.running ?? false,
    },
  });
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

describe("Web 端会话重命名", () => {
  it("首页与会话页侧栏行的重命名按钮内嵌在会话项内且不嵌套原生交互元素", async () => {
    const sessions = sessionsFixture();
    mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
    });

    const home = await mountApp("/");
    const homeRows = rows(home.wrapper);
    expect(homeRows).toHaveLength(2);
    for (const row of homeRows) {
      const select = row.find(".chat-session-item");
      const rename = row.find("[data-rename-session]");
      expect(select.exists()).toBe(true);
      expect(rename.exists()).toBe(true);
      expect(select.find("[data-rename-session]").exists()).toBe(true);
      expect(row.findAll("button button")).toHaveLength(0);
      expect(rename.attributes("aria-label")).toContain("重命名");
      expect(rename.attributes("type")).toBe("button");
      (rename.element as HTMLButtonElement).focus();
      expect(document.activeElement).toBe(rename.element);
    }
    expect(homeRows[0]!.find("[data-rename-session]").attributes("aria-label")).toBe(
      "重命名会话：写作会话",
    );
    await homeRows[0]!.find("[data-rename-session]").trigger("click");
    await nextTick();
    expect(editor(home.wrapper).exists()).toBe(true);
    expect(home.router.currentRoute.value.path).toBe("/");
    home.wrapper.unmount();
    wrappers.pop();

    const chat = await mountApp("/agents/writer/chat/s1");
    const chatRows = rows(chat.wrapper);
    expect(chatRows).toHaveLength(2);
    for (const row of chatRows) {
      const select = row.find(".chat-session-item");
      expect(select.exists()).toBe(true);
      const rename = row.find("[data-rename-session]");
      expect(rename.exists()).toBe(true);
      expect(select.find("[data-rename-session]").exists()).toBe(true);
      expect(row.findAll("button button")).toHaveLength(0);
    }
  });

  it("点击重命名进入原地编辑并预填聚焦；Enter 保存只更新对应会话且保持顺序不重载", async () => {
    let sessionsFetchCount = 0;
    const sessions = sessionsFixture();
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => {
        sessionsFetchCount += 1;
        return jsonResponse({ sessions });
      },
      "PATCH /api/agents/writer/chat/sessions/s1": () =>
        renameResponse({ id: "s1", name: "新写作 名称", nameSource: "custom" }),
    });

    const { wrapper } = await mountApp("/");
    expect(sessionsFetchCount).toBe(1);

    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();

    const input = nameInput(wrapper);
    expect(input.exists()).toBe(true);
    expect(input.element.value).toBe("写作会话");
    expect(document.activeElement).toBe(input.element);
    expect(
      wrapper.find<HTMLButtonElement>("[data-save-session-name]").element.disabled,
    ).toBe(true);
    expect(wrapper.find("[data-restore-session-name]").exists()).toBe(true);

    await input.setValue("  新写作  名称  ");
    expect(
      wrapper.find<HTMLButtonElement>("[data-save-session-name]").element.disabled,
    ).toBe(false);
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();

    expect(patchCalls(fetchMock)).toEqual([
      {
        url: "/api/agents/writer/chat/sessions/s1",
        body: { name: "新写作 名称" },
      },
    ]);
    expect(editor(wrapper).exists()).toBe(false);
    const names = rows(wrapper).map((row) =>
      row.find(".chat-session-name").text(),
    );
    expect(names).toEqual(["新写作 名称", "评审会话"]);
    expect(sessionsFetchCount).toBe(1);
  });

  it("输入框失去焦点时保存，按 Esc 或点击取消不发送请求", async () => {
    const sessions = sessionsFixture();
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "PATCH /api/agents/coder/chat/sessions/s2": () =>
        renameResponse({
          id: "s2",
          name: "失焦保存名称",
          nameSource: "custom",
          createdAt: "2026-12-15T10:00:00",
          running: true,
        }),
    });
    const { wrapper } = await mountApp("/");

    await rowByName(wrapper, "评审会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("失焦保存名称");
    await nameInput(wrapper).trigger("blur");
    await flushPromises();

    expect(patchCalls(fetchMock)).toEqual([
      {
        url: "/api/agents/coder/chat/sessions/s2",
        body: { name: "失焦保存名称" },
      },
    ]);
    expect(rowByName(wrapper, "失焦保存名称").exists()).toBe(true);

    // Esc 取消。
    await rowByName(wrapper, "失焦保存名称")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("不应保存一");
    await nameInput(wrapper).trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(editor(wrapper).exists()).toBe(false);
    expect(rowByName(wrapper, "失焦保存名称").exists()).toBe(true);
    expect(patchCalls(fetchMock)).toHaveLength(1);

    // 点击取消（焦点移入按钮不触发失焦保存）。
    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("不应保存二");
    const cancel = wrapper.find<HTMLButtonElement>(
      "[data-cancel-session-rename]",
    );
    cancel.element.focus();
    await nameInput(wrapper).trigger("blur", { relatedTarget: cancel.element });
    await cancel.trigger("click");
    await flushPromises();
    expect(editor(wrapper).exists()).toBe(false);
    expect(rowByName(wrapper, "写作会话").exists()).toBe(true);
    expect(patchCalls(fetchMock)).toHaveLength(1);
  });

  it("空值、纯空白和超过 80 字显示中文提示且阻止提交；未改动时保存禁用", async () => {
    const sessions = sessionsFixture();
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
    });
    const { wrapper } = await mountApp("/");

    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    const input = nameInput(wrapper);
    const save = () => wrapper.find<HTMLButtonElement>("[data-save-session-name]");
    const errorText = () => wrapper.find("[data-session-name-error]").text();

    await input.setValue("");
    expect(errorText()).toContain("不能为空");
    expect(save().element.disabled).toBe(true);
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();

    await input.setValue("   \n\t ");
    expect(errorText()).toContain("不能为空");
    expect(save().element.disabled).toBe(true);

    await input.setValue("x".repeat(81));
    expect(errorText()).toContain("80");
    expect(save().element.disabled).toBe(true);
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();

    // 80 个 Unicode 码点（emoji）合法。
    await input.setValue("🐻".repeat(80));
    expect(wrapper.find("[data-session-name-error]").exists()).toBe(false);
    expect(save().element.disabled).toBe(false);

    // 规范化后与当前名称相同：禁用且不发送请求。
    await input.setValue("  写作会话  ");
    expect(wrapper.find("[data-session-name-error]").exists()).toBe(false);
    expect(save().element.disabled).toBe(true);
    await input.trigger("keydown", { key: "Enter" });
    await input.trigger("blur");
    await flushPromises();
    expect(patchCalls(fetchMock)).toHaveLength(0);
    expect(editor(wrapper).exists()).toBe(true);
    await wrapper.find("[data-cancel-session-rename]").trigger("click");
    await nextTick();
    expect(
      rows(wrapper).map((row) => row.find(".chat-session-name").text()),
    ).toEqual(["写作会话", "评审会话"]);
  });

  it("仅自定义名称显示恢复默认名称，点击发送 null 并在成功后退出编辑", async () => {
    const sessions = sessionsFixture();
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "PATCH /api/agents/coder/chat/sessions/s2": () =>
        renameResponse({
          id: "s2",
          name: "恢复的名称",
          nameSource: "custom",
          createdAt: "2026-12-15T10:00:00",
          running: true,
        }),
      "PATCH /api/agents/writer/chat/sessions/s1": () =>
        renameResponse({
          id: "s1",
          name: "默认会话名称",
          nameSource: "default",
          createdAt: "2026-12-16T10:00:00",
        }),
    });
    const { wrapper } = await mountApp("/");

    // 缺少 nameSource 的旧数据按 default 处理，不显示恢复默认按钮。
    await rowByName(wrapper, "评审会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    expect(wrapper.find("[data-restore-session-name]").exists()).toBe(false);
    await wrapper.find("[data-cancel-session-rename]").trigger("click");
    await nextTick();

    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    const restore = wrapper.find("[data-restore-session-name]");
    expect(restore.exists()).toBe(true);
    expect(restore.text()).toBe("恢复默认名称");
    await restore.trigger("click");
    await flushPromises();

    expect(patchCalls(fetchMock)).toEqual([
      {
        url: "/api/agents/writer/chat/sessions/s1",
        body: { name: null },
      },
    ]);
    expect(editor(wrapper).exists()).toBe(false);
    expect(
      rows(wrapper).map((row) => row.find(".chat-session-name").text()),
    ).toEqual(["默认会话名称", "评审会话"]);

    // 恢复默认后再次编辑不再显示恢复默认按钮。
    await rowByName(wrapper, "默认会话名称")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    expect(wrapper.find("[data-restore-session-name]").exists()).toBe(false);
  });

  it("保存失败时保留编辑状态与输入，显示中文错误，列表保留旧名称", async () => {
    const sessions = sessionsFixture();
    let mode: "api" | "network" = "api";
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "PATCH /api/agents/writer/chat/sessions/s1": () => {
        if (mode === "network") {
          throw new TypeError("fetch failed");
        }
        return jsonResponse(
          {
            error: {
              code: "INVALID_SESSION_NAME",
              message: "会话名称过长：最多 80 个字符。",
              hint: "请将会话名称缩短到 80 个字符以内。",
            },
          },
          400,
        );
      },
    });
    const { wrapper } = await mountApp("/");

    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("待保存名称");
    await wrapper.find("[data-save-session-name]").trigger("click");
    await flushPromises();

    expect(editor(wrapper).exists()).toBe(true);
    expect(nameInput(wrapper).element.value).toBe("待保存名称");
    expect(wrapper.find("[data-session-name-error]").text()).toContain(
      "会话名称过长",
    );
    expect(wrapper.find("[data-session-name-error]").text()).toContain("缩短");

    mode = "network";
    await nameInput(wrapper).setValue("网络失败名称");
    await wrapper.find("[data-save-session-name]").trigger("click");
    await flushPromises();

    expect(editor(wrapper).exists()).toBe(true);
    expect(wrapper.find("[data-session-name-error]").text()).toContain(
      "无法连接服务器",
    );
    expect(patchCalls(fetchMock)).toHaveLength(2);

    await wrapper.find("[data-cancel-session-rename]").trigger("click");
    await nextTick();
    expect(rowByName(wrapper, "写作会话").exists()).toBe(true);
    expect(
      rows(wrapper).some(
        (row) => row.find(".chat-session-name").text() === "待保存名称",
      ),
    ).toBe(false);
  });

  it("首页跨 Agent 列表按 agent.id 与会话 id 匹配更新", async () => {
    const sessions = [
      {
        id: "same",
        name: "写作同名会话",
        nameSource: "default",
        createdAt: "2026-12-16T10:00:00",
        running: false,
        agent: { id: "writer", name: "写作助手" },
      },
      {
        id: "same",
        name: "评审同名会话",
        nameSource: "default",
        createdAt: "2026-12-15T10:00:00",
        running: false,
        agent: { id: "coder", name: "代码评审" },
      },
    ];
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => jsonResponse({ sessions }),
      "PATCH /api/agents/coder/chat/sessions/same": () =>
        renameResponse({
          id: "same",
          name: "评审新名称",
          nameSource: "custom",
          createdAt: "2026-12-15T10:00:00",
        }),
    });
    const { wrapper } = await mountApp("/");

    const coderRow = rows(wrapper).find(
      (row) =>
        row.find('[data-session-agent-id="coder"]').exists() &&
        row.find('[data-session-id="same"]').exists(),
    );
    await coderRow!.find("[data-rename-session]").trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("评审新名称");
    await wrapper.find("[data-save-session-name]").trigger("click");
    await flushPromises();

    expect(patchCalls(fetchMock)).toEqual([
      {
        url: "/api/agents/coder/chat/sessions/same",
        body: { name: "评审新名称" },
      },
    ]);
    const names = rows(wrapper).map((row) =>
      row.find(".chat-session-name").text(),
    );
    expect(names).toEqual(["写作同名会话", "评审新名称"]);
  });

  it("会话页侧栏重命名更新当前列表且不重载会话", async () => {
    const sessions = sessionsFixture();
    let sessionsFetchCount = 0;
    const fetchMock = mockFetch({
      "GET /api/chat/sessions": () => {
        sessionsFetchCount += 1;
        return jsonResponse({ sessions });
      },
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
      "GET /api/agents/writer/chat/sessions/s1/messages": () =>
        jsonResponse({ items: [], running: false }),
      "PATCH /api/agents/writer/chat/sessions/s1": () =>
        renameResponse({ id: "s1", name: "会话页新名称", nameSource: "custom" }),
    });
    const { wrapper } = await mountApp("/agents/writer/chat/s1");
    expect(sessionsFetchCount).toBe(1);

    await rowByName(wrapper, "写作会话")
      .find("[data-rename-session]")
      .trigger("click");
    await nextTick();
    await nameInput(wrapper).setValue("会话页新名称");
    await nameInput(wrapper).trigger("keydown", { key: "Enter" });
    await flushPromises();

    expect(patchCalls(fetchMock)).toEqual([
      {
        url: "/api/agents/writer/chat/sessions/s1",
        body: { name: "会话页新名称" },
      },
    ]);
    expect(sessionsFetchCount).toBe(1);
    expect(wrapper.find(".chat-session-item.is-active .chat-session-name").text()).toBe(
      "会话页新名称",
    );
  });

  it("新建会话没有会话 id 时不显示重命名入口", async () => {
    mockFetch({
      "GET /api/chat/sessions": () =>
        jsonResponse({
          sessions: [
            {
              id: "",
              name: "尚未落盘的新会话",
              nameSource: "default",
              createdAt: "2026-12-16T10:00:00",
              running: true,
              agent: { id: "writer", name: "写作助手" },
            },
          ],
        }),
      "GET /api/agents/writer": () =>
        jsonResponse(agentDetail("writer", "写作助手")),
    });
    const { wrapper } = await mountApp("/agents/writer/chat");

    expect(wrapper.find("[data-empty-chat]").exists()).toBe(true);
    const row = rows(wrapper)[0]!;
    expect(row.find(".chat-session-item").exists()).toBe(true);
    expect(row.find("[data-rename-session]").exists()).toBe(false);
  });
});
