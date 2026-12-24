import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from "vue-router";
import type { AgentConfig } from "../src/api/types.js";
import { createAppRouter, routes as appRoutes } from "../src/router.js";
import AgentDetailView from "../src/views/AgentDetailView.vue";
import ChatView from "../src/views/ChatView.vue";
import WorkspaceFilesView from "../src/views/WorkspaceFilesView.vue";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const agentConfig: AgentConfig = {
  id: "demo",
  name: "演示 Agent",
  description: "演示描述",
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

const agentDetailResponse = {
  agent: {
    config: agentConfig,
    unknownFields: {},
    warnings: [],
  },
};

type FetchHandler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response>;

function mockFetch(
  handlers: Record<string, FetchHandler | Response>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const handler = handlers[url] ?? handlers[url.split("?")[0] ?? url];
      if (handler === undefined) {
        throw new Error(`Unexpected fetch: ${url}`);
      }
      if (typeof handler === "function") {
        return await handler(url, init);
      }
      return handler.clone();
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function countCalls(
  fetchMock: ReturnType<typeof vi.fn>,
  url: string,
): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === url)
    .length;
}

const wrappers: VueWrapper[] = [];

function track<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper);
  return wrapper;
}

const rootEntries = [
  { name: "docs", path: "docs", type: "directory" },
  {
    name: "readme.md",
    path: "readme.md",
    type: "file",
    size: 18,
    previewType: "markdown",
  },
];

const docsEntries = [
  {
    name: "guide.md",
    path: "docs/guide.md",
    type: "file",
    size: 12,
    previewType: "markdown",
  },
];

function filesRoutes(): RouteRecordRaw[] {
  return [
    { path: "/", component: { template: "<div>home</div>" } },
    { path: "/agents/:id/files", component: WorkspaceFilesView },
    { path: "/agents/:id", component: { template: "<div>detail</div>" } },
  ];
}

async function mountFiles(path = "/agents/demo/files"): Promise<{
  wrapper: VueWrapper;
  router: Router;
}> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: filesRoutes(),
  });
  await router.push(path);
  await router.isReady();
  const wrapper = track(
    mount(WorkspaceFilesView, { global: { plugins: [router] } }),
  );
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
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("文件预览页路由与入口", () => {
  it("文件预览路由注册在 Agent 管理壳之前，并接入登录守卫保留 redirect", async () => {
    const filesIndex = appRoutes.findIndex(
      (route) => route.path === "/agents/:id/files",
    );
    const agentsIndex = appRoutes.findIndex(
      (route) => route.path === "/agents",
    );
    expect(filesIndex).toBeGreaterThanOrEqual(0);
    expect(filesIndex).toBeLessThan(agentsIndex);
    const agentsRoute = appRoutes[agentsIndex];
    expect(
      agentsRoute?.children?.some((route) => route.path === ":id"),
    ).toBe(true);

    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    const router = createAppRouter();
    await router.push("/agents/demo/files?path=docs/guide.md");
    expect(router.currentRoute.value.path).toBe("/login");
    expect(router.currentRoute.value.query.redirect).toBe(
      "/agents/demo/files?path=docs/guide.md",
    );
    window.history.replaceState({}, "", "/");
  });

  it("Agent 详情页头部提供在新标签页打开的文件入口", async () => {
    mockFetch({ "/api/agents/demo": jsonResponse(agentDetailResponse) });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", component: { template: "<div>home</div>" } },
        { path: "/agents/:id", component: AgentDetailView },
        { path: "/agents/:id/chat", component: { template: "<div>chat</div>" } },
        {
          path: "/agents/:id/edit",
          component: { template: "<div>edit</div>" },
        },
      ],
    });
    await router.push("/agents/demo");
    await router.isReady();
    const wrapper = track(
      mount(AgentDetailView, { global: { plugins: [router] } }),
    );
    await flushPromises();

    const link = wrapper.find("[data-files-link]");
    expect(link.exists()).toBe(true);
    expect(link.text()).toBe("文件");
    expect(link.attributes("href")).toBe("/agents/demo/files");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toContain("noopener");
  });

  it("对话页会话侧边栏顶部提供文件入口", async () => {
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/chat/sessions": jsonResponse({ sessions: [] }),
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", component: { template: "<div>home</div>" } },
        { path: "/agents/:id/chat", component: ChatView },
        { path: "/agents/:id/chat/:sessionId", component: ChatView },
        { path: "/agents/:id", component: { template: "<div>detail</div>" } },
        { path: "/agents/:id/edit", component: { template: "<div>edit</div>" } },
      ],
    });
    await router.push("/agents/demo/chat?new=1");
    await router.isReady();
    const wrapper = track(
      mount(ChatView, {
        global: { plugins: [router] },
        attachTo: document.body,
      }),
    );
    await flushPromises();

    const link = wrapper.find(".chat-sidebar-actions [data-files-link]");
    expect(link.exists()).toBe(true);
    expect(link.text()).toBe("文件");
    expect(link.attributes("href")).toBe("/agents/demo/files");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toContain("noopener");
  });
});

describe("WorkspaceFilesView 目录树", () => {
  it("展示 Agent 名称与当前文件路径，目录按需懒加载并保留展开状态", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: rootEntries,
      }),
      "/api/agents/demo/workspace/tree?path=docs": jsonResponse({
        path: "docs",
        entries: docsEntries,
      }),
    });
    const { wrapper } = await mountFiles();

    expect(wrapper.find("[data-files-agent-name]").text()).toBe("演示 Agent");
    expect(wrapper.find("[data-current-path]").text()).toBe("未选择文件");
    expect(wrapper.find('[data-tree-dir="docs"]').exists()).toBe(true);
    expect(wrapper.find('[data-tree-file="readme.md"]').exists()).toBe(true);
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(false);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree?path=docs"),
    ).toBe(0);

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(true);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree?path=docs"),
    ).toBe(1);

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(false);

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(true);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree?path=docs"),
    ).toBe(1);

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    expect(wrapper.find("[data-current-path]").text()).toBe("readme.md");
    expect(
      wrapper.find('[data-tree-file="readme.md"]').classes(),
    ).toContain("is-selected");
  });

  it("空 workspace 显示目录为空的提示与引导文案", async () => {
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: [],
      }),
    });
    const { wrapper } = await mountFiles();

    const empty = wrapper.find("[data-empty-tree]");
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toContain("目录为空");
    expect(empty.text()).toContain("让 Agent 在对话中生成文件");
    expect(wrapper.find(".files-preview").text()).toContain("workspace 目录为空");
  });

  it("根目录加载失败显示错误并可重试", async () => {
    let attempts = 0;
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "读取目录失败。" } },
            500,
          );
        }
        return jsonResponse({ path: "", entries: rootEntries });
      },
    });
    const { wrapper } = await mountFiles();

    expect(wrapper.find("[data-tree-error]").text()).toContain("读取目录失败。");
    await wrapper.find("[data-retry-tree]").trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-tree-error]").exists()).toBe(false);
    expect(wrapper.find('[data-tree-dir="docs"]').exists()).toBe(true);
  });

  it("子目录加载失败显示错误并可重试", async () => {
    let docsAttempts = 0;
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: rootEntries,
      }),
      "/api/agents/demo/workspace/tree?path=docs": () => {
        docsAttempts += 1;
        if (docsAttempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "子目录读取失败。" } },
            500,
          );
        }
        return jsonResponse({ path: "docs", entries: docsEntries });
      },
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();

    const status = wrapper.find('[data-tree-status="error"]');
    expect(status.text()).toContain("子目录读取失败。");
    await wrapper.find('[data-retry-dir="docs"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-tree-status="error"]').exists()).toBe(false);
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(true);
  });

  it("窄屏目录按钮打开浮层，点击遮罩关闭", async () => {
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: rootEntries,
      }),
    });
    const { wrapper } = await mountFiles();

    const panel = wrapper.find("[data-tree-panel]");
    expect(panel.classes()).not.toContain("is-open");
    const toggle = wrapper.find("[data-toggle-tree]");
    expect(toggle.text()).toBe("目录");

    await toggle.trigger("click");
    expect(panel.classes()).toContain("is-open");
    expect(wrapper.find("[data-tree-backdrop]").exists()).toBe(true);

    await wrapper.find("[data-tree-backdrop]").trigger("click");
    expect(panel.classes()).not.toContain("is-open");
    expect(wrapper.find("[data-tree-backdrop]").exists()).toBe(false);
  });

  it("Agent 不存在时展示错误并可重试或返回列表", async () => {
    mockFetch({
      "/api/agents/missing": jsonResponse(
        {
          error: {
            code: "AGENT_NOT_FOUND",
            message: 'Agent "missing" 不存在。',
          },
        },
        404,
      ),
    });
    const { wrapper } = await mountFiles("/agents/missing/files");

    expect(wrapper.text()).toContain('Agent "missing" 不存在。');
    expect(wrapper.find("[data-retry-agent]").exists()).toBe(true);
    expect(wrapper.find('a[href="/"]').exists()).toBe(true);
  });
});

describe("WorkspaceFilesView 预览", () => {
  const previewEntries = [
    {
      name: "logo.png",
      path: "logo.png",
      type: "file",
      size: 123,
      previewType: "image",
    },
    {
      name: "icon.svg",
      path: "icon.svg",
      type: "file",
      size: 50,
      previewType: "image",
    },
    {
      name: "archive.zip",
      path: "archive.zip",
      type: "file",
      size: 2048,
      previewType: "unsupported",
    },
    {
      name: "big.md",
      path: "big.md",
      type: "file",
      size: 3 * 1024 * 1024,
      previewType: "markdown",
    },
  ];

  it("选择图片后先签发预览票据，再以受限地址渲染图片", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: previewEntries,
      }),
      "/api/agents/demo/workspace/file?path=logo.png": jsonResponse({
        path: "logo.png",
        name: "logo.png",
        size: 123,
        previewType: "image",
        status: "ready",
        previewUrl: "/api/agents/demo/workspace/preview/logo.png",
      }),
      "/api/agents/demo/workspace/file?path=icon.svg": jsonResponse({
        path: "icon.svg",
        name: "icon.svg",
        size: 50,
        previewType: "image",
        status: "ready",
        previewUrl: "/api/agents/demo/workspace/preview/icon.svg",
      }),
      "/api/agents/demo/workspace/preview-ticket": jsonResponse({
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="logo.png"]').trigger("click");
    await flushPromises();

    const image = wrapper.find("[data-preview-image]");
    expect(image.exists()).toBe(true);
    expect(image.attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/logo.png",
    );
    expect(image.attributes("alt")).toBe("logo.png");
    const ticketCall = fetchMock.mock.calls.find(
      ([input]) =>
        String(input) === "/api/agents/demo/workspace/preview-ticket",
    );
    expect(ticketCall).toBeDefined();
    expect(ticketCall?.[1]?.method).toBe("POST");
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);

    await wrapper.find('[data-tree-file="icon.svg"]').trigger("click");
    await flushPromises();

    const svgImage = wrapper.find("[data-preview-image]");
    expect(svgImage.exists()).toBe(true);
    expect(svgImage.attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/icon.svg",
    );
    expect(svgImage.attributes("alt")).toBe("icon.svg");
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);
  });

  it("不支持的类型展示文件名、大小与暂不支持预览提示，不请求预览票据", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: previewEntries,
      }),
      "/api/agents/demo/workspace/file?path=archive.zip": jsonResponse({
        path: "archive.zip",
        name: "archive.zip",
        size: 2048,
        previewType: "unsupported",
        status: "unsupported",
      }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="archive.zip"]').trigger("click");
    await flushPromises();

    const unsupported = wrapper.find("[data-preview-unsupported]");
    expect(unsupported.exists()).toBe(true);
    expect(unsupported.text()).toContain("archive.zip");
    expect(unsupported.text()).toContain("2 KB");
    expect(unsupported.text()).toContain("暂不支持预览");
    expect(wrapper.find("[data-preview-image]").exists()).toBe(false);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(0);
  });

  it("超过大小上限的文件展示文件名、大小与文件过大提示", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: previewEntries,
      }),
      "/api/agents/demo/workspace/file?path=big.md": jsonResponse({
        path: "big.md",
        name: "big.md",
        size: 3 * 1024 * 1024,
        previewType: "markdown",
        status: "too_large",
        limitBytes: 2 * 1024 * 1024,
      }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="big.md"]').trigger("click");
    await flushPromises();

    const tooLarge = wrapper.find("[data-preview-too-large]");
    expect(tooLarge.exists()).toBe(true);
    expect(tooLarge.text()).toContain("big.md");
    expect(tooLarge.text()).toContain("3 MB");
    expect(tooLarge.text()).toContain("文件过大");
    expect(wrapper.find("[data-preview-image]").exists()).toBe(false);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(0);
  });
});

describe("WorkspaceFilesView Markdown 预览", () => {
  const markdownEntries = [
    {
      name: "readme.md",
      path: "readme.md",
      type: "file",
      size: 200,
      previewType: "markdown",
    },
    {
      name: "docs",
      path: "docs",
      type: "directory",
    },
  ];

  it("安全渲染 Markdown，相对图片使用受限地址，锚点与外部链接属性正确", async () => {
    const content = [
      "# 指南",
      "",
      "正文 **加粗**",
      "",
      '<script>alert("x")</script>',
      "",
      "![示意图](images/pic.png)",
      "",
      "[下一节](#next)",
      "",
      "## Next",
      "",
      "[外部站点](https://example.com)",
    ].join("\n");
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: markdownEntries,
      }),
      "/api/agents/demo/workspace/file?path=readme.md": jsonResponse({
        path: "readme.md",
        name: "readme.md",
        size: 200,
        previewType: "markdown",
        status: "ready",
        content,
      }),
      "/api/agents/demo/workspace/preview-ticket": jsonResponse({
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
    });
    const { wrapper, router } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    const markdown = wrapper.find("[data-preview-markdown]");
    expect(markdown.exists()).toBe(true);
    expect(markdown.classes()).toContain("files-markdown");
    expect(markdown.classes()).not.toContain("chat-markdown");
    expect(markdown.find("h1").text()).toBe("指南");
    expect(markdown.find("#next").exists()).toBe(true);
    expect(markdown.html()).toContain("<strong>加粗</strong>");
    expect(markdown.html()).not.toContain("<script>");
    expect(markdown.text()).toContain('<script>alert("x")</script>');

    const image = markdown.find('img[alt="示意图"]');
    expect(image.exists()).toBe(true);
    expect(image.attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/images/pic.png",
    );
    const ticketCall = fetchMock.mock.calls.find(
      ([input]) =>
        String(input) === "/api/agents/demo/workspace/preview-ticket",
    );
    expect(ticketCall).toBeDefined();
    expect(ticketCall?.[1]?.method).toBe("POST");
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);

    const links = markdown.findAll("a");
    const anchor = links.find((link) => link.text() === "下一节");
    expect(anchor).toBeDefined();
    expect(anchor?.attributes("href")).toBe("#next");
    expect(anchor?.attributes("target")).toBeUndefined();

    const external = links.find((link) => link.text() === "外部站点");
    expect(external).toBeDefined();
    expect(external?.attributes("href")).toBe("https://example.com");
    expect(external?.attributes("target")).toBe("_blank");
    expect(external?.attributes("rel")).toContain("noopener");

    await anchor!.trigger("click");
    expect(window.location.hash).toBe("#next");
    expect(router.currentRoute.value.path).toBe("/agents/demo/files");
    window.history.replaceState({}, "", "/");
  });

  it("相对路径文件链接在当前预览页打开目标文件，不支持目标显示暂不支持预览", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: markdownEntries,
      }),
      "/api/agents/demo/workspace/file?path=readme.md": jsonResponse({
        path: "readme.md",
        name: "readme.md",
        size: 80,
        previewType: "markdown",
        status: "ready",
        content: "[目标指南](docs/guide.md)",
      }),
      "/api/agents/demo/workspace/file?path=docs%2Fguide.md": jsonResponse({
        path: "docs/guide.md",
        name: "guide.md",
        size: 120,
        previewType: "markdown",
        status: "ready",
        content:
          "# 目标指南\n\n目标正文\n\n![配图](images/a.png)\n\n[压缩包](archive.zip)",
      }),
      "/api/agents/demo/workspace/preview-ticket": jsonResponse({
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
      "/api/agents/demo/workspace/file?path=docs%2Farchive.zip": jsonResponse({
        path: "docs/archive.zip",
        name: "archive.zip",
        size: 2048,
        previewType: "unsupported",
        status: "unsupported",
      }),
    });
    const { wrapper, router } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    const guideLink = wrapper
      .findAll("[data-preview-markdown] a")
      .find((link) => link.text() === "目标指南");
    expect(guideLink).toBeDefined();
    expect(guideLink?.attributes("href")).toBe(
      "/agents/demo/files?path=docs%2Fguide.md",
    );
    expect(guideLink?.attributes("target")).toBeUndefined();
    await guideLink!.trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/agents/demo/files");
    expect(wrapper.find("[data-current-path]").text()).toBe("docs/guide.md");
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "目标正文",
    );
    expect(
      wrapper
        .find('[data-preview-markdown] img[alt="配图"]')
        .attributes("src"),
    ).toBe("/api/agents/demo/workspace/preview/docs/images/a.png");
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
      ),
    ).toBe(1);

    const zipLink = wrapper
      .findAll("[data-preview-markdown] a")
      .find((link) => link.text() === "压缩包");
    expect(zipLink).toBeDefined();
    await zipLink!.trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-current-path]").text()).toBe(
      "docs/archive.zip",
    );
    const unsupported = wrapper.find("[data-preview-unsupported]");
    expect(unsupported.exists()).toBe(true);
    expect(unsupported.text()).toContain("archive.zip");
    expect(unsupported.text()).toContain("2 KB");
    expect(unsupported.text()).toContain("暂不支持预览");
    expect(wrapper.find("[data-preview-markdown]").exists()).toBe(false);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/file?path=docs%2Farchive.zip",
      ),
    ).toBe(1);
  });

  it("Markdown 预览支持代码复制、表格滚动、嵌套相对图片解析与图片安全降级", async () => {
    const content = [
      "# 综合文档",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "```",
      "plain block",
      "```",
      "",
      "    indented block",
      "",
      "| 左 | 右 |",
      "| :--- | ---: |",
      "| ![表图](images/table.png) | 值 |",
      "",
      "- ![列表图](images/list.png)",
      "",
      "> ![引用图](images/quote.png)",
      "",
      "![远程](https://cdn.example.com/remote.png)",
      "",
      "![数据](data:image/png;base64,AAAA)",
      "",
      "![越界](../../secret.png)",
      "",
      "## 小节",
      "",
      "## 小节",
      "",
      "[跳转小节](#小节-1)",
    ].join("\n");
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: markdownEntries,
      }),
      "/api/agents/demo/workspace/file?path=readme.md": jsonResponse({
        path: "readme.md",
        name: "readme.md",
        size: 500,
        previewType: "markdown",
        status: "ready",
        content,
      }),
      "/api/agents/demo/workspace/preview-ticket": jsonResponse({
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    const markdown = wrapper.find("[data-preview-markdown]");
    expect(markdown.exists()).toBe(true);
    expect(markdown.find(".md-code-block .md-code-lang").text()).toBe("ts");
    expect(markdown.find(".md-code-block pre > code").text()).toBe(
      "const x = 1;",
    );
    const codeBlocks = markdown.findAll(".md-code-block");
    expect(codeBlocks).toHaveLength(3);
    expect(
      codeBlocks.map((block) => block.find(".md-code-lang").text()),
    ).toEqual(["ts", "text", "text"]);
    expect(
      codeBlocks.every((block) => block.find("button.md-copy-btn").exists()),
    ).toBe(true);

    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard",
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      await markdown.find("button.md-copy-btn").trigger("click");
      await flushPromises();
    } finally {
      if (originalClipboard === undefined) {
        Reflect.deleteProperty(navigator, "clipboard");
      } else {
        Object.defineProperty(navigator, "clipboard", originalClipboard);
      }
    }
    expect(writeText).toHaveBeenCalledWith("const x = 1;");
    expect(markdown.find("button.md-copy-btn").text()).toBe("已复制");

    const tableScroll = markdown.find(".md-table-scroll");
    expect(tableScroll.exists()).toBe(true);
    expect(tableScroll.attributes("tabindex")).toBe("0");
    expect(tableScroll.attributes("role")).toBe("region");
    expect(tableScroll.attributes("aria-label")).toContain("表格");
    expect(
      markdown
        .findAll(".md-table-scroll table thead th")
        .map((header) => header.attributes("style")),
    ).toEqual(["text-align:left", "text-align:right"]);

    const images = markdown.findAll("img");
    expect(images.map((image) => image.attributes("alt"))).toEqual([
      "表图",
      "列表图",
      "引用图",
      "远程",
    ]);
    expect(images.map((image) => image.attributes("src"))).toEqual([
      "/api/agents/demo/workspace/preview/images/table.png",
      "/api/agents/demo/workspace/preview/images/list.png",
      "/api/agents/demo/workspace/preview/images/quote.png",
      "https://cdn.example.com/remote.png",
    ]);
    const imageLinks = markdown.findAll("a.md-image-link");
    expect(imageLinks).toHaveLength(4);
    for (const [index, image] of images.entries()) {
      const link = imageLinks[index];
      expect(link.attributes("href")).toBe(image.attributes("src"));
      expect(link.attributes("target")).toBe("_blank");
      expect(link.attributes("rel")).toBe("noopener noreferrer");
      expect(image.element.closest("a.md-image-link")).toBe(link.element);
    }
    expect(
      markdown
        .findAll(".md-image-fallback")
        .map((fallback) => fallback.text()),
    ).toEqual(["数据", "越界"]);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);
    expect(
      markdown.findAll("h2").map((heading) => heading.attributes("id")),
    ).toEqual(["小节", "小节-1"]);
    const sectionLink = markdown
      .findAll("a")
      .find((link) => link.text() === "跳转小节");
    expect(sectionLink?.attributes("href")).toBe("#%E5%B0%8F%E8%8A%82-1");

    await markdown.find('img[alt="远程"]').trigger("error");
    expect(
      markdown
        .findAll(".md-image-fallback")
        .map((fallback) => fallback.text()),
    ).toEqual(["远程", "数据", "越界"]);
    expect(markdown.findAll("img")).toHaveLength(3);
    expect(markdown.findAll("a.md-image-link")).toHaveLength(3);
  });
});

describe("WorkspaceFilesView HTML 预览", () => {
  const htmlEntries = [
    {
      name: "page.html",
      path: "page.html",
      type: "file",
      size: 512,
      previewType: "html",
    },
    {
      name: "big.html",
      path: "big.html",
      type: "file",
      size: 11 * 1024 * 1024,
      previewType: "html",
    },
    {
      name: "logo.png",
      path: "logo.png",
      type: "file",
      size: 10,
      previewType: "image",
    },
  ];

  function htmlFetchMock(): ReturnType<typeof vi.fn> {
    return mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: htmlEntries,
      }),
      "/api/agents/demo/workspace/file?path=page.html": jsonResponse({
        path: "page.html",
        name: "page.html",
        size: 512,
        previewType: "html",
        status: "ready",
        previewUrl: "/api/agents/demo/workspace/preview/page.html",
      }),
      "/api/agents/demo/workspace/file?path=big.html": jsonResponse({
        path: "big.html",
        name: "big.html",
        size: 11 * 1024 * 1024,
        previewType: "html",
        status: "too_large",
        limitBytes: 10 * 1024 * 1024,
      }),
      "/api/agents/demo/workspace/file?path=logo.png": jsonResponse({
        path: "logo.png",
        name: "logo.png",
        size: 10,
        previewType: "image",
        status: "ready",
        previewUrl: "/api/agents/demo/workspace/preview/logo.png",
      }),
      "/api/agents/demo/workspace/preview-ticket": jsonResponse({
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
    });
  }

  it("HTML 在 sandbox iframe 中通过受限地址渲染，仅 HTML 显示视图切换并默认桌面", async () => {
    const fetchMock = htmlFetchMock();
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="page.html"]').trigger("click");
    await flushPromises();

    const frame = wrapper.find("[data-preview-html]");
    expect(frame.exists()).toBe(true);
    expect(frame.element.tagName).toBe("IFRAME");
    expect(frame.attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/page.html",
    );
    const sandbox = (frame.attributes("sandbox") ?? "").split(/\s+/);
    expect(sandbox).toEqual(
      expect.arrayContaining([
        "allow-scripts",
        "allow-forms",
        "allow-modals",
        "allow-popups",
      ]),
    );
    expect(sandbox).not.toContain("allow-same-origin");

    const wrap = wrapper.find("[data-preview-html-wrap]");
    expect(wrap.attributes("data-html-view")).toBe("desktop");
    expect(wrap.attributes("data-html-view-width")).toBe("full");
    expect(wrapper.find("[data-preview]").classes()).toContain(
      "is-html-preview",
    );

    const toggle = wrapper.find("[data-html-view-toggle]");
    expect(toggle.exists()).toBe(true);
    const desktopButton = wrapper.find("[data-html-view-desktop]");
    const mobileButton = wrapper.find("[data-html-view-mobile]");
    expect(desktopButton.text()).toBe("桌面");
    expect(mobileButton.text()).toBe("手机");
    expect(desktopButton.attributes("aria-pressed")).toBe("true");
    expect(mobileButton.attributes("aria-pressed")).toBe("false");

    await mobileButton.trigger("click");
    expect(wrap.attributes("data-html-view")).toBe("mobile");
    expect(wrap.attributes("data-html-view-width")).toBe("390");
    expect(wrap.classes()).toContain("is-mobile");
    expect(mobileButton.attributes("aria-pressed")).toBe("true");
    expect(desktopButton.attributes("aria-pressed")).toBe("false");

    await desktopButton.trigger("click");
    expect(wrap.attributes("data-html-view")).toBe("desktop");
    expect(wrap.attributes("data-html-view-width")).toBe("full");
    expect(desktopButton.attributes("aria-pressed")).toBe("true");

    await wrapper.find('[data-tree-file="logo.png"]').trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-html-view-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-preview-html]").exists()).toBe(false);
    expect(wrapper.find("[data-preview]").classes()).not.toContain(
      "is-html-preview",
    );
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);
  });

  it("超过 10MB 的 HTML 显示文件过大且不请求预览票据", async () => {
    const fetchMock = htmlFetchMock();
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="big.html"]').trigger("click");
    await flushPromises();

    const tooLarge = wrapper.find("[data-preview-too-large]");
    expect(tooLarge.exists()).toBe(true);
    expect(tooLarge.text()).toContain("big.html");
    expect(tooLarge.text()).toContain("11 MB");
    expect(tooLarge.text()).toContain("文件过大");
    expect(wrapper.find("[data-preview-html]").exists()).toBe(false);
    expect(wrapper.find("[data-html-view-toggle]").exists()).toBe(false);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(0);
  });

  it("预览票据过期后重新签发并加载 HTML", async () => {
    let currentTime = Date.parse("2026-12-17T00:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: htmlEntries,
      }),
      "/api/agents/demo/workspace/file?path=page.html": jsonResponse({
        path: "page.html",
        name: "page.html",
        size: 512,
        previewType: "html",
        status: "ready",
        previewUrl: "/api/agents/demo/workspace/preview/page.html",
      }),
      "/api/agents/demo/workspace/preview-ticket": () =>
        jsonResponse({
          expiresAt: new Date(currentTime + 30 * 60 * 1000).toISOString(),
        }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="page.html"]').trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-preview-html]").attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/page.html",
    );
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(1);

    currentTime += 31 * 60 * 1000;
    await wrapper.find('[data-tree-file="page.html"]').trigger("click");
    await flushPromises();

    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(2);
    expect(wrapper.find("[data-preview-html]").attributes("src")).toBe(
      "/api/agents/demo/workspace/preview/page.html",
    );

    await wrapper.find("[data-preview-html]").trigger("error");
    await flushPromises();
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/preview-ticket",
      ),
    ).toBe(3);
    expect(wrapper.find("[data-preview-html]").exists()).toBe(true);
  });
});

function outlineRect(top: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 0,
    bottom: top,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

const outlineEntries = [
  {
    name: "readme.md",
    path: "readme.md",
    type: "file",
    size: 200,
    previewType: "markdown",
  },
];

function outlineFile(content: string) {
  return jsonResponse({
    path: "readme.md",
    name: "readme.md",
    size: content.length,
    previewType: "markdown",
    status: "ready",
    content,
  });
}

async function openReadme(content: string): Promise<{
  wrapper: VueWrapper;
  router: Router;
  fetchMock: ReturnType<typeof vi.fn>;
}> {
  const fetchMock = mockFetch({
    "/api/agents/demo": jsonResponse(agentDetailResponse),
    "/api/agents/demo/workspace/tree": jsonResponse({
      path: "",
      entries: outlineEntries,
    }),
    "/api/agents/demo/workspace/file?path=readme.md": outlineFile(content),
  });
  const { wrapper, router } = await mountFiles();
  await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
  await flushPromises();
  return { wrapper, router, fetchMock };
}

describe("WorkspaceFilesView Markdown 文档大纲", () => {
  it("只在有标题的 Markdown 预览中显示大纲按钮与抽屉，并支持多种方式关闭", async () => {
    const content = [
      "# 概览",
      "",
      "## 第一节",
      "",
      "### 小节",
      "",
      "## 第二节",
    ].join("\n");
    const { wrapper } = await openReadme(content);

    const toggle = wrapper.find("[data-outline-toggle]");
    expect(toggle.exists()).toBe(true);
    expect(toggle.text()).toBe("大纲");
    expect(toggle.attributes("aria-label")).toBe("文档大纲");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(true);
    expect(wrapper.find(".files-outline-title").text()).toBe("文档大纲");
    expect(toggle.attributes("aria-expanded")).toBe("true");

    const items = wrapper.findAll("[data-outline-item]");
    expect(items.map((item) => item.text())).toEqual([
      "概览",
      "第一节",
      "小节",
      "第二节",
    ]);
    expect(
      items.map((item) => (item.element as HTMLElement).style.paddingLeft),
    ).toEqual(["14px", "28px", "42px", "28px"]);
    await toggle.trigger("click");
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    await wrapper.find("[data-close-outline]").trigger("click");
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);

    await toggle.trigger("click");
    await wrapper.find("[data-outline-backdrop]").trigger("click");
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);
  });

  it("没有标题的 Markdown 和图片预览不显示大纲按钮", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": jsonResponse({
        path: "",
        entries: outlineEntries,
      }),
      "/api/agents/demo/workspace/file?path=readme.md": outlineFile(
        "只有正文，没有标题。",
      ),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-preview-markdown]").exists()).toBe(true);
    expect(wrapper.find("[data-outline-toggle]").exists()).toBe(false);
    expect(fetchMock).toBeDefined();
  });

  it("点击大纲项平滑滚动到标题、保持抽屉展开且不修改地址哈希", async () => {
    const content = [
      "# 概览",
      "",
      "## 第一节",
      "",
      "### 小节",
      "",
      "## 第二节",
    ].join("\n");
    const { wrapper, router } = await openReadme(content);
    const preview = wrapper.find(".files-preview").element as HTMLElement;
    const markdown = wrapper.find("[data-preview-markdown]").element as HTMLElement;
    const positions = new Map<string, number>([
      ["概览", 20],
      ["第一节", 400],
      ["小节", 600],
      ["第二节", 900],
    ]);
    preview.getBoundingClientRect = () => outlineRect(0);
    for (const entry of positions.keys()) {
      const heading = markdown.querySelector<HTMLElement>(`#${entry}`);
      expect(heading).not.toBeNull();
      heading!.getBoundingClientRect = () =>
        outlineRect(positions.get(entry) ?? 0);
    }
    const scrollTo = vi.fn();
    preview.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
    preview.scrollTop = 100;

    await wrapper.find("[data-outline-toggle]").trigger("click");
    expect(
      wrapper.find('[data-outline-item="概览"]').classes(),
    ).toContain("is-active");

    await wrapper.find('[data-outline-item="第一节"]').trigger("click");

    expect(scrollTo).toHaveBeenCalledWith({ top: 484, behavior: "smooth" });
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(true);
    expect(
      wrapper.find('[data-outline-item="第一节"]').classes(),
    ).toContain("is-active");
    expect(
      wrapper.find('[data-outline-item="第一节"]').attributes("aria-current"),
    ).toBe("location");
    expect(window.location.hash).toBe("");
    expect(router.currentRoute.value.path).toBe("/agents/demo/files");

    positions.set("概览", -300);
    positions.set("第一节", -60);
    positions.set("小节", 10);
    positions.set("第二节", 520);
    preview.dispatchEvent(new Event("scroll"));
    await flushPromises();
    expect(
      wrapper.find('[data-outline-item="小节"]').classes(),
    ).toContain("is-active");
    expect(
      wrapper.find('[data-outline-item="第一节"]').classes(),
    ).not.toContain("is-active");
  });

  it("自动刷新重建大纲并保留抽屉展开状态，清除已不存在的当前高亮", async () => {
    let currentTime = Date.parse("2026-12-17T00:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    let content = "# 概览\n\n## 第一节";
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: outlineEntries }),
      "/api/agents/demo/workspace/file?path=readme.md": () =>
        outlineFile(content),
    });
    const { wrapper } = await mountFiles();
    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    await wrapper.find("[data-outline-toggle]").trigger("click");
    expect(
      wrapper.find('[data-outline-item="第一节"]').classes(),
    ).toContain("is-active");

    const preview = wrapper.find(".files-preview").element as HTMLElement;
    preview.scrollTop = 240;
    vi.spyOn(
      HTMLElement.prototype,
      "getBoundingClientRect",
    ).mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("files-preview")) return outlineRect(0);
      if (this.id === "概览") return outlineRect(20);
      return outlineRect(500);
    });

    content = "# 概览\n\n## 第二节";
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();

    expect(wrapper.find("[data-outline-panel]").exists()).toBe(true);
    expect(wrapper.findAll("[data-outline-item]").map((item) => item.text()))
      .toEqual(["概览", "第二节"]);
    expect(wrapper.find('[data-outline-item="第一节"]').exists()).toBe(false);
    expect(
      wrapper.find('[data-outline-item="概览"]').classes(),
    ).toContain("is-active");
    expect(
      wrapper.find('[data-outline-item="概览"]').attributes("aria-current"),
    ).toBe("location");
    expect(
      wrapper.find('[data-outline-item="第二节"]').attributes("aria-current"),
    ).toBeUndefined();
    expect(preview.scrollTop).toBe(240);
    expect(wrapper.find("[data-preview-markdown]").text()).toContain("第二节");

    content = "刷新后没有标题";
    currentTime += 1001;
    window.dispatchEvent(new Event("focus"));
    await flushPromises();

    expect(wrapper.find("[data-outline-toggle]").exists()).toBe(false);
    expect(wrapper.find("[data-outline-panel]").exists()).toBe(false);
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "刷新后没有标题",
    );
  });
});

describe("WorkspaceFilesView 刷新、深链与状态保留", () => {
  const refreshRootEntries = [
    {
      name: "docs",
      path: "docs",
      type: "directory",
    },
    {
      name: "readme.md",
      path: "readme.md",
      type: "file",
      size: 18,
      previewType: "markdown",
    },
  ];

  const refreshDocsEntries = [
    {
      name: "guide.md",
      path: "docs/guide.md",
      type: "file",
      size: 12,
      previewType: "markdown",
    },
    {
      name: "sub",
      path: "docs/sub",
      type: "directory",
    },
  ];

  function markdownFile(path: string, content: string) {
    return jsonResponse({
      path,
      name: path.split("/").pop() ?? path,
      size: content.length,
      previewType: "markdown",
      status: "ready",
      content,
    });
  }

  it("手动刷新重新加载目录树与选中文件，并保留展开目录和选中状态", async () => {
    let readmeContent = "第一版内容";
    let docsEntries = [...refreshDocsEntries];
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/tree?path=docs": () =>
        jsonResponse({ path: "docs", entries: docsEntries }),
      "/api/agents/demo/workspace/file?path=readme.md": () =>
        markdownFile("readme.md", readmeContent),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "第一版内容",
    );
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(
      true,
    );
    const rootCalls = countCalls(
      fetchMock,
      "/api/agents/demo/workspace/tree",
    );
    const docsCalls = countCalls(
      fetchMock,
      "/api/agents/demo/workspace/tree?path=docs",
    );
    const fileCalls = countCalls(
      fetchMock,
      "/api/agents/demo/workspace/file?path=readme.md",
    );

    readmeContent = "第二版内容";
    docsEntries = [
      {
        name: "new.md",
        path: "docs/new.md",
        type: "file",
        size: 8,
        previewType: "markdown",
      },
    ];
    const refreshButton = wrapper.find("[data-refresh-files]");
    expect(refreshButton.text()).toBe("刷新");
    await refreshButton.trigger("click");
    await flushPromises();

    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree"),
    ).toBe(rootCalls + 1);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree?path=docs"),
    ).toBe(docsCalls + 1);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/file?path=readme.md",
      ),
    ).toBe(fileCalls + 1);
    expect(wrapper.find("[data-current-path]").text()).toBe("readme.md");
    expect(wrapper.find('[data-tree-file="readme.md"]').classes()).toContain(
      "is-selected",
    );
    expect(wrapper.find('[data-tree-file="docs/new.md"]').exists()).toBe(true);
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "第二版内容",
    );
    expect(wrapper.find("[data-preview-markdown]").text()).not.toContain(
      "第一版内容",
    );
  });

  it("标签页重新可见或获得焦点时自动刷新，并在节流窗口内避免重复请求", async () => {
    let currentTime = Date.parse("2026-12-17T00:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/file?path=readme.md": () =>
        markdownFile("readme.md", "内容"),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();
    const rootCalls = countCalls(
      fetchMock,
      "/api/agents/demo/workspace/tree",
    );
    const fileCalls = countCalls(
      fetchMock,
      "/api/agents/demo/workspace/file?path=readme.md",
    );

    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree"),
    ).toBe(rootCalls + 1);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/file?path=readme.md"),
    ).toBe(fileCalls + 1);

    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree"),
    ).toBe(rootCalls + 1);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/file?path=readme.md"),
    ).toBe(fileCalls + 1);

    currentTime += 1001;
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/tree"),
    ).toBe(rootCalls + 2);
    expect(
      countCalls(fetchMock, "/api/agents/demo/workspace/file?path=readme.md"),
    ).toBe(fileCalls + 2);
  });

  it("自动刷新当前文件时保留旧预览与滚动位置，完成后原位更新内容", async () => {
    let currentTime = Date.parse("2026-12-17T00:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    let fileLoads = 0;
    let resolveRefresh: (response: Response) => void = () => {};
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/file?path=readme.md": () => {
        fileLoads += 1;
        if (fileLoads === 1) {
          return markdownFile("readme.md", "第一版内容");
        }
        return new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        });
      },
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "第一版内容",
    );

    const preview = wrapper.find(".files-preview").element as HTMLElement;
    preview.scrollTop = 360;

    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();

    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "第一版内容",
    );
    expect(wrapper.text()).not.toContain("正在加载文件…");
    expect(preview.scrollTop).toBe(360);

    resolveRefresh(markdownFile("readme.md", "第二版内容"));
    await flushPromises();

    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "第二版内容",
    );
    expect(wrapper.find("[data-preview-markdown]").text()).not.toContain(
      "第一版内容",
    );
    expect(preview.scrollTop).toBe(360);
  });

  it("选中文件刷新后不存在时清空预览并提示文件不存在", async () => {
    let deleted = false;
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({
          path: "",
          entries: deleted
            ? refreshRootEntries.filter((entry) => entry.name !== "readme.md")
            : refreshRootEntries,
        }),
      "/api/agents/demo/workspace/file?path=readme.md": () =>
        deleted
          ? jsonResponse(
              {
                error: {
                  code: "WORKSPACE_FILE_NOT_FOUND",
                  message: "文件不存在：readme.md。",
                },
              },
              404,
            )
          : markdownFile("readme.md", "待删除内容"),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-file="readme.md"]').trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-preview-markdown]").exists()).toBe(true);

    deleted = true;
    await wrapper.find("[data-refresh-files]").trigger("click");
    await flushPromises();

    expect(wrapper.find("[data-preview-markdown]").exists()).toBe(false);
    expect(wrapper.find("[data-preview-image]").exists()).toBe(false);
    expect(wrapper.find("[data-preview-html]").exists()).toBe(false);
    const error = wrapper.find("[data-preview-error]");
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain("文件不存在");
    expect(wrapper.find("[data-current-path]").text()).toBe("readme.md");
  });

  it("展开目录刷新后不存在时回退到有效上级目录并裁剪失效子树", async () => {
    let docsEntries = [...refreshDocsEntries];
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/tree?path=docs": () =>
        jsonResponse({ path: "docs", entries: docsEntries }),
      "/api/agents/demo/workspace/tree?path=docs%2Fsub": () =>
        jsonResponse({
          path: "docs/sub",
          entries: [
            {
              name: "deep.md",
              path: "docs/sub/deep.md",
              type: "file",
              size: 4,
              previewType: "markdown",
            },
          ],
        }),
      "/api/agents/demo/workspace/file?path=docs%2Fguide.md": () =>
        markdownFile("docs/guide.md", "上级目录文件"),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-tree-dir="docs/sub"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-tree-file="docs/guide.md"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-tree-file="docs/sub/deep.md"]').exists()).toBe(
      true,
    );

    docsEntries = [
      {
        name: "guide.md",
        path: "docs/guide.md",
        type: "file",
        size: 12,
        previewType: "markdown",
      },
    ];
    await wrapper.find("[data-refresh-files]").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-tree-dir="docs/sub"]').exists()).toBe(false);
    expect(wrapper.find('[data-tree-file="docs/sub/deep.md"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-tree-status="error"]').exists()).toBe(false);
    expect(wrapper.find("[data-current-path]").text()).toBe("docs/guide.md");
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "上级目录文件",
    );
  });

  it("已展开子目录及其选中文件在刷新后消失时回退到上级目录并提示文件不存在", async () => {
    let docsEntries = [...refreshDocsEntries];
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/tree?path=docs": () =>
        jsonResponse({ path: "docs", entries: docsEntries }),
      "/api/agents/demo/workspace/tree?path=docs%2Fsub": () =>
        jsonResponse({
          path: "docs/sub",
          entries: [
            {
              name: "deep.md",
              path: "docs/sub/deep.md",
              type: "file",
              size: 4,
              previewType: "markdown",
            },
          ],
        }),
      "/api/agents/demo/workspace/file?path=docs%2Fsub%2Fdeep.md": () =>
        docsEntries.some((entry) => entry.path === "docs/sub")
          ? markdownFile("docs/sub/deep.md", "子目录内容")
          : jsonResponse(
              {
                error: {
                  code: "WORKSPACE_FILE_NOT_FOUND",
                  message: "文件不存在：docs/sub/deep.md。",
                },
              },
              404,
            ),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-tree-dir="docs/sub"]').trigger("click");
    await flushPromises();
    await wrapper
      .find('[data-tree-file="docs/sub/deep.md"]')
      .trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "子目录内容",
    );

    docsEntries = [
      {
        name: "guide.md",
        path: "docs/guide.md",
        type: "file",
        size: 12,
        previewType: "markdown",
      },
    ];
    await wrapper.find("[data-refresh-files]").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-tree-dir="docs/sub"]').exists()).toBe(false);
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(
      true,
    );
    expect(wrapper.find("[data-preview-markdown]").exists()).toBe(false);
    expect(wrapper.find("[data-preview-error]").text()).toContain(
      "文件不存在",
    );
  });

  it("子目录刷新返回目录不存在时移除该目录并回退到上级目录", async () => {
    let subMissing = false;
    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/tree?path=docs": () =>
        jsonResponse({ path: "docs", entries: refreshDocsEntries }),
      "/api/agents/demo/workspace/tree?path=docs%2Fsub": () =>
        subMissing
          ? jsonResponse(
              {
                error: {
                  code: "WORKSPACE_DIR_NOT_FOUND",
                  message: "目录不存在：docs/sub。",
                },
              },
              404,
            )
          : jsonResponse({ path: "docs/sub", entries: [] }),
    });
    const { wrapper } = await mountFiles();

    await wrapper.find('[data-tree-dir="docs"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-tree-dir="docs/sub"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-tree-dir="docs/sub"]').exists()).toBe(true);

    subMissing = true;
    await wrapper.find("[data-refresh-files]").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-tree-dir="docs/sub"]').exists()).toBe(false);
    expect(wrapper.find('[data-tree-file="docs/guide.md"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-tree-status="error"]').exists()).toBe(false);
  });

  it("使用 ?path= 打开预览页时直接展示目标文件", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/file?path=docs%2Fguide.md": () =>
        markdownFile("docs/guide.md", "# 深链指南\n\n直接打开目标文件"),
    });
    const { wrapper, router } = await mountFiles(
      "/agents/demo/files?path=docs/guide.md",
    );

    expect(wrapper.find("[data-current-path]").text()).toBe("docs/guide.md");
    expect(wrapper.find("[data-preview-markdown]").text()).toContain(
      "直接打开目标文件",
    );
    expect(wrapper.find("[data-preview-markdown]").find("h1").text()).toBe(
      "深链指南",
    );
    expect(wrapper.find("[data-preview-notice]").exists()).toBe(false);
    expect(
      countCalls(
        fetchMock,
        "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
      ),
    ).toBe(1);
    expect(router.currentRoute.value.query.path).toBe("docs/guide.md");
  });

  it("?path= 路径非法或越界时回退到未选中状态并提示", async () => {
    const fetchMock = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
    });
    const { wrapper, router } = await mountFiles(
      `/agents/demo/files?path=${encodeURIComponent("../secret.txt")}`,
    );

    expect(wrapper.find("[data-current-path]").text()).toBe("未选择文件");
    expect(wrapper.find("[data-preview-notice]").text()).toContain(
      "路径无效或越界",
    );
    expect(wrapper.find("[data-preview-error]").exists()).toBe(false);
    expect(router.currentRoute.value.query.path).toBeUndefined();
    const fileCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/workspace/file"),
    );
    expect(fileCalls).toHaveLength(0);

    const absolute = await mountFiles(
      `/agents/demo/files?path=${encodeURIComponent("/etc/passwd")}`,
    );
    expect(absolute.wrapper.find("[data-current-path]").text()).toBe(
      "未选择文件",
    );
    expect(
      absolute.wrapper.find("[data-preview-notice]").text(),
    ).toContain("路径无效或越界");
    expect(absolute.router.currentRoute.value.query.path).toBeUndefined();
  });

  it("?path= 指向不存在或被拒绝的文件时回退到未选中状态并提示", async () => {
    const first = mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/file?path=missing.md": () =>
        jsonResponse(
          {
            error: {
              code: "WORKSPACE_FILE_NOT_FOUND",
              message: "文件不存在：missing.md。",
            },
          },
          404,
        ),
    });
    const missing = await mountFiles("/agents/demo/files?path=missing.md");

    expect(missing.wrapper.find("[data-current-path]").text()).toBe(
      "未选择文件",
    );
    expect(
      missing.wrapper.find("[data-preview-notice]").text(),
    ).toContain("文件不存在");
    expect(missing.router.currentRoute.value.query.path).toBeUndefined();
    expect(
      countCalls(first, "/api/agents/demo/workspace/file?path=missing.md"),
    ).toBe(1);

    mockFetch({
      "/api/agents/demo": jsonResponse(agentDetailResponse),
      "/api/agents/demo/workspace/tree": () =>
        jsonResponse({ path: "", entries: refreshRootEntries }),
      "/api/agents/demo/workspace/file?path=escape.txt": () =>
        jsonResponse(
          {
            error: {
              code: "WORKSPACE_PATH_FORBIDDEN",
              message: "路径超出 workspace 目录范围。",
            },
          },
          403,
        ),
    });
    const forbidden = await mountFiles(
      "/agents/demo/files?path=escape.txt",
    );

    expect(forbidden.wrapper.find("[data-current-path]").text()).toBe(
      "未选择文件",
    );
    expect(
      forbidden.wrapper.find("[data-preview-notice]").text(),
    ).toContain("路径无效或越界");
    expect(forbidden.router.currentRoute.value.query.path).toBeUndefined();
  });
});
