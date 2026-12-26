import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
  PiSdkDriver,
  type ChatEvent,
  type CreateTurnInput,
  type PiSdkModule,
  type SdkSessionConfig,
} from "../src/index.js";

interface FakeSessionOptions {
  onPrompt?: (
    session: FakeSession,
    message: string,
  ) => Promise<void>;
  onBind?: (
    session: FakeSession,
    bindings: unknown,
  ) => Promise<void> | void;
  onAbort?: (session: FakeSession) => void;
}

class FakeSession {
  readonly listeners = new Set<(event: unknown) => void>();
  readonly prompts: string[] = [];
  readonly bindings: unknown[] = [];
  readonly options: FakeSessionOptions;
  disposeCalls = 0;
  abortCalls = 0;
  aborted = false;
  private abortWaiter: (() => void) | undefined;

  constructor(options: FakeSessionOptions = {}) {
    this.options = options;
  }

  subscribe(listener: (event: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async bindExtensions(bindings: unknown): Promise<void> {
    this.bindings.push(bindings);
    if (this.options.onBind !== undefined) {
      await this.options.onBind(this, bindings);
    }
  }

  async prompt(message: string): Promise<void> {
    this.prompts.push(message);
    if (this.options.onPrompt !== undefined) {
      await this.options.onPrompt(this, message);
    }
  }

  async abort(): Promise<void> {
    this.abortCalls += 1;
    this.aborted = true;
    this.options.onAbort?.(this);
    this.abortWaiter?.();
  }

  waitForAbort(): Promise<void> {
    if (this.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      this.abortWaiter = resolve;
    });
  }

  emit(event: unknown): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  dispose(): void {
    this.disposeCalls += 1;
  }
}

function makeInput(overrides: Partial<CreateTurnInput> = {}): CreateTurnInput {
  return {
    ctx: { root: "/tmp/lime-root", ownerId: "local" },
    runId: "run-1",
    agentId: "demo",
    sessionId: "agent-demo-1",
    sessionDir: "/tmp/sessions",
    cwd: "/tmp/workspace",
    message: "你好",
    userItem: {
      type: "user_message",
      id: "run-1:user",
      text: "你好",
      createdAt: "2026-12-16T00:00:00.000Z",
    },
    config: { id: "demo" } as CreateTurnInput["config"],
    runContext: {
      workingDirectory: "/tmp/workspace",
      projectTrust: "ignore",
      isWorkspace: true,
      sessionDir: "/tmp/sessions",
    },
    ...overrides,
  };
}

function makeSdkConfig(overrides: Partial<SdkSessionConfig> = {}): SdkSessionConfig {
  return {
    cwd: "/tmp/workspace",
    sessionDir: "/tmp/sessions",
    userConfigDir: "/tmp/user-config",
    projectTrust: "ignore",
    modelReference: "anthropic/claude-sonnet-5",
    provider: "anthropic",
    modelId: "claude-sonnet-5",
    model: { id: "claude-sonnet-5" },
    thinking: "medium",
    tools: ["read"],
    appendSystemPrompts: [],
    extensionPaths: [],
    skillPaths: [],
    builtinExtensions: [],
    modelRuntime: {},
    settingsManager: {},
    resourceLoader: {},
    ...overrides,
  } as unknown as SdkSessionConfig;
}

function makeSdk(
  session: FakeSession,
  options: {
    createTurn?: (session: FakeSession) => void;
    sessionManager?: unknown;
  } = {},
) {
  const calls = {
    create: [] as unknown[],
    open: [] as unknown[],
    agentSession: [] as unknown[],
  };
  const sessionManager =
    options.sessionManager ??
    ({
      marker: "manager",
    } as Record<string, unknown>);
  const sdk = {
    SessionManager: {
      create(...args: unknown[]) {
        calls.create.push(args);
        return sessionManager;
      },
      open(...args: unknown[]) {
        calls.open.push(args);
        return sessionManager;
      },
    },
    async createAgentSession(options: unknown) {
      calls.agentSession.push(options);
      options && options;
      return { session };
    },
  } as unknown as PiSdkModule;
  return { sdk, calls };
}

function collect(listenerEvents: ChatEvent[]) {
  return (event: ChatEvent) => listenerEvents.push(event);
}

describe("PiSdkDriver.createTurn", () => {
  it("新会话使用 SessionManager.create，转换文本流并每次释放会话", async () => {
    const message = { role: "assistant", content: [] as unknown[] };
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({ type: "message_start", message });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: { type: "text_start", contentIndex: 0 },
        });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_delta",
            contentIndex: 0,
            delta: "你",
          },
        });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_delta",
            contentIndex: 0,
            delta: "好",
          },
        });
        current.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "你好！" }],
            stopReason: "stop",
          },
        });
      },
    });
    const { sdk, calls } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () =>
        makeSdkConfig({
          tools: [],
          noTools: "all",
        }),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(calls.create).toEqual([
      ["/tmp/workspace", "/tmp/sessions", { id: "agent-demo-1" }],
    ]);
    expect(calls.open).toEqual([]);
    expect(calls.agentSession[0]).toMatchObject({
      cwd: "/tmp/workspace",
      agentDir: "/tmp/user-config",
      thinkingLevel: "medium",
      tools: [],
      noTools: "all",
    });
    expect(session.bindings).toHaveLength(1);
    expect(session.bindings[0]).toMatchObject({ mode: "print" });
    expect(
      (session.bindings[0] as { uiContext?: unknown }).uiContext,
    ).toBeDefined();
    expect(session.prompts).toEqual(["你好"]);
    expect(session.disposeCalls).toBe(1);
    expect(session.listeners.size).toBe(0);
    expect(events).toEqual([
      {
        type: "item_start",
        item: { type: "assistant_message", id: "run-1:assistant:0", text: "" },
      },
      { type: "item_delta", itemId: "run-1:assistant:0", delta: "你" },
      { type: "item_delta", itemId: "run-1:assistant:0", delta: "好" },
      {
        type: "item_end",
        item: {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: "你好！",
        },
      },
      { type: "turn_end", runId: "run-1", status: "completed" },
    ]);
  });

  it("草稿分叉新会话把父会话路径传给 create 并写入分支名称", async () => {
    const session = new FakeSession();
    const appendedNames: string[] = [];
    const sessionManager = {
      appendSessionInfo(name: string) {
        appendedNames.push(name);
        return "session-info-1";
      },
    };
    const { sdk, calls } = makeSdk(session, { sessionManager });
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(
      makeInput({
        sessionId: "agent-demo-2",
        parentSessionPath: "/tmp/sessions/source.jsonl",
        sessionName: "原会话（分支）",
      }),
      collect([]),
    );
    await handle.done;

    expect(calls.create).toEqual([
      [
        "/tmp/workspace",
        "/tmp/sessions",
        {
          id: "agent-demo-2",
          parentSession: "/tmp/sessions/source.jsonl",
        },
      ],
    ]);
    expect(appendedNames).toEqual(["原会话（分支）"]);
  });

  it("转换思考和文本增量，以及工具开始、结束事件", async () => {
    const fixedNow = new Date("2026-12-16T03:00:00.000Z");
    const message = { role: "assistant", content: [] as unknown[] };
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({ type: "message_start", message });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "thinking_start",
            contentIndex: 0,
          },
        });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "thinking_delta",
            contentIndex: 0,
            delta: "先想",
          },
        });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_start",
            contentIndex: 1,
          },
        });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_delta",
            contentIndex: 1,
            delta: "答案",
          },
        });
        current.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "先想清楚" },
              { type: "text", text: "最终答案" },
              {
                type: "toolCall",
                id: "call_1",
                name: "read",
                arguments: { path: "a.ts" },
              },
            ],
            stopReason: "toolUse",
          },
        });
        current.emit({
          type: "tool_execution_start",
          toolCallId: "call_1",
          toolName: "read",
          args: { path: "a.ts" },
        });
        current.emit({
          type: "tool_execution_start",
          toolCallId: "nested_1",
          toolName: "read",
          args: { path: "nested.ts" },
          parentToolCallId: "call_1",
        });
        current.emit({
          type: "tool_execution_update",
          toolCallId: "nested_1",
          toolName: "read",
          args: { path: "nested.ts" },
          partialResult: "嵌套读取中",
          parentToolCallId: "call_1",
        });
        current.emit({
          type: "tool_execution_end",
          toolCallId: "nested_1",
          toolName: "read",
          result: "嵌套结果",
          isError: false,
          parentToolCallId: "call_1",
        });
        current.emit({
          type: "tool_execution_start",
          toolName: "bash",
          args: "缺少 id",
        });
        current.emit({
          type: "tool_execution_end",
          toolName: "bash",
          result: "缺少 id",
          isError: false,
        });
        current.emit({
          type: "tool_execution_update",
          toolCallId: "call_1",
          toolName: "read",
          args: { path: "a.ts" },
          partialResult: "读取中",
        });
        current.emit({
          type: "tool_execution_end",
          toolCallId: "call_1",
          toolName: "read",
          result: {
            content: [
              { type: "text", text: "第一行" },
              { type: "image", data: "AAAA", mimeType: "image/png" },
            ],
          },
          isError: false,
          durationMs: 400,
        });
        current.emit({
          type: "tool_execution_start",
          toolCallId: "call_2",
          toolName: "bash",
          args: "echo hi",
        });
        current.emit({
          type: "tool_execution_end",
          toolCallId: "call_2",
          toolName: "bash",
          result: "命令失败",
          isError: true,
        });
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
      now: () => fixedNow,
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    const startedAt = fixedNow.toISOString();
    expect(events).toEqual([
      {
        type: "item_start",
        item: { type: "thinking", id: "run-1:thinking:0", text: "" },
      },
      {
        type: "item_delta",
        itemId: "run-1:thinking:0",
        delta: "先想",
      },
      {
        type: "item_start",
        item: { type: "assistant_message", id: "run-1:assistant:0", text: "" },
      },
      {
        type: "item_delta",
        itemId: "run-1:assistant:0",
        delta: "答案",
      },
      {
        type: "item_end",
        item: { type: "thinking", id: "run-1:thinking:0", text: "先想清楚" },
      },
      {
        type: "item_end",
        item: {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: "最终答案",
        },
      },
      {
        type: "item_start",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_1",
          name: "read",
          status: "running",
          input: JSON.stringify({ path: "a.ts" }, null, 2),
          startedAt,
        },
      },
      {
        type: "item_end",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_1",
          name: "read",
          status: "completed",
          input: JSON.stringify({ path: "a.ts" }, null, 2),
          output: "第一行\n[图片]",
          startedAt,
          endedAt: new Date(fixedNow.getTime() + 400).toISOString(),
        },
      },
      {
        type: "item_start",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_2",
          name: "bash",
          status: "running",
          input: "echo hi",
          startedAt,
        },
      },
      {
        type: "item_end",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_2",
          name: "bash",
          status: "failed",
          input: "echo hi",
          output: "命令失败",
          startedAt,
          endedAt: startedAt,
        },
      },
      { type: "turn_end", runId: "run-1", status: "completed" },
    ]);
  });

  it("多个文本和思考块使用递增的块 id", async () => {
    const message = { role: "assistant" };
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({ type: "message_start", message });
        for (const event of [
          { type: "thinking_start", contentIndex: 0 },
          { type: "thinking_delta", contentIndex: 0, delta: "想一" },
          { type: "text_start", contentIndex: 1 },
          { type: "text_delta", contentIndex: 1, delta: "答一" },
          { type: "thinking_start", contentIndex: 2 },
          { type: "thinking_delta", contentIndex: 2, delta: "想二" },
        ]) {
          current.emit({
            type: "message_update",
            message,
            assistantMessageEvent: event,
          });
        }
        current.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "想一" },
              { type: "text", text: "答一" },
              { type: "thinking", thinking: "想二" },
            ],
            stopReason: "stop",
          },
        });
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(events).toEqual([
      {
        type: "item_start",
        item: { type: "thinking", id: "run-1:thinking:0", text: "" },
      },
      { type: "item_delta", itemId: "run-1:thinking:0", delta: "想一" },
      {
        type: "item_start",
        item: { type: "assistant_message", id: "run-1:assistant:0", text: "" },
      },
      { type: "item_delta", itemId: "run-1:assistant:0", delta: "答一" },
      {
        type: "item_start",
        item: { type: "thinking", id: "run-1:thinking:1", text: "" },
      },
      { type: "item_delta", itemId: "run-1:thinking:1", delta: "想二" },
      {
        type: "item_end",
        item: { type: "thinking", id: "run-1:thinking:0", text: "想一" },
      },
      {
        type: "item_end",
        item: {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: "答一",
        },
      },
      {
        type: "item_end",
        item: { type: "thinking", id: "run-1:thinking:1", text: "想二" },
      },
      { type: "turn_end", runId: "run-1", status: "completed" },
    ]);
  });

  it("回合异常结束时将未完成工具标记为失败", async () => {
    const fixedNow = new Date("2026-12-16T04:00:00.000Z");
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({
          type: "tool_execution_start",
          toolCallId: "call_1",
          toolName: "bash",
          args: "sleep 10",
        });
        throw new Error("连接中断");
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
      now: () => fixedNow,
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    const startedAt = fixedNow.toISOString();
    expect(events).toEqual([
      {
        type: "item_start",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_1",
          name: "bash",
          status: "running",
          input: "sleep 10",
          startedAt,
        },
      },
      {
        type: "item_end",
        item: {
          type: "tool_call",
          id: "run-1:tool:call_1",
          name: "bash",
          status: "failed",
          input: "sleep 10",
          output: "工具执行未完成。",
          startedAt,
          endedAt: startedAt,
        },
      },
      {
        type: "error",
        item: {
          type: "error",
          id: "run-1:error:0",
          message: "连接中断",
          code: "CHAT_TURN_FAILED",
        },
      },
      { type: "turn_end", runId: "run-1", status: "failed" },
    ]);
  });

  it("扩展请求交互确认时中止回合并产生错误事件和失败结束，且不挂起", async () => {
    const message = { role: "assistant" };
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({ type: "message_start", message });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_delta",
            contentIndex: 0,
            delta: "部分",
          },
        });
        const bindings = current.bindings[0] as {
          uiContext?: {
            confirm(title: string, text: string): Promise<boolean>;
          };
        };
        expect(bindings.uiContext).toBeDefined();
        expect(
          await bindings.uiContext!.confirm("危险操作", "是否继续？"),
        ).toBe(false);
        await new Promise(() => {});
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(session.abortCalls).toBe(1);
    expect(session.disposeCalls).toBe(1);
    expect(events).toEqual([
      {
        type: "item_start",
        item: { type: "assistant_message", id: "run-1:assistant:0", text: "" },
      },
      { type: "item_delta", itemId: "run-1:assistant:0", delta: "部分" },
      {
        type: "item_end",
        item: {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: "部分",
        },
      },
      {
        type: "error",
        item: {
          type: "error",
          id: "run-1:error:0",
          message: "扩展请求交互确认，Web 对话无法回答：危险操作。",
          code: "EXTENSION_INTERACTION_REQUIRED",
        },
      },
      { type: "turn_end", runId: "run-1", status: "failed" },
    ]);
  });

  it("绑定扩展阶段请求交互确认时不调用 prompt，直接以失败回合收尾", async () => {
    const session = new FakeSession({
      async onBind(_current, bindings) {
        const ui = (
          bindings as {
            uiContext: {
              select(title: string, options: string[]): Promise<string | undefined>;
              theme: { fg(color: string, text: string): string };
            };
          }
        ).uiContext;
        expect(ui.theme.fg("accent", "文本")).toBe("文本");
        expect(await ui.select("选择操作", ["A", "B"])).toBeUndefined();
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(session.prompts).toEqual([]);
    expect(session.disposeCalls).toBe(1);
    expect(events).toEqual([
      {
        type: "error",
        item: {
          type: "error",
          id: "run-1:error:0",
          message: "扩展请求交互确认，Web 对话无法回答：选择操作。",
          code: "EXTENSION_INTERACTION_REQUIRED",
        },
      },
      { type: "turn_end", runId: "run-1", status: "failed" },
    ]);
  });

  it("新会话在扩展交互失败收尾时保留用户消息，后续可按同一会话重试", async () => {
    const root = await mkdtemp(join(tmpdir(), "lime-sdk-driver-bind-fail-"));
    const workspace = await mkdtemp(join(tmpdir(), "lime-sdk-workspace-bind-"));
    try {
      const sessionDir = join(root, "sessions");
      const session = new FakeSession({
        async onBind(_current, bindings) {
          const ui = (
            bindings as {
              uiContext: {
                confirm(title: string, text: string): Promise<boolean>;
                theme: { fg(color: string, text: string): string };
              };
            }
          ).uiContext;
          expect(ui.theme.fg("accent", "文本")).toBe("文本");
          await ui.confirm("危险操作", "是否继续？");
        },
      });
      const sdk = {
        SessionManager,
        async createAgentSession() {
          return { session };
        },
      } as unknown as PiSdkModule;
      const events: ChatEvent[] = [];
      const driver = new PiSdkDriver({
        loadSdk: async () => sdk,
        resolveSessionConfig: async () =>
          makeSdkConfig({ cwd: workspace, sessionDir }),
      });

      const handle = await driver.createTurn(
        makeInput({
          cwd: workspace,
          sessionDir,
          sessionId: "agent-demo-bind-fail",
          sessionPath: undefined,
        }),
        collect(events),
      );
      await handle.done;

      expect(session.prompts).toEqual([]);
      expect(events.at(-1)).toEqual({
        type: "turn_end",
        runId: "run-1",
        status: "failed",
      });
      const files = await readdir(sessionDir);
      expect(files).toHaveLength(1);
      const sessionPath = join(sessionDir, files[0]!);
      const raw = await readFile(sessionPath, "utf8");
      expect(raw).not.toContain("EXTENSION_INTERACTION_REQUIRED");
      expect(raw).not.toContain('"type":"error"');

      const history = await driver.readHistory({
        agentId: "demo",
        sessionId: "agent-demo-bind-fail",
        sessionPath,
        sessionDir,
        cwd: workspace,
      });
      expect(history.items).toEqual([
        expect.objectContaining({ type: "user_message", text: "你好" }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it("读取历史加载 SDK 失败时脱敏路径和凭据", async () => {
    const secret = "sk-history-secret-123456";
    const driver = new PiSdkDriver({
      loadSdk: async () => {
        throw new Error(`加载失败 ${secret} /tmp/sessions/old.jsonl`);
      },
    });

    let caught: unknown;
    try {
      await driver.readHistory({
        agentId: "demo",
        sessionId: "agent-demo-1",
        sessionPath: "/tmp/sessions/old.jsonl",
        sessionDir: "/tmp/sessions",
        cwd: "/tmp/workspace",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: "READ_CHAT_HISTORY_FAILED" });
    const error = caught as Error;
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain("/tmp/sessions");
    expect(error.cause).toBeUndefined();
  });

  it("失败错误信息脱敏服务器绝对路径和模型凭据", async () => {
    const secret = "sk-driver-secret-123456";
    const session = new FakeSession({
      async onPrompt() {
        throw new Error(
          `调用失败：${secret} 路径 /tmp/lime-root/agents/demo 配置 /tmp/user-config/auth.json`,
        );
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(
      makeInput({
        env: { ANTHROPIC_API_KEY: secret },
        userConfigDir: "/tmp/user-config",
      }),
      collect(events),
    );
    await handle.done;

    const errorEvent = events.find((event) => event.type === "error");
    expect(errorEvent).toBeDefined();
    if (errorEvent?.type !== "error") throw new Error("missing error event");
    expect(errorEvent.item.message).toContain("调用失败");
    expect(errorEvent.item.message).not.toContain(secret);
    expect(errorEvent.item.message).not.toContain("/tmp/lime-root");
    expect(errorEvent.item.message).not.toContain("/tmp/user-config");
    expect(errorEvent.item.code).toBe("CHAT_TURN_FAILED");
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: "run-1",
      status: "failed",
    });
  });

  it("失败回合不把错误展示项写入会话文件，历史读取不返回错误项", async () => {
    const root = await mkdtemp(join(tmpdir(), "lime-sdk-driver-fail-"));
    const workspace = await mkdtemp(join(tmpdir(), "lime-sdk-workspace-fail-"));
    try {
      const sessionDir = join(root, "sessions");
      let manager: SessionManager | undefined;
      const session = new FakeSession({
        async onPrompt(current) {
          manager?.appendMessage({
            role: "user",
            content: "请回答",
            timestamp: Date.now(),
          });
          manager?.appendMessage({
            role: "assistant",
            content: [{ type: "text", text: "部分" }],
            api: "anthropic-messages",
            provider: "anthropic",
            model: "claude-sonnet-5",
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "error",
            errorMessage: "模型调用失败：内部错误",
            timestamp: Date.now(),
          });
          current.emit({
            type: "message_end",
            message: {
              role: "assistant",
              content: [{ type: "text", text: "部分" }],
              stopReason: "error",
              errorMessage: "模型调用失败：内部错误",
            },
          });
        },
      });
      const sdk = {
        SessionManager,
        async createAgentSession(options: { sessionManager?: SessionManager }) {
          manager = options.sessionManager;
          return { session };
        },
      } as unknown as PiSdkModule;
      const events: ChatEvent[] = [];
      const driver = new PiSdkDriver({
        loadSdk: async () => sdk,
        resolveSessionConfig: async () =>
          makeSdkConfig({ cwd: workspace, sessionDir }),
      });

      const handle = await driver.createTurn(
        makeInput({
          cwd: workspace,
          sessionDir,
          sessionId: "agent-demo-1",
          sessionPath: undefined,
        }),
        collect(events),
      );
      await handle.done;

      expect(events.at(-1)).toEqual({
        type: "turn_end",
        runId: "run-1",
        status: "failed",
      });
      expect(
        events.some(
          (event) => event.type === "error" && event.item.code === "MODEL_ERROR",
        ),
      ).toBe(true);

      const files = await readdir(sessionDir);
      expect(files).toHaveLength(1);
      const sessionPath = join(sessionDir, files[0]!);
      const raw = await readFile(sessionPath, "utf8");
      expect(raw).not.toContain("MODEL_ERROR");
      expect(raw).not.toContain('"type":"error"');

      const history = await driver.readHistory({
        agentId: "demo",
        sessionId: "agent-demo-1",
        sessionPath,
        sessionDir,
        cwd: workspace,
      });
      expect(history.items.some((item) => item.type === "error")).toBe(false);
      expect(history.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "assistant_message",
            text: "部分",
          }),
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it("已有会话使用 SessionManager.open 打开现有文件", async () => {
    const session = new FakeSession();
    const { sdk, calls } = makeSdk(session);
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(
      makeInput({ sessionPath: "/tmp/sessions/old.jsonl" }),
      () => {},
    );
    await handle.done;

    expect(calls.create).toEqual([]);
    expect(calls.open).toEqual([
      ["/tmp/sessions/old.jsonl", "/tmp/sessions", "/tmp/workspace"],
    ]);
  });

  it("准备会话失败时包装错误，不调用 prompt", async () => {
    const session = new FakeSession();
    const { sdk } = makeSdk(session);
    sdk.SessionManager = {
      create() {
        throw new Error("disk full");
      },
      open() {
        throw new Error("disk full");
      },
    } as unknown as PiSdkModule["SessionManager"];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    await expect(driver.createTurn(makeInput(), () => {})).rejects.toMatchObject(
      { code: "CHAT_TURN_START_FAILED" },
    );
    expect(session.prompts).toEqual([]);
  });

  it("模型错误保留部分文本并产生错误事件和失败结束", async () => {
    const message = { role: "assistant" };
    const session = new FakeSession({
      async onPrompt(current) {
        current.emit({ type: "message_start", message });
        current.emit({
          type: "message_update",
          message,
          assistantMessageEvent: {
            type: "text_delta",
            contentIndex: 0,
            delta: "部分",
          },
        });
        current.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "部分" }],
            stopReason: "error",
            errorMessage: "模型调用失败：限流",
          },
        });
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(events.slice(-3)).toEqual([
      {
        type: "item_end",
        item: {
          type: "assistant_message",
          id: "run-1:assistant:0",
          text: "部分",
        },
      },
      {
        type: "error",
        item: {
          type: "error",
          id: "run-1:error:0",
          message: "模型调用失败：限流",
          code: "MODEL_ERROR",
        },
      },
      { type: "turn_end", runId: "run-1", status: "failed" },
    ]);
    expect(session.disposeCalls).toBe(1);
  });

  it("prompt 拒绝产生失败事件并释放会话", async () => {
    const session = new FakeSession({
      async onPrompt() {
        throw new Error("SDK 拒绝执行");
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    await handle.done;

    expect(events).toEqual([
      {
        type: "error",
        item: {
          type: "error",
          id: "run-1:error:0",
          message: "SDK 拒绝执行",
          code: "CHAT_TURN_FAILED",
        },
      },
      { type: "turn_end", runId: "run-1", status: "failed" },
    ]);
    expect(session.disposeCalls).toBe(1);
  });

  it("abort 调用 session.abort，等待收敛后产生 cancelled 并释放", async () => {
    let releasePrompt!: () => void;
    const message = { role: "assistant" };
    const session = new FakeSession({
      async onPrompt(current) {
        await current.waitForAbort();
        current.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [],
            stopReason: "aborted",
          },
        });
        releasePrompt();
      },
    });
    const { sdk } = makeSdk(session);
    const events: ChatEvent[] = [];
    const driver = new PiSdkDriver({
      loadSdk: async () => sdk,
      resolveSessionConfig: async () => makeSdkConfig(),
    });

    const handle = await driver.createTurn(makeInput(), collect(events));
    void releasePrompt;
    await handle.abort();
    await handle.done;

    expect(session.abortCalls).toBe(1);
    expect(session.disposeCalls).toBe(1);
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: "run-1",
      status: "cancelled",
    });
    void message;
  });

  it("真实 SessionManager 下发送前不创建文件，写入消息后产生会话文件", async () => {
    const root = await mkdtemp(join(tmpdir(), "lime-sdk-driver-"));
    const workspace = await mkdtemp(join(tmpdir(), "lime-sdk-workspace-"));
    try {
      const sessionDir = join(root, "sessions");
      let releasePrompt!: () => void;
      const gate = new Promise<void>((resolve) => {
        releasePrompt = resolve;
      });
      let manager: SessionManager | undefined;
      const session = new FakeSession({
        async onPrompt(current) {
          await gate;
          manager?.appendMessage({
            role: "user",
            content: "你好",
            timestamp: Date.now(),
          });
          manager?.appendMessage({
            role: "assistant",
            content: [{ type: "text", text: "你好！" }],
            api: "anthropic-messages",
            provider: "anthropic",
            model: "claude-sonnet-5",
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "stop",
            timestamp: Date.now(),
          });
          current.emit({
            type: "message_end",
            message: {
              role: "assistant",
              content: [{ type: "text", text: "你好！" }],
              stopReason: "stop",
            },
          });
        },
      });
      const sdk = {
        SessionManager,
        async createAgentSession(options: { sessionManager?: SessionManager }) {
          manager = options.sessionManager;
          return { session };
        },
      } as unknown as PiSdkModule;
      const driver = new PiSdkDriver({
        loadSdk: async () => sdk,
        resolveSessionConfig: async () =>
          makeSdkConfig({ cwd: workspace, sessionDir }),
      });

      const handle = await driver.createTurn(
        makeInput({
          cwd: workspace,
          sessionDir,
          sessionId: "agent-demo-1",
          sessionPath: undefined,
        }),
        () => {},
      );

      await expect(readdir(sessionDir)).rejects.toMatchObject({
        code: "ENOENT",
      });
      releasePrompt();
      await handle.done;

      const files = await readdir(sessionDir);
      expect(files).toHaveLength(1);
      expect(files[0]).toContain("agent-demo-1");
      const content = await readFile(join(sessionDir, files[0]!), "utf8");
      const header = JSON.parse(content.split("\n")[0]!) as { id: string };
      expect(header.id).toBe("agent-demo-1");
      expect(content).toContain("你好！");
      expect(session.disposeCalls).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
