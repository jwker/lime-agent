import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type Router,
} from "vue-router";
import { routes as appRoutes } from "../src/router.js";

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
    description: "写作助手描述",
    model: "anthropic/claude-sonnet-5",
    icon: "🦊",
  },
  {
    id: "legacy",
    name: "旧助手",
    description: "旧助手描述",
    model: "openai/gpt-5.1",
  },
];

function agentConfig(id: string, name: string, icon?: string) {
  return {
    id,
    name,
    description: `${name}描述`,
    ...(icon === undefined ? {} : { icon }),
    model: "anthropic/claude-sonnet-5",
    thinking: "high",
    tools: ["read"],
    prompt: "演示提示词。",
    promptMode: "append",
    extensions: [],
    skills: [],
    kind: "conversational",
    runtime: "pi-cli",
  };
}

function baseHandlers(): Record<
  string,
  (url: string, method: string, init?: RequestInit) => Response
> {
  return {
    "GET /api/agents": () => jsonResponse({ agents: summaries }),
    "GET /api/agents/writer": () =>
      jsonResponse({
        agent: {
          config: agentConfig("writer", "写作助手", "🦊"),
          unknownFields: {},
          warnings: [],
        },
      }),
    "GET /api/agents/legacy": () =>
      jsonResponse({
        agent: {
          config: agentConfig("legacy", "旧助手"),
          unknownFields: {},
          warnings: [],
        },
      }),
    "GET /api/chat/sessions": () => jsonResponse({ sessions: [] }),
  };
}

function mockFetch(
  handlers: Record<string, (url: string, method: string, init?: RequestInit) => Response>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = init?.method ?? "GET";
      const handler = handlers[`${method} ${url}`];
      if (handler === undefined) {
        throw new Error(`unexpected request ${method} ${url}`);
      }
      return handler(url, method, init);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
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

describe("Web Agent 图标展示", () => {
  it("Agent 列表侧栏与详情头部显示已保存 icon，旧 Agent 显示一致的回退 icon", async () => {
    mockFetch(baseHandlers());

    const list = await mountApp("/agents");
    expect(
      list.wrapper.find('[data-agent-nav-id="writer"] .avatar').text(),
    ).toBe("🦊");
    // legacy 的 FNV-1a 32 位哈希取模池（✨🧭🔍🧪🎯🌱⚡🧩）后落到 ⚡。
    expect(
      list.wrapper.find('[data-agent-nav-id="legacy"] .avatar').text(),
    ).toBe("⚡");

    const writerDetail = await mountApp("/agents/writer");
    expect(writerDetail.wrapper.find(".detail-head .avatar").text()).toBe(
      "🦊",
    );

    const legacyDetail = await mountApp("/agents/legacy");
    expect(legacyDetail.wrapper.find(".detail-head .avatar").text()).toBe(
      "⚡",
    );
  });

  it("新会话 Agent 选择器显示已保存 icon 与旧 Agent 回退 icon", async () => {
    mockFetch(baseHandlers());
    const { wrapper } = await mountApp("/");
    await wrapper.find("[data-new-session]").trigger("click");
    await flushPromises();

    const picker = wrapper.find("[data-agent-picker]");
    expect(picker.exists()).toBe(true);
    expect(
      picker.find('[data-pick-agent-id="writer"] .avatar').text(),
    ).toBe("🦊");
    expect(
      picker.find('[data-pick-agent-id="legacy"] .avatar').text(),
    ).toBe("⚡");
  });

  it("会话页当前 Agent 面板显示已保存 icon 与旧 Agent 回退 icon", async () => {
    mockFetch(baseHandlers());

    const writerChat = await mountApp("/agents/writer/chat");
    await writerChat.wrapper.find("[data-agent-panel-toggle]").trigger("click");
    await flushPromises();
    expect(
      writerChat.wrapper.find("[data-agent-panel-avatar]").text(),
    ).toBe("🦊");

    const legacyChat = await mountApp("/agents/legacy/chat");
    await legacyChat.wrapper.find("[data-agent-panel-toggle]").trigger("click");
    await flushPromises();
    expect(
      legacyChat.wrapper.find("[data-agent-panel-avatar]").text(),
    ).toBe("⚡");
  });
});
