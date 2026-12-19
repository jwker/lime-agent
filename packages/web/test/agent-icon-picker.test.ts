import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type Router,
} from "vue-router";
import type { AgentMeta } from "../src/api/types.js";
import {
  AGENT_ICON_PRESET_GROUPS,
  validateAgentIconInput,
} from "../src/lib/agent-icon.js";
import { routes as appRoutes } from "../src/router.js";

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

function agentConfig(
  id: string,
  name: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    description: `${name}描述`,
    model: "anthropic/claude-sonnet-5",
    thinking: "medium",
    tools: ["read"],
    prompt: "演示提示词。",
    promptMode: "append",
    extensions: [],
    skills: [],
    kind: "conversational",
    runtime: "pi-cli",
    ...overrides,
  };
}

function agentDetail(config: Record<string, unknown>) {
  return { config, unknownFields: {}, warnings: [] };
}

function summaryFromConfig(config: Record<string, unknown>) {
  return {
    id: String(config.id),
    name: String(config.name),
    description: String(config.description),
    model: String(config.model),
    ...(typeof config.icon === "string" ? { icon: config.icon } : {}),
  };
}

type Handler = (
  url: string,
  method: string,
  init?: RequestInit,
) => Response | undefined;

function mockFetch(handler: Handler): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = init?.method ?? "GET";
      const response = handler(url, method, init);
      if (response === undefined) {
        throw new Error(`unexpected request ${method} ${url}`);
      }
      return response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function bodyOf(call: unknown[] | undefined): Record<string, unknown> {
  return JSON.parse(String((call?.[1] as RequestInit | undefined)?.body));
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

function iconField(wrapper: VueWrapper) {
  return wrapper.find("[data-icon-field]");
}

function previewEmoji(wrapper: VueWrapper): string {
  return iconField(wrapper).find("[data-icon-preview] .avatar").text();
}

async function fillRequiredCreateFields(
  wrapper: VueWrapper,
  id = "created",
): Promise<void> {
  await wrapper.find('input[name="id"]').setValue(id);
  await wrapper.find('input[name="name"]').setValue("新 Agent");
  await wrapper.find('textarea[name="prompt"]').setValue("新提示词。");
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

describe("Web Agent 图标选择：新建", () => {
  it("默认预选 🤖，直接提交把 🤖 写入 POST 请求并更新侧栏与详情", async () => {
    let agents: ReturnType<typeof summaryFromConfig>[] = [
      {
        id: "writer",
        name: "写作助手",
        description: "写作助手描述",
        model: "anthropic/claude-sonnet-5",
        icon: "🦊",
      },
    ];
    let createdConfig: Record<string, unknown> | undefined;
    const fetchMock = mockFetch((url, method, init) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdConfig = agentConfig("created", String(body.name), body);
        agents = [...agents, summaryFromConfig(createdConfig)];
        return jsonResponse({ agent: agentDetail(createdConfig) }, 201);
      }
      if (url === "/api/agents/created" && method === "GET") {
        return jsonResponse({ agent: agentDetail(createdConfig!) });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/new");
    const field = iconField(wrapper);
    expect(field.exists()).toBe(true);
    expect(field.text()).toContain("图标");
    expect(previewEmoji(wrapper)).toBe("🤖");
    expect(wrapper.findAll("[data-icon-option]")).toHaveLength(728);
    expect(
      wrapper.find('[data-icon-option="🤖"]').attributes("aria-pressed"),
    ).toBe("true");
    expect(wrapper.find('select[name="kind"]').exists()).toBe(true);
    const baseSection = wrapper
      .findAll(".form-section")
      .find((section) => section.find("h3").text() === "基础");
    expect(baseSection?.find("[data-icon-field]").exists()).toBe(true);

    await fillRequiredCreateFields(wrapper);
    await wrapper.find("form").trigger("submit");
    await flushPromises();
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(postCall).toBeDefined();
    const body = bodyOf(postCall);
    expect(body.id).toBe("created");
    expect(body.icon).toBe("🤖");
    expect(router.currentRoute.value.fullPath).toBe("/agents/created");
    expect(
      wrapper.find('[data-agent-nav-id="created"] .avatar').text(),
    ).toBe("🤖");
    expect(wrapper.find(".detail-head .avatar").text()).toBe("🤖");
  });

  it("点击预设或输入合法自定义 Emoji 会立即更新预览并随提交发送", async () => {
    let createdConfig: Record<string, unknown> | undefined;
    let agents: Record<string, unknown>[] = [];
    const fetchMock = mockFetch((url, method, init) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdConfig = agentConfig("created", String(body.name), body);
        agents = [summaryFromConfig(createdConfig)];
        return jsonResponse({ agent: agentDetail(createdConfig) }, 201);
      }
      if (url === "/api/agents/created" && method === "GET") {
        return jsonResponse({ agent: agentDetail(createdConfig!) });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents/new");
    const customInput = wrapper.find('input[name="icon"]');

    expect(
      wrapper.find('[data-icon-option="🤖"]').attributes("aria-pressed"),
    ).toBe("true");

    await wrapper.find('[data-icon-option="🦊"]').trigger("click");
    expect(previewEmoji(wrapper)).toBe("🦊");
    expect(
      wrapper.find('[data-icon-option="🦊"]').attributes("aria-pressed"),
    ).toBe("true");
    expect(
      wrapper.find('[data-icon-option="🤖"]').attributes("aria-pressed"),
    ).toBe("false");
    expect(iconField(wrapper).find("[data-current-icon]").text()).toContain(
      "🦊",
    );

    await customInput.setValue("🇨🇳");
    expect(previewEmoji(wrapper)).toBe("🇨🇳");
    expect(
      wrapper.find('[data-icon-option="🦊"]').attributes("aria-pressed"),
    ).toBe("false");
    expect(iconField(wrapper).find(".hint.is-error").exists()).toBe(false);

    await customInput.setValue("👩🏽‍💻");
    expect(previewEmoji(wrapper)).toBe("👩🏽‍💻");

    await customInput.setValue("  🐙  ");
    expect(previewEmoji(wrapper)).toBe("🐙");
    expect(iconField(wrapper).find(".hint.is-error").exists()).toBe(false);

    await fillRequiredCreateFields(wrapper);
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(bodyOf(postCall).icon).toBe("🐙");
    expect(createdConfig?.icon).toBe("🐙");
  });

  it("非法自定义输入显示中文提示、保持当前图标并阻止提交，重新选预设后可提交", async () => {
    let createdConfig: Record<string, unknown> | undefined;
    const fetchMock = mockFetch((url, method, init) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: [] });
      }
      if (url === "/api/agents" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdConfig = agentConfig("created", String(body.name), body);
        return jsonResponse({ agent: agentDetail(createdConfig) }, 201);
      }
      if (url === "/api/agents/created" && method === "GET") {
        return jsonResponse({ agent: agentDetail(createdConfig!) });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/new");
    await fillRequiredCreateFields(wrapper);
    await wrapper.find('[data-icon-option="🦊"]').trigger("click");
    const customInput = wrapper.find('input[name="icon"]');

    await customInput.setValue("   ");
    expect(previewEmoji(wrapper)).toBe("🦊");
    expect(iconField(wrapper).find(".hint.is-error").text()).toContain("空白");
    expect(customInput.attributes("aria-invalid")).toBe("true");

    await customInput.setValue("");
    expect(previewEmoji(wrapper)).toBe("🦊");
    expect(iconField(wrapper).find(".hint.is-error").text()).toContain(
      "不能为空",
    );

    await customInput.setValue("🦊🐼");
    expect(previewEmoji(wrapper)).toBe("🦊");
    expect(iconField(wrapper).find(".hint.is-error").text()).toContain("只能");

    await wrapper.find('input[name="name"]').setValue("仍然可编辑");
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("仍然可编辑");

    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === "/api/agents" &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe("/agents/new");
    expect(iconField(wrapper).find(".hint.is-error").text().length).toBeGreaterThan(
      0,
    );

    await wrapper.find('[data-icon-option="🐼"]').trigger("click");
    expect(previewEmoji(wrapper)).toBe("🐼");
    expect(iconField(wrapper).find(".hint.is-error").exists()).toBe(false);

    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents" &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(bodyOf(postCall).icon).toBe("🐼");
    expect(bodyOf(postCall).name).toBe("仍然可编辑");
  });
});

describe("Web Agent 图标选择：编辑", () => {
  it("回显已保存 icon，保存时随 PATCH 提交并更新侧栏与详情", async () => {
    let writerConfig: Record<string, unknown> = agentConfig("writer", "写作助手", {
      icon: "🦊",
    });
    let agents = [summaryFromConfig(writerConfig)];
    const fetchMock = mockFetch((url, method, init) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents/writer" && method === "GET") {
        return jsonResponse({ agent: agentDetail(writerConfig) });
      }
      if (url === "/api/agents/writer" && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        writerConfig = { ...writerConfig, ...body };
        agents = [summaryFromConfig(writerConfig)];
        return jsonResponse({ agent: agentDetail(writerConfig) });
      }
      return undefined;
    });

    const { wrapper, router } = await mountApp("/agents/writer/edit");

    expect(previewEmoji(wrapper)).toBe("🦊");
    expect(
      wrapper.find('[data-icon-option="🦊"]').attributes("aria-pressed"),
    ).toBe("true");
    const pageText = wrapper.text();
    expect(pageText).not.toContain("清空图标");
    expect(pageText).not.toContain("恢复默认");
    expect(pageText).not.toContain("重置图标");
    expect(
      wrapper
        .findAll("button")
        .some((button) => /清空|恢复默认|重置/.test(button.text())),
    ).toBe(false);

    await wrapper.find('[data-icon-option="🐼"]').trigger("click");
    expect(previewEmoji(wrapper)).toBe("🐼");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents/writer" &&
        (init as RequestInit | undefined)?.method === "PATCH",
    );
    expect(patchCall).toBeDefined();
    const body = bodyOf(patchCall);
    expect(body.icon).toBe("🐼");
    expect(body.id).toBeUndefined();
    expect(
      wrapper.find('[data-agent-nav-id="writer"] .avatar').text(),
    ).toBe("🐼");

    await wrapper.find('[data-agent-nav-id="writer"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/agents/writer");
    expect(wrapper.find(".detail-head .avatar").text()).toBe("🐼");
  });

  it("旧 Agent 编辑时回显按 id 计算的回退 Emoji，保存始终提交当前图标", async () => {
    let legacyConfig: Record<string, unknown> = agentConfig("legacy", "旧助手");
    let agents = [summaryFromConfig(legacyConfig)];
    const fetchMock = mockFetch((url, method, init) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents });
      }
      if (url === "/api/agents/legacy" && method === "GET") {
        return jsonResponse({ agent: agentDetail(legacyConfig) });
      }
      if (url === "/api/agents/legacy" && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        legacyConfig = { ...legacyConfig, ...body };
        agents = [summaryFromConfig(legacyConfig)];
        return jsonResponse({ agent: agentDetail(legacyConfig) });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents/legacy/edit");

    // legacy 的 FNV-1a 32 位哈希取模池后落到 ⚡。
    expect(previewEmoji(wrapper)).toBe("⚡");
    expect(
      wrapper.find('[data-icon-option="⚡"]').attributes("aria-pressed"),
    ).toBe("true");

    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents/legacy" &&
        (init as RequestInit | undefined)?.method === "PATCH",
    );
    expect(bodyOf(patchCall).icon).toBe("⚡");
    expect(
      wrapper.find('[data-agent-nav-id="legacy"] .avatar').text(),
    ).toBe("⚡");
  });
});

describe("Web Agent 图标选择：无障碍与键盘", () => {
  it("字段、分组、选中状态与当前图标有中文标签，预览不重复朗读，预设支持键盘选择", async () => {
    mockFetch((url, method) => {
      if (url === "/api/meta" && method === "GET") return jsonResponse(meta);
      if (url === "/api/agents" && method === "GET") {
        return jsonResponse({ agents: [] });
      }
      return undefined;
    });

    const { wrapper } = await mountApp("/agents/new");
    const field = iconField(wrapper);

    const label = field.find("label#icon-field-label");
    expect(label.exists()).toBe(true);
    expect(label.text()).toContain("图标");
    const group = field.find(
      '[role="group"][aria-labelledby="icon-field-label"]',
    );
    expect(group.exists()).toBe(true);

    const groups = field.findAll('[data-icon-group][role="group"]');
    expect(groups).toHaveLength(14);
    expect(
      groups.map((item) =>
        item.find(".agent-icon-group-label").text(),
      ),
    ).toEqual([
      "通用",
      "工作",
      "人物",
      "动物",
      "自然",
      "物品",
      "科技",
      "表情",
      "手势",
      "食物",
      "活动",
      "旅行",
      "符号",
      "旗帜",
    ]);
    for (const item of groups) {
      expect(item.attributes("aria-label")).toBeTruthy();
    }

    const allPresets = AGENT_ICON_PRESET_GROUPS.flatMap(
      (group) => group.icons,
    );
    expect(allPresets).toHaveLength(728);
    expect(new Set(allPresets).size).toBe(allPresets.length);
    for (const emoji of allPresets) {
      expect(validateAgentIconInput(emoji)).toEqual({ ok: true, icon: emoji });
    }

    const presets = field.findAll("[data-icon-option]");
    expect(presets).toHaveLength(728);
    for (const preset of presets) {
      expect(preset.element.tagName).toBe("BUTTON");
      expect(preset.attributes("type")).toBe("button");
      expect(preset.attributes("disabled")).toBeUndefined();
      expect(preset.attributes("tabindex")).not.toBe("-1");
      expect(preset.attributes("aria-label")).toMatch(/：/);
      expect(["true", "false"]).toContain(preset.attributes("aria-pressed"));
    }

    const current = field.find("[data-current-icon]");
    expect(current.exists()).toBe(true);
    expect(current.text()).toContain("当前图标");
    expect(current.text()).toContain("🤖");

    const preview = field.find("[data-icon-preview] .avatar");
    expect(preview.attributes("aria-hidden")).toBe("true");

    const customInput = field.find('input[name="icon"]');
    expect(customInput.element.tagName).toBe("INPUT");
    expect(customInput.attributes("aria-label")).toContain("自定义");
    expect(customInput.attributes("aria-label")).toContain("Emoji");
    expect(customInput.attributes("aria-describedby")).toBeTruthy();
    const describedBy = customInput.attributes("aria-describedby")!;
    expect(field.find(`#${describedBy}`).exists()).toBe(true);

    await field
      .find('[data-icon-option="🦊"]')
      .trigger("keydown", { key: "Enter" });
    expect(previewEmoji(wrapper)).toBe("🦊");

    await field
      .find('[data-icon-option="🐼"]')
      .trigger("keydown", { key: " " });
    expect(previewEmoji(wrapper)).toBe("🐼");

    await customInput.setValue("🦉🐙");
    expect(field.find(`#${describedBy}`).classes()).toContain("is-error");
    expect(customInput.attributes("aria-invalid")).toBe("true");
  });
});
