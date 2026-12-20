import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMeta } from "../src/api/types.js";
import AgentForm from "../src/components/AgentForm.vue";
import {
  groupModels,
  parseModelList,
} from "../src/lib/model-list.js";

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

const modelOutput = [
  "provider               model                  context  max-out  thinking  images",
  "anthropic              claude-sonnet-5        1M       128K     yes       yes",
  "openai                 gpt-5.1                400K     128K     yes       no",
  "google                 multi word model       1M       64K      no        yes",
  "not a valid model line",
  "anthropic              claude-sonnet-5        1M       128K     yes       yes",
].join("\n");

function mountForm() {
  return mount(AgentForm, { props: { meta } });
}

describe("parseModelList", () => {
  it("解析完整列，跳过表头、无效行和重复项", () => {
    const options = parseModelList(modelOutput);
    expect(options).toHaveLength(3);
    expect(options[0]).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-5",
      context: "1M",
      maxOut: "128K",
      supportsThinking: true,
      supportsImages: true,
      id: "anthropic/claude-sonnet-5",
    });
    expect(options[1]).toMatchObject({
      id: "openai/gpt-5.1",
      supportsThinking: true,
      supportsImages: false,
    });
    expect(options[2]).toMatchObject({
      provider: "google",
      model: "multi word model",
      id: "google/multi word model",
      supportsThinking: false,
      supportsImages: true,
    });
  });

  it("去除 ANSI 颜色码并按 provider 分组", () => {
    const options = parseModelList(
      [
        "\u001b[36manthropic\u001b[0m claude-a 200K 64K yes no",
        "\u001b[36manthropic\u001b[0m claude-b 200K 64K no yes",
        "openai gpt-a 400K 128K yes yes",
      ].join("\n"),
    );
    expect(options.map((option) => option.id)).toEqual([
      "anthropic/claude-a",
      "anthropic/claude-b",
      "openai/gpt-a",
    ]);
    const groups = groupModels(options);
    expect(groups.map((group) => group.provider)).toEqual([
      "anthropic",
      "openai",
    ]);
    expect(groups[0]?.options).toHaveLength(2);
    expect(groups[1]?.options).toHaveLength(1);
  });
});

describe("AgentForm 模型列表", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("打开选择器时始终请求完整模型列表，可搜索、显示能力并选择模型", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => pending,
    );
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mountForm();

    const trigger = wrapper.find('button[data-list-models]');
    expect(trigger.attributes("aria-label")).toBe("选择模型");
    await trigger.trigger("click");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe("/api/models");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect(wrapper.find("[data-model-picker]").exists()).toBe(true);
    expect(wrapper.text()).toContain("正在加载模型列表…");
    expect(trigger.attributes("aria-expanded")).toBe("true");

    release(jsonResponse({ ok: true, output: modelOutput }));
    await flushPromises();

    expect(wrapper.find("[data-model-picker]").exists()).toBe(true);
    expect(wrapper.text()).not.toContain("正在加载模型列表…");
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(3);
    expect(wrapper.text()).toContain("anthropic");
    expect(wrapper.text()).toContain("openai");
    expect(wrapper.text()).toContain("google");
    expect(wrapper.text()).toContain("上下文 1M · 最大输出 128K");
    expect(wrapper.text()).toContain("思考");
    expect(wrapper.text()).toContain("图像");
    expect(
      wrapper.find('[data-model-option="anthropic/claude-sonnet-5"]').classes(),
    ).toContain("is-selected");

    const search = wrapper.find("[data-model-search]");
    await search.setValue("gpt");
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(1);
    expect(wrapper.find('[data-model-option="openai/gpt-5.1"]').exists()).toBe(
      true,
    );

    await search.setValue("does-not-exist");
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(0);
    expect(wrapper.text()).toContain("没有匹配的模型。");

    await search.setValue("");
    await wrapper.find('[data-model-option="openai/gpt-5.1"]').trigger("click");

    expect(wrapper.find("[data-model-picker]").exists()).toBe(false);
    const input = wrapper.find('input[name="model"]');
    expect((input.element as HTMLInputElement).value).toBe("openai/gpt-5.1");
    expect(trigger.attributes("aria-expanded")).toBe("false");

    await input.setValue("manual/model-2");
    expect((input.element as HTMLInputElement).value).toBe("manual/model-2");
  });

  it("列出模型失败时显示可读消息并支持重试，仍可手动填写并提交模型", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ ok: false, message: "pi 未安装或不在 PATH 中。" }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true, output: modelOutput }));
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mountForm();

    await wrapper.find('button[data-list-models]').trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("pi 未安装或不在 PATH 中。");
    expect(wrapper.find("[data-retry-models]").exists()).toBe(true);

    await wrapper.find("[data-retry-models]").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(3);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(wrapper.find("[data-model-picker]").exists()).toBe(false);

    const input = wrapper.find('input[name="model"]');
    expect((input.element as HTMLInputElement).disabled).toBe(false);
    await input.setValue("manual/model-2");

    await wrapper.find('input[name="id"]').setValue("manual");
    await wrapper.find('textarea[name="prompt"]').setValue("提示词");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.emitted("submit")?.[0]?.[0]).toMatchObject({
      id: "manual",
      model: "manual/model-2",
      prompt: "提示词",
    });
  });

  it("输出无法解析时提示错误而不是显示空列表", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: true, output: "unexpected output" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mountForm();

    await wrapper.find('button[data-list-models]').trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("无法解析模型列表输出。");
    expect(wrapper.findAll("[data-model-option]")).toHaveLength(0);
  });
});
