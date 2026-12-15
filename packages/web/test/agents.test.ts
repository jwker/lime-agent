import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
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
  {
    id: "analyst",
    name: "数据分析",
    description: "生成报表。",
    model: "moonshot/kimi-k2",
  },
];

async function mountList(): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: AgentListView },
      { path: "/agents/:id", component: AgentDetailView },
    ],
  });
  await router.push("/");
  await router.isReady();
  return mount(AgentListView, { global: { plugins: [router] } });
}

async function mountDetail(id = "demo"): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { template: "<div>home</div>" } },
      { path: "/agents/:id", component: AgentDetailView },
    ],
  });
  await router.push(`/agents/${id}`);
  await router.isReady();
  return mount(AgentDetailView, { global: { plugins: [router] } });
}

describe("AgentListView", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("加载中显示提示，加载后展示启动台网格和色块头像", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) => pending,
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = await mountList();
    expect(wrapper.text()).toContain("正在加载");

    release(jsonResponse({ agents: summaries }));
    await flushPromises();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/agents");
    expect(wrapper.findAll(".cell")).toHaveLength(3);
    expect(wrapper.text()).toContain("写作助手");
    expect(wrapper.text()).toContain("起草和改写中文长文。");
    expect(wrapper.text()).toContain("代码评审");

    const avatars = wrapper.findAll(".cell .avatar");
    expect(avatars).toHaveLength(3);
    expect(avatars[0].attributes("style")).toContain("--mk-bg");
    expect(avatars[0].attributes("style")).toContain("--mk-fg");

    const links = wrapper.findAll(".cell a");
    expect(links[0].attributes("href")).toBe("/agents/writer");
  });

  it("搜索框按名称、id、描述和模型过滤", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ agents: summaries })),
    );
    const wrapper = await mountList();
    await flushPromises();

    const search = wrapper.find('input[type="search"]');

    await search.setValue("写作");
    expect(wrapper.findAll(".cell")).toHaveLength(1);
    expect(wrapper.text()).toContain("写作助手");

    await search.setValue("CODER");
    expect(wrapper.findAll(".cell")).toHaveLength(1);
    expect(wrapper.text()).toContain("代码评审");

    await search.setValue("报表");
    expect(wrapper.findAll(".cell")).toHaveLength(1);
    expect(wrapper.text()).toContain("数据分析");

    await search.setValue("KIMI");
    expect(wrapper.findAll(".cell")).toHaveLength(1);
    expect(wrapper.text()).toContain("数据分析");

    await search.setValue("不存在的关键词");
    expect(wrapper.findAll(".cell")).toHaveLength(0);
    expect(wrapper.text()).toContain("没有匹配的 Agent");

    const clear = wrapper.findAll("button").find((button) => button.text() === "清除搜索");
    expect(clear).toBeDefined();
    await clear!.trigger("click");
    expect(wrapper.findAll(".cell")).toHaveLength(3);
  });

  it("空列表显示创建引导", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ agents: [] })),
    );
    const wrapper = await mountList();
    await flushPromises();

    expect(wrapper.text()).toContain("还没有 Agent");
    expect(wrapper.text()).toContain("lime new");
  });

  it("加载失败显示错误并可重试", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "服务器内部错误。" } },
          500,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ agents: summaries }));
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = await mountList();
    await flushPromises();

    expect(wrapper.text()).toContain("服务器内部错误。");
    const retry = wrapper.findAll("button").find((button) => button.text() === "重试");
    expect(retry).toBeDefined();

    await retry!.trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".cell")).toHaveLength(3);
  });
});

describe("AgentDetailView", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("展示完整配置、警告和只读未知字段，不显示工作目录", async () => {
    const detail = {
      config: {
        id: "demo",
        name: "演示 Agent",
        description: "演示描述",
        model: "anthropic/claude-sonnet-5",
        thinking: "high",
        tools: ["read", "git_diff"],
        prompt: "演示提示词。",
        promptMode: "replace",
        extensions: ["extensions/a.ts"],
        skills: ["skills/demo/SKILL.md"],
        kind: "tool",
        runtime: "pi-sdk",
        inputSchema: { type: "object", properties: { text: { type: "string" } } },
        outputSchema: { type: "object" },
      },
      unknownFields: { memory: { enabled: true, scope: "workspace" } },
      warnings: [
        'agent.json 含未知字段 "memory"，已原样保留。',
        '工具 "git_diff" 不是内置工具，将按自定义工具保留。',
      ],
    };
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ agent: detail }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = await mountDetail("demo");
    await flushPromises();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/agents/demo");
    const text = wrapper.text();
    for (const label of [
      "模型",
      "推理强度",
      "工具",
      "提示词",
      "提示词模式",
      "扩展",
      "技能",
      "Agent 类型",
      "运行方式",
      "输入模式",
      "输出模式",
    ]) {
      expect(text).toContain(label);
    }
    for (const value of [
      "演示 Agent",
      "演示描述",
      "anthropic/claude-sonnet-5",
      "high",
      "read",
      "git_diff",
      "演示提示词。",
      "replace",
      "extensions/a.ts",
      "skills/demo/SKILL.md",
      "pi-sdk",
      '"type": "object"',
    ]) {
      expect(text).toContain(value);
    }

    const warnings = wrapper.findAll(".notice-warn");
    expect(warnings).toHaveLength(2);
    expect(warnings[0].text()).toContain("未知字段");
    expect(warnings[1].text()).toContain("git_diff");

    const codeBlocks = wrapper.findAll("pre.code").map((node) => node.text());
    expect(codeBlocks.some((code) => code.includes('"memory": {'))).toBe(true);
    expect(codeBlocks.some((code) => code.includes('"enabled": true'))).toBe(true);
    expect(text).toContain("保存时会原样保留");
    expect(text).not.toContain("工作目录");
  });

  it("Agent 不存在时展示错误并返回列表", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "AGENT_NOT_FOUND",
              message: 'Agent "missing" 不存在。',
            },
          },
          404,
        ),
      ),
    );
    const wrapper = await mountDetail("missing");
    await flushPromises();

    expect(wrapper.text()).toContain('Agent "missing" 不存在。');
    const back = wrapper.findAll("a").find((link) => link.text().includes("返回"));
    expect(back).toBeDefined();
  });
});
