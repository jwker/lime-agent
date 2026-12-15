import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMeta } from "../src/api/types.js";
import AgentForm from "../src/components/AgentForm.vue";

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

function mountForm() {
  return mount(AgentForm, { props: { meta } });
}

describe("AgentForm 模型列表", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("点击列出模型时请求当前 keyword、显示加载状态，并原样展示成功文本", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => pending,
    );
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mountForm();

    await wrapper.find('input[name="model"]').setValue("claude");
    const listButton = wrapper.find('button[data-list-models]');
    expect(listButton.text()).toContain("列出模型");
    await listButton.trigger("click");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe("/api/models?keyword=claude");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect(wrapper.find('button[data-list-models]').attributes("disabled")).toBeDefined();
    expect(wrapper.find('button[data-list-models]').text()).toContain("正在加载");
    expect(wrapper.text()).toContain("正在加载模型列表");

    const output = "anthropic/claude-sonnet-5\nopenai/gpt-5.1\n";
    release(jsonResponse({ ok: true, output }));
    await flushPromises();

    expect(wrapper.find("details").exists()).toBe(true);
    expect(wrapper.find("pre").text()).toBe(output.trimEnd());
    expect(wrapper.find('button[data-list-models]').attributes("disabled")).toBeUndefined();
    expect(wrapper.find('button[data-list-models]').text()).toContain("列出模型");
    expect(wrapper.text()).not.toContain("正在加载模型列表");

    const input = wrapper.find('input[name="model"]');
    expect((input.element as HTMLInputElement).value).toBe("claude");
    expect((input.element as HTMLInputElement).disabled).toBe(false);
    await input.setValue("manual/model-2");
    expect((input.element as HTMLInputElement).value).toBe("manual/model-2");
  });

  it("列出模型失败时显示可读消息，仍可手动填写并提交模型", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ ok: false, message: "pi 未安装或不在 PATH 中。" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mountForm();

    await wrapper.find('button[data-list-models]').trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("pi 未安装或不在 PATH 中。");
    expect(wrapper.find("details").exists()).toBe(false);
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
});
