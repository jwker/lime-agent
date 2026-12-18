import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import AgentCreateView from "../src/views/AgentCreateView.vue";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const meta = {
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

const createdDetail = {
  config: {
    id: "created",
    name: "新 Agent",
    description: "描述",
    model: "anthropic/claude-sonnet-5",
    thinking: "high",
    tools: ["read", "custom_tool"],
    prompt: "新提示词。",
    promptMode: "replace",
    extensions: [],
    skills: [],
    kind: "tool",
    runtime: "pi-sdk",
  },
  unknownFields: {},
  warnings: [],
};

async function mountCreate(): Promise<{
  wrapper: VueWrapper;
  router: Router;
}> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { template: "<div>home</div>" } },
      { path: "/agents/new", component: AgentCreateView },
      { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    ],
  });
  await router.push("/agents/new");
  await router.isReady();
  const wrapper = mount(AgentCreateView, { global: { plugins: [router] } });
  return { wrapper, router };
}

async function mountWithMeta(
  fetchMock: ReturnType<typeof vi.fn>,
): Promise<{ wrapper: VueWrapper; router: Router }> {
  vi.stubGlobal("fetch", fetchMock);
  const mounted = await mountCreate();
  await flushPromises();
  return mounted;
}

describe("AgentCreateView", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("加载元数据并显示创建表单字段、默认值，隐藏扩展和技能字段", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse(meta),
    );
    const { wrapper } = await mountWithMeta(fetchMock);

    expect(fetchMock.mock.calls[0][0]).toBe("/api/meta");
    const text = wrapper.text();
    for (const label of [
      "id",
      "名称",
      "描述",
      "模型",
      "推理强度",
      "提示词",
      "提示词模式",
      "内置工具",
      "自定义工具",
      "Agent 类型",
      "运行方式",
      "输入模式",
      "输出模式",
    ]) {
      expect(text).toContain(label);
    }

    expect(wrapper.find('input[name="id"]').element).toHaveProperty("value", "");
    expect(wrapper.find('input[name="name"]').element).toHaveProperty("value", "");
    expect(wrapper.find('input[name="description"]').element).toHaveProperty(
      "value",
      "",
    );
    expect(wrapper.find('input[name="model"]').element).toHaveProperty(
      "value",
      "anthropic/claude-sonnet-5",
    );
    expect(wrapper.find('select[name="thinking"]').element).toHaveProperty(
      "value",
      "medium",
    );
    expect(wrapper.find('textarea[name="prompt"]').element).toHaveProperty(
      "value",
      "",
    );
    expect(
      wrapper.find('input[name="promptMode"][value="append"]').element,
    ).toHaveProperty("checked", true);
    expect(wrapper.find('select[name="kind"]').element).toHaveProperty(
      "value",
      "conversational",
    );
    expect(wrapper.find('select[name="runtime"]').element).toHaveProperty(
      "value",
      "pi-cli",
    );

    const tools = wrapper.findAll('input[name="tools"]');
    expect(tools).toHaveLength(meta.builtinTools.length);
    const checkedTools = tools
      .filter((input) => (input.element as HTMLInputElement).checked)
      .map((input) => (input.element as HTMLInputElement).value);
    expect(checkedTools).toEqual(meta.defaultTools);

    expect(wrapper.find('[name="extensions"]').exists()).toBe(false);
    expect(wrapper.find('[name="skills"]').exists()).toBe(false);
    expect(text).not.toContain("扩展路径");
    expect(text).not.toContain("技能路径");
    expect(text).not.toContain("工作目录");
    expect(text).toContain("创建后");
    expect(text).toContain("编辑页");
  });

  it("缺少必填字段时不提交并显示字段错误", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse(meta),
    );
    const { wrapper, router } = await mountWithMeta(fetchMock);

    await wrapper.find('input[name="id"]').setValue("");
    await wrapper.find('input[name="model"]').setValue("");
    await wrapper.find('textarea[name="prompt"]').setValue("   ");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("id 不能为空。");
    expect(wrapper.text()).toContain("模型不能为空。");
    expect(wrapper.text()).toContain("提示词不能为空。");
    expect(wrapper.findAll(".hint.is-error").length).toBeGreaterThanOrEqual(3);
    expect(router.currentRoute.value.fullPath).toBe("/agents/new");
  });

  it("输入输出模式 JSON 解析失败时在字段旁提示并阻止提交", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse(meta),
    );
    const { wrapper } = await mountWithMeta(fetchMock);

    await wrapper.find('input[name="id"]').setValue("demo");
    await wrapper.find('textarea[name="prompt"]').setValue("提示词");
    await wrapper.find('textarea[name="inputSchema"]').setValue("{ invalid");
    await wrapper.find('textarea[name="outputSchema"]').setValue("[]");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const text = wrapper.text();
    expect(text).toContain("JSON 解析失败");
    expect(text).toContain("必须是 JSON 对象。");
    expect(wrapper.findAll(".hint.is-error").length).toBeGreaterThanOrEqual(2);
  });

  it("提交时显示加载状态，成功后进入新 Agent 详情页", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(meta))
      .mockReturnValueOnce(pending);
    const { wrapper, router } = await mountWithMeta(fetchMock);

    await wrapper.find('input[name="id"]').setValue("created");
    await wrapper.find('input[name="name"]').setValue("新 Agent");
    await wrapper.find('input[name="description"]').setValue("描述");
    await wrapper.find('select[name="thinking"]').setValue("high");
    await wrapper
      .find('input[name="tools"][value="bash"]')
      .setValue(false);
    await wrapper.find('input[name="customTool"]').setValue("custom_tool");
    const addTool = wrapper
      .findAll("button")
      .find((button) => button.text() === "添加");
    expect(addTool).toBeDefined();
    await addTool!.trigger("click");
    await wrapper.find('textarea[name="prompt"]').setValue("新提示词。");
    await wrapper
      .find('input[name="promptMode"][value="replace"]')
      .setValue(true);
    await wrapper.find('select[name="kind"]').setValue("tool");
    await wrapper.find('select[name="runtime"]').setValue("pi-sdk");
    await wrapper
      .find('textarea[name="inputSchema"]')
      .setValue('{"type":"object"}');

    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const submitButton = wrapper.find('button[type="submit"]');
    expect(submitButton.attributes("disabled")).toBeDefined();
    expect(submitButton.text()).toContain("正在创建");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [path, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("/api/agents");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      id: "created",
      name: "新 Agent",
      description: "描述",
      icon: "🤖",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "edit", "write", "grep", "find", "ls", "custom_tool"],
      prompt: "新提示词。",
      promptMode: "replace",
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: { type: "object" },
    });

    release(jsonResponse({ agent: createdDetail }, 201));
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe("/agents/created");
  });

  it("服务端校验失败时显示中文错误和提示，并保留表单页面", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(meta))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "INVALID_MODEL",
              message: '模型格式非法："bad"，必须写成 provider/modelId。',
              hint: "例如 anthropic/claude-sonnet-5。",
            },
          },
          400,
        ),
      );
    const { wrapper, router } = await mountWithMeta(fetchMock);

    await wrapper.find('input[name="id"]').setValue("demo");
    await wrapper.find('input[name="model"]').setValue("bad");
    await wrapper.find('textarea[name="prompt"]').setValue("提示词");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain('模型格式非法："bad"');
    expect(wrapper.text()).toContain("例如 anthropic/claude-sonnet-5。");
    expect((wrapper.find('input[name="id"]').element as HTMLInputElement).value).toBe(
      "demo",
    );
    const submitButton = wrapper.find('button[type="submit"]');
    expect(submitButton.attributes("disabled")).toBeUndefined();
    expect(router.currentRoute.value.fullPath).toBe("/agents/new");
  });
});
