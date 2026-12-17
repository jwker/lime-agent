import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import AgentDetailView from "../src/views/AgentDetailView.vue";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
