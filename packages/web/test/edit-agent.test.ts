import {
  flushPromises,
  mount,
  type DOMWrapper,
  type VueWrapper,
} from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from "vue-router";
import type { AgentMeta } from "../src/api/types.js";
import AgentForm from "../src/components/AgentForm.vue";
import AgentDetailView from "../src/views/AgentDetailView.vue";
import AgentEditView from "../src/views/AgentEditView.vue";
import AgentListView from "../src/views/AgentListView.vue";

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

const config = {
  id: "demo",
  name: "演示 Agent",
  description: "演示描述",
  model: "anthropic/claude-sonnet-5",
  thinking: "high" as const,
  tools: ["read", "custom_tool"],
  prompt: "演示提示词。",
  promptMode: "replace" as const,
  extensions: ["extensions/a.ts"],
  skills: ["skills/demo/SKILL.md"],
  kind: "tool" as const,
  runtime: "pi-sdk" as const,
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  outputSchema: { type: "object" },
};

function detail(overrides: Partial<typeof config> = {}, warnings: string[] = []) {
  return {
    config: { ...config, ...overrides },
    unknownFields: { memory: { enabled: true } },
    warnings,
  };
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

async function mountFormEdit(): Promise<VueWrapper> {
  return mount(AgentForm, {
    props: { meta, mode: "edit", initialConfig: config },
  });
}

async function mountView(
  component: typeof AgentEditView,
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

async function openCellMenu(cell: DOMWrapper<Element>): Promise<void> {
  vi.useFakeTimers();
  await cell.trigger("pointerdown", {
    pointerType: "touch",
    clientX: 30,
    clientY: 40,
  });
  vi.advanceTimersByTime(500);
  vi.useRealTimers();
  await nextTick();
  await flushPromises();
}

describe("AgentForm 编辑模式", () => {
  it("回填配置、id 只读，可增删扩展和技能并清空输入输出模式", async () => {
    const wrapper = await mountFormEdit();

    expect(
      (wrapper.find('input[name="id"]').element as HTMLInputElement).value,
    ).toBe("demo");
    expect(wrapper.find('input[name="id"]').attributes("readonly")).toBeDefined();
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("演示 Agent");
    expect(
      (wrapper.find('input[name="description"]').element as HTMLInputElement)
        .value,
    ).toBe("演示描述");
    expect(
      (wrapper.find('input[name="model"]').element as HTMLInputElement).value,
    ).toBe("anthropic/claude-sonnet-5");
    expect(
      (wrapper.find('select[name="thinking"]').element as HTMLSelectElement)
        .value,
    ).toBe("high");
    expect(
      (wrapper.find('textarea[name="prompt"]').element as HTMLTextAreaElement)
        .value,
    ).toBe("演示提示词。");
    expect(
      (
        wrapper.find('input[name="promptMode"][value="replace"]')
          .element as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (wrapper.find('select[name="kind"]').element as HTMLSelectElement).value,
    ).toBe("tool");
    expect(
      (wrapper.find('select[name="runtime"]').element as HTMLSelectElement)
        .value,
    ).toBe("pi-sdk");
    expect(
      (
        wrapper.find('input[name="tools"][value="read"]')
          .element as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        wrapper.find('input[name="tools"][value="bash"]')
          .element as HTMLInputElement
      ).checked,
    ).toBe(false);

    const extensionInputs = wrapper.findAll('input[name="extensions"]');
    expect(extensionInputs).toHaveLength(1);
    expect((extensionInputs[0].element as HTMLInputElement).value).toBe(
      "extensions/a.ts",
    );
    const skillInputs = wrapper.findAll('input[name="skills"]');
    expect(skillInputs).toHaveLength(1);
    expect((skillInputs[0].element as HTMLInputElement).value).toBe(
      "skills/demo/SKILL.md",
    );
    expect(
      (
        wrapper.find('textarea[name="inputSchema"]')
          .element as HTMLTextAreaElement
      ).value,
    ).toContain('"type": "object"');
    expect(
      (
        wrapper.find('textarea[name="outputSchema"]')
          .element as HTMLTextAreaElement
      ).value,
    ).toContain('"type": "object"');
    expect(wrapper.text()).toContain("extensions/ 目录内");
    expect(wrapper.text()).toContain("skills/ 目录内");
    expect(wrapper.find('button[type="submit"]').text()).toContain("保存 Agent");

    await wrapper.find('input[name="name"]').setValue("新名称");

    const addExtension = wrapper
      .findAll("button")
      .find((button) => button.text() === "添加扩展");
    expect(addExtension).toBeDefined();
    await addExtension!.trigger("click");
    const addedExtensionInputs = wrapper.findAll('input[name="extensions"]');
    expect(addedExtensionInputs).toHaveLength(2);
    await addedExtensionInputs[1].setValue("extensions/new.ts");
    await wrapper.find('button[aria-label="移除扩展 1"]').trigger("click");
    const remainingExtensions = wrapper.findAll('input[name="extensions"]');
    expect(remainingExtensions).toHaveLength(1);
    expect((remainingExtensions[0].element as HTMLInputElement).value).toBe(
      "extensions/new.ts",
    );

    const addSkill = wrapper
      .findAll("button")
      .find((button) => button.text() === "添加技能");
    await addSkill!.trigger("click");
    const addedSkillInputs = wrapper.findAll('input[name="skills"]');
    await addedSkillInputs[1].setValue("skills/new/SKILL.md");
    await wrapper.find('button[aria-label="移除技能 1"]').trigger("click");
    await wrapper.find('button[aria-label="移除技能 1"]').trigger("click");
    expect(wrapper.findAll('input[name="skills"]')).toHaveLength(0);

    await wrapper.find('textarea[name="inputSchema"]').setValue("");
    await wrapper.find('textarea[name="outputSchema"]').setValue("   ");
    await wrapper.find("form").trigger("submit");

    const payload = wrapper.emitted("update")?.[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(payload).toMatchObject({
      name: "新名称",
      description: "演示描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "custom_tool"],
      prompt: "演示提示词。",
      promptMode: "replace",
      extensions: ["extensions/new.ts"],
      skills: [],
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: null,
      outputSchema: null,
    });
    expect(payload).not.toHaveProperty("id");
  });

  it("输入输出模式 JSON 非法时提示并阻止更新", async () => {
    const wrapper = await mountFormEdit();

    await wrapper.find('textarea[name="inputSchema"]').setValue("{ invalid");
    await wrapper.find('textarea[name="outputSchema"]').setValue("[]");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.emitted("update")).toBeUndefined();
    const text = wrapper.text();
    expect(text).toContain("JSON 解析失败");
    expect(text).toContain("必须是 JSON 对象。");
  });
});

describe("AgentEditView 编辑与同步", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("加载并回填配置，保存同步失败时保留表单、提示并支持重新同步", async () => {
    const savedAgent = detail({ name: "已保存名称" }, ["保存后的警告。"]);
    const syncedConfig = {
      ...config,
      name: "已保存名称",
      extensions: ["extensions/new.ts"],
      skills: [],
    };
    const syncedAgent = {
      config: syncedConfig,
      unknownFields: { memory: { enabled: true } },
      warnings: ["同步后的警告。"],
    };
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/meta") return jsonResponse(meta);
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: detail({}, ["初始警告。"]) });
        }
        if (url === "/api/agents/demo" && method === "PATCH") {
          return jsonResponse({
            agent: savedAgent,
            syncError: {
              code: "RESOURCE_NOT_FOUND",
              message: "扩展路径不存在：extensions/new.ts",
              hint: "请检查扩展文件是否存在。",
            },
          });
        }
        if (url === "/api/agents/demo/sync" && method === "POST") {
          return jsonResponse({ agent: syncedAgent });
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentEditView, "/agents/demo/edit", [
      { path: "/agents/:id/edit", component: AgentEditView },
      { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    ]);
    await flushPromises();

    expect(wrapper.text()).toContain("编辑 Agent");
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("演示 Agent");
    expect(wrapper.find('input[name="id"]').attributes("readonly")).toBeDefined();

    await wrapper.find('input[name="name"]').setValue("已保存名称");
    const addExtension = wrapper
      .findAll("button")
      .find((button) => button.text() === "添加扩展");
    await addExtension!.trigger("click");
    const extensionInputs = wrapper.findAll('input[name="extensions"]');
    await extensionInputs[1].setValue("extensions/new.ts");
    await wrapper.find('button[aria-label="移除扩展 1"]').trigger("click");
    await wrapper.find('button[aria-label="移除技能 1"]').trigger("click");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/agents/demo" &&
        (init as RequestInit | undefined)?.method === "PATCH",
    );
    expect(patchCall).toBeDefined();
    const body = JSON.parse(
      String((patchCall![1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "已保存名称",
      extensions: ["extensions/new.ts"],
      skills: [],
      inputSchema: config.inputSchema,
      outputSchema: config.outputSchema,
    });
    expect(body).not.toHaveProperty("id");

    const text = wrapper.text();
    expect(text).toContain("配置已保存，但同步失败");
    expect(text).toContain("扩展路径不存在：extensions/new.ts");
    expect(text).toContain("请检查扩展文件是否存在。");
    expect(text).toContain("保存后的警告。");
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("已保存名称");
    const resync = wrapper.find("[data-resync]");
    expect(resync.text()).toContain("重新同步");

    await resync.trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agents/demo/sync",
      expect.objectContaining({ method: "POST" }),
    );
    expect(wrapper.text()).toContain("同步成功。");
    expect(wrapper.text()).not.toContain("配置已保存，但同步失败");
    expect(wrapper.text()).toContain("同步后的警告。");
    expect(wrapper.text()).not.toContain("保存后的警告。");
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("已保存名称");
  });

  it("保存成功刷新详情并清除旧提示，保存失败保留表单", async () => {
    const savedAgent = detail({ name: "保存后名称" }, ["更新后的警告。"]);
    let patchResponse: () => Response = () =>
      jsonResponse({ agent: savedAgent });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/meta") return jsonResponse(meta);
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: detail({}, ["旧警告。"]) });
        }
        if (url === "/api/agents/demo" && method === "PATCH") {
          return patchResponse();
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentEditView, "/agents/demo/edit", [
      { path: "/agents/:id/edit", component: AgentEditView },
      { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    ]);
    await flushPromises();

    await wrapper.find('input[name="name"]').setValue("保存后名称");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("保存成功。");
    expect(wrapper.text()).toContain("更新后的警告。");
    expect(wrapper.text()).not.toContain("旧警告。");

    patchResponse = () =>
      jsonResponse(
        {
          error: {
            code: "INVALID_MODEL",
            message: "模型格式非法。",
            hint: "请填写 provider/modelId。",
          },
        },
        400,
      );
    await wrapper.find('input[name="name"]').setValue("失败名称");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("模型格式非法。");
    expect(wrapper.text()).toContain("请填写 provider/modelId。");
    expect(
      (wrapper.find('input[name="name"]').element as HTMLInputElement).value,
    ).toBe("失败名称");
    expect(
      wrapper.find('button[type="submit"]').attributes("disabled"),
    ).toBeUndefined();
  });
});

describe("AgentDetailView 同步", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("点击同步显示加载状态，成功后刷新详情和警告", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let synced = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: detail({}, ["旧警告。"]) });
        }
        if (url === "/api/agents/demo/sync" && method === "POST") {
          synced = true;
          return pending;
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentDetailView, "/agents/demo", [
      { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
      { path: "/agents/:id", component: AgentDetailView },
    ]);
    await flushPromises();
    expect(wrapper.text()).toContain("旧警告。");

    await wrapper.find("[data-sync-agent]").trigger("click");
    expect(synced).toBe(true);
    const button = wrapper.find("[data-sync-agent]");
    expect(button.attributes("disabled")).toBeDefined();
    expect(button.text()).toContain("同步中");

    release(
      jsonResponse({
        agent: detail({ name: "同步后 Agent" }, ["新警告。"]),
      }),
    );
    await flushPromises();

    expect(wrapper.text()).toContain("同步成功。");
    expect(wrapper.text()).toContain("同步后 Agent");
    expect(wrapper.text()).toContain("新警告。");
    expect(wrapper.text()).not.toContain("旧警告。");
    expect(button.attributes("disabled")).toBeUndefined();
  });

  it("同步失败展示错误信息并保留当前详情", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents/demo" && method === "GET") {
          return jsonResponse({ agent: detail() });
        }
        if (url === "/api/agents/demo/sync" && method === "POST") {
          return jsonResponse(
            {
              error: {
                code: "RESOURCE_NOT_FOUND",
                message: "扩展路径不存在。",
                hint: "请检查扩展文件。",
              },
            },
            400,
          );
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentDetailView, "/agents/demo", [
      { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
      { path: "/agents/:id", component: AgentDetailView },
    ]);
    await flushPromises();

    await wrapper.find("[data-sync-agent]").trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("扩展路径不存在。");
    expect(wrapper.text()).toContain("请检查扩展文件。");
    expect(wrapper.text()).toContain("演示 Agent");
    expect(wrapper.find("[data-sync-agent]").attributes("disabled")).toBeUndefined();
  });
});

describe("AgentListView 同步", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("同步成功后刷新列表并显示状态", async () => {
    let listCalls = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents" && method === "GET") {
          listCalls += 1;
          return jsonResponse({
            agents:
              listCalls === 1
                ? summaries
                : [{ ...summaries[0], name: "写作助手（已同步）" }, summaries[1]],
          });
        }
        if (url === "/api/agents/writer/sync" && method === "POST") {
          return jsonResponse({ agent: detail({ id: "writer" }) });
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentListView, "/", [
      { path: "/", component: AgentListView },
      { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
      { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    ]);
    await flushPromises();

    const firstCell = wrapper.findAll(".cell")[0];
    await openCellMenu(firstCell);
    await wrapper.find("[data-sync-agent]").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agents/writer/sync",
      expect.objectContaining({ method: "POST" }),
    );
    expect(listCalls).toBe(2);
    expect(wrapper.text()).toContain("写作助手（已同步）");
    expect(wrapper.text()).toContain("已同步 写作助手。");
  });

  it("同步失败展示错误信息并保留列表", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/agents" && method === "GET") {
          return jsonResponse({ agents: summaries });
        }
        if (url === "/api/agents/writer/sync" && method === "POST") {
          return jsonResponse(
            {
              error: {
                code: "RESOURCE_PATH_ESCAPE",
                message: "资源路径越界。",
                hint: "请使用 Agent 目录内的路径。",
              },
            },
            400,
          );
        }
        throw new Error(`unexpected request ${method} ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { wrapper } = await mountView(AgentListView, "/", [
      { path: "/", component: AgentListView },
      { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
      { path: "/agents/:id", component: { template: "<div>detail</div>" } },
    ]);
    await flushPromises();

    await openCellMenu(wrapper.findAll(".cell")[0]);
    await wrapper.find("[data-sync-agent]").trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("资源路径越界。");
    expect(wrapper.text()).toContain("请使用 Agent 目录内的路径。");
    expect(wrapper.findAll(".cell")).toHaveLength(2);
  });
});
