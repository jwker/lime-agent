import { existsSync } from "node:fs";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { LimeError, errorMessage, isLimeError } from "../errors.js";
import { resolveUserPiDir } from "../runtime/launch-config.js";
import { loadPiSdk, type PiSdkModule } from "./pi-sdk.js";
import { SdkChatEventMapper, sdkMessageText } from "./pi-sdk-events.js";
import { formatToolOutput, formatToolValue } from "./pi-sdk-format.js";
import {
  sanitizeChatError,
  sanitizeChatErrorMessage,
  type SanitizeChatErrorOptions,
} from "./sanitize.js";
import {
  resolveSdkSessionConfig,
  type ResolveSdkSessionConfigInput,
  type SdkSessionConfig,
} from "./sdk-options.js";
import type {
  ChatDriver,
  ChatEvent,
  ChatTurnHandle,
  CreateTurnInput,
  DisplayItem,
  HistoryPage,
  ReadHistoryInput,
} from "./types.js";

interface BranchEntry {
  id?: unknown;
  type?: unknown;
  timestamp?: unknown;
  message?: unknown;
}

export interface PiSdkDriverOptions {
  loadSdk?: () => Promise<PiSdkModule>;
  resolveSessionConfig?: (
    input: ResolveSdkSessionConfigInput,
  ) => Promise<SdkSessionConfig>;
  now?: () => Date;
}

export class PiSdkDriver implements ChatDriver {
  private readonly loadSdk: () => Promise<PiSdkModule>;
  private readonly resolveSessionConfig: (
    input: ResolveSdkSessionConfigInput,
  ) => Promise<SdkSessionConfig>;
  private readonly now: (() => Date) | undefined;

  constructor(options: PiSdkDriverOptions = {}) {
    this.loadSdk = options.loadSdk ?? loadPiSdk;
    this.resolveSessionConfig =
      options.resolveSessionConfig ?? resolveSdkSessionConfig;
    this.now = options.now;
  }

  async readHistory(input: ReadHistoryInput): Promise<HistoryPage> {
    if (input.sessionPath === undefined) {
      return { items: [] };
    }
    let branch: unknown[];
    try {
      const sdk = await this.loadSdk();
      const manager = sdk.SessionManager.open(
        input.sessionPath,
        input.sessionDir,
        input.cwd,
      );
      branch = manager.getBranch();
    } catch (error) {
      throw new LimeError(
        `读取会话历史失败：${sanitizeChatErrorMessage(errorMessage(error), {
          paths: [input.sessionPath, input.sessionDir, input.cwd],
          env: process.env,
        })}`,
        {
          code: "READ_CHAT_HISTORY_FAILED",
          hint: "检查会话文件是否完整且可读。",
        },
      );
    }
    return { items: displayItemsFromBranch(branch) };
  }

  async createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    const env = input.env ?? process.env;
    const baseSanitizeOptions: SanitizeChatErrorOptions = {
      env,
      paths: [
        input.ctx.root,
        input.cwd,
        input.sessionDir,
        input.runContext.workingDirectory,
        input.runContext.sessionDir,
        input.userConfigDir,
        ...(input.userConfigDir === undefined ? [resolveUserPiDir(env)] : []),
      ],
    };

    let sdkConfig: SdkSessionConfig;
    try {
      sdkConfig = await this.resolveSessionConfig({
        ctx: input.ctx,
        config: input.config,
        runContext: input.runContext,
        ...(input.env === undefined ? {} : { env: input.env }),
        ...(input.userConfigDir === undefined
          ? {}
          : { userConfigDir: input.userConfigDir }),
      });
    } catch (error) {
      throw sanitizeChatError(error, baseSanitizeOptions);
    }
    const sanitizeOptions: SanitizeChatErrorOptions = {
      ...baseSanitizeOptions,
      paths: [
        ...(baseSanitizeOptions.paths ?? []),
        sdkConfig.cwd,
        sdkConfig.sessionDir,
        sdkConfig.userConfigDir,
      ],
    };
    const sanitizeEvent = (event: ChatEvent): ChatEvent =>
      event.type === "error"
        ? {
            ...event,
            item: {
              ...event.item,
              message: sanitizeChatErrorMessage(
                event.item.message,
                sanitizeOptions,
              ),
            },
          }
        : event;
    const deliver = (events: readonly ChatEvent[]): void => {
      for (const event of events) {
        try {
          listener(sanitizeEvent(event));
        } catch {
          // 事件接收方异常不能破坏回合清理。
        }
      }
    };

    let sdk: PiSdkModule;
    try {
      sdk = await this.loadSdk();
    } catch (error) {
      throw sanitizeChatError(error, sanitizeOptions);
    }

    let sessionManager;
    try {
      sessionManager =
        input.sessionPath === undefined
          ? sdk.SessionManager.create(sdkConfig.cwd, sdkConfig.sessionDir, {
              id: input.sessionId,
            })
          : sdk.SessionManager.open(
              input.sessionPath,
              sdkConfig.sessionDir,
              sdkConfig.cwd,
            );
    } catch (error) {
      throw sessionStartError(error, sanitizeOptions);
    }

    let session;
    try {
      const result = await sdk.createAgentSession({
        cwd: sdkConfig.cwd,
        agentDir: sdkConfig.userConfigDir,
        modelRuntime: sdkConfig.modelRuntime,
        model: sdkConfig.model,
        thinkingLevel: sdkConfig.thinking,
        tools: sdkConfig.tools,
        ...(sdkConfig.noTools === undefined
          ? {}
          : { noTools: sdkConfig.noTools }),
        resourceLoader: sdkConfig.resourceLoader,
        sessionManager,
        settingsManager: sdkConfig.settingsManager,
      });
      session = result.session;
    } catch (error) {
      throw sessionStartError(error, sanitizeOptions);
    }

    const mapper = new SdkChatEventMapper({
      runId: input.runId,
      ...(this.now === undefined ? {} : { now: this.now }),
    });
    const unsubscribe = session.subscribe((event: unknown) => {
      deliver(mapper.handle(event));
    });

    let abortRequested = false;
    let settled = false;
    let binding = true;
    let extensionFailure:
      | { message: string; code: string }
      | undefined;
    let resolveExtensionFailure: () => void = () => {};
    const extensionFailurePromise = new Promise<void>((resolve) => {
      resolveExtensionFailure = resolve;
    });
    const recordInteraction = (rawTitle: string): void => {
      if (extensionFailure !== undefined) return;
      const title =
        sanitizeChatErrorMessage(rawTitle, sanitizeOptions).trim() || "未命名交互";
      extensionFailure = {
        message: `扩展请求交互确认，Web 对话无法回答：${title}。`,
        code: "EXTENSION_INTERACTION_REQUIRED",
      };
      resolveExtensionFailure();
      if (!binding && !settled) {
        try {
          void Promise.resolve(session.abort()).catch(() => {
            // 中止失败由失败结束事件收尾。
          });
        } catch {
          // 中止失败由失败结束事件收尾。
        }
      }
    };
    const uiContext = createWebExtensionUiContext(recordInteraction);

    try {
      await session.bindExtensions({ mode: "print", uiContext });
    } catch (error) {
      releaseSession(session, unsubscribe);
      throw sessionStartError(error, sanitizeOptions);
    }
    binding = false;

    const promptTask = (async (): Promise<void> => {
      let finalEvents: ChatEvent[] = [];
      try {
        if (extensionFailure !== undefined) {
          finalEvents = mapper.finalize({
            aborted: abortRequested,
            failure: extensionFailure,
          });
        } else {
          let caughtError: unknown;
          let hasError = false;
          try {
            const promptOutcome = await Promise.race([
              session.prompt(input.message).then(
                () => ({ kind: "resolved" as const }),
                (error: unknown) => ({ kind: "rejected" as const, error }),
              ),
              extensionFailurePromise.then(() => ({
                kind: "interaction" as const,
              })),
            ]);
            if (promptOutcome.kind === "rejected") {
              caughtError = promptOutcome.error;
              hasError = true;
            }
          } catch (error) {
            caughtError = error;
            hasError = true;
          }
          if (!abortRequested && extensionFailure !== undefined) {
            finalEvents = mapper.finalize({
              aborted: abortRequested,
              failure: extensionFailure,
            });
          } else if (hasError) {
            finalEvents = mapper.finalize({
              aborted: abortRequested,
              failure: {
                message: sanitizeChatErrorMessage(
                  errorMessage(caughtError) || "对话回合运行失败。",
                  sanitizeOptions,
                ),
                code: isLimeError(caughtError)
                  ? caughtError.code
                  : "CHAT_TURN_FAILED",
              },
            });
          } else {
            finalEvents = mapper.finalize({ aborted: abortRequested });
          }
        }
      } finally {
        settled = true;
        const finalEvent = finalEvents.at(-1);
        if (finalEvent?.type === "turn_end" && finalEvent.status !== "completed") {
          ensureSessionPersistedOnUnfinishedTurn(
            sessionManager,
            input.sessionPath,
            input.message,
          );
        }
        releaseSession(session, unsubscribe);
      }
      deliver(finalEvents);
    })();

    return {
      async abort(): Promise<void> {
        if (settled) return;
        abortRequested = true;
        try {
          await session.abort();
        } catch {
          // 中止失败由回合同步结束兜底。
        }
      },
      done: promptTask.then(
        () => undefined,
        () => undefined,
      ),
    };
  }
}

function releaseSession(
  session: { dispose(): void },
  unsubscribe: () => void,
): void {
  try {
    unsubscribe();
  } catch {
    // 清理阶段忽略取消订阅失败。
  }
  try {
    session.dispose();
  } catch {
    // 释放失败不应阻止回合结束事件。
  }
}

function sessionStartError(
  error: unknown,
  sanitizeOptions: SanitizeChatErrorOptions,
): Error {
  if (isLimeError(error)) return sanitizeChatError(error, sanitizeOptions);
  return new LimeError(
    `准备对话回合失败：${sanitizeChatErrorMessage(errorMessage(error), sanitizeOptions)}`,
    {
      code: "CHAT_TURN_START_FAILED",
      hint: "检查 Agent 配置、模型凭据、会话文件和用户配置。",
    },
  );
}

interface PersistableSessionManager {
  getSessionFile?(): string | undefined;
  appendMessage?(message: unknown): unknown;
}

function ensureSessionPersistedOnUnfinishedTurn(
  sessionManager: unknown,
  sessionPath: string | undefined,
  message: string,
): void {
  if (sessionPath !== undefined) return;
  const manager = sessionManager as PersistableSessionManager;
  if (
    typeof manager.getSessionFile !== "function" ||
    typeof manager.appendMessage !== "function"
  ) {
    return;
  }
  try {
    const file = manager.getSessionFile();
    if (file === undefined || existsSync(file)) return;
    manager.appendMessage({
      role: "user",
      content: message,
      timestamp: Date.now(),
    });
  } catch {
    // 收尾持久化失败不能阻止失败回合结束事件。
  }
}

function createWebExtensionUiContext(
  onInteraction: (title: string) => void,
): ExtensionUIContext {
  const ui = {
    select: (title: string) => {
      onInteraction(title);
      return Promise.resolve(undefined);
    },
    confirm: (title: string) => {
      onInteraction(title);
      return Promise.resolve(false);
    },
    input: (title: string) => {
      onInteraction(title);
      return Promise.resolve(undefined);
    },
    editor: (title: string) => {
      onInteraction(title);
      return Promise.resolve(undefined);
    },
    custom: (titleOrFactory: unknown) => {
      onInteraction("自定义界面");
      void titleOrFactory;
      return Promise.resolve(undefined);
    },
    notify: () => {},
    onTerminalInput: () => () => {},
    setStatus: () => {},
    setWorkingMessage: () => {},
    setWorkingVisible: () => {},
    setWorkingIndicator: () => {},
    setHiddenThinkingLabel: () => {},
    setWidget: () => {},
    setFooter: () => {},
    setHeader: () => {},
    setTitle: () => {},
    pasteToEditor: () => {},
    setEditorText: () => {},
    getEditorText: () => "",
    addAutocompleteProvider: () => {},
    setEditorComponent: () => {},
    getEditorComponent: () => undefined,
    theme: createWebExtensionTheme(),
    getAllThemes: () => [],
    getTheme: () => undefined,
    setTheme: () => ({ success: false, error: "Web 对话不支持主题设置。" }),
    getToolsExpanded: () => false,
    setToolsExpanded: () => {},
  };
  return ui as unknown as ExtensionUIContext;
}

type ToolCallItem = Extract<DisplayItem, { type: "tool_call" }>;

export function displayItemsFromBranch(branch: readonly unknown[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  const toolsByCallId = new Map<string, ToolCallItem>();
  for (const raw of branch) {
    if (!isPlainObject(raw)) continue;
    const entry = raw as BranchEntry;
    if (entry.type !== "message" || !isPlainObject(entry.message)) continue;
    const id = typeof entry.id === "string" && entry.id.length > 0
      ? entry.id
      : undefined;
    if (id === undefined) continue;
    const timestamp =
      typeof entry.timestamp === "string" && entry.timestamp.length > 0
        ? entry.timestamp
        : undefined;
    const message = entry.message;

    if (message.role === "user") {
      const text = sdkMessageText(message.content, { images: true });
      if (text.length === 0) continue;
      items.push({
        type: "user_message",
        id: `${id}:user`,
        text,
        createdAt: timestamp ?? new Date(0).toISOString(),
      });
      continue;
    }

    if (message.role === "assistant") {
      appendAssistantItems(items, toolsByCallId, {
        id,
        timestamp,
        content: message.content,
      });
      continue;
    }

    if (message.role === "toolResult") {
      const toolCallId =
        typeof message.toolCallId === "string" ? message.toolCallId : "";
      const tool = toolsByCallId.get(toolCallId);
      if (tool === undefined) continue;
      tool.status = message.isError === true ? "failed" : "completed";
      tool.output = formatToolOutput({ content: message.content });
      if (timestamp !== undefined) {
        tool.endedAt = timestamp;
      }
    }
  }
  return items;
}

function appendAssistantItems(
  items: DisplayItem[],
  toolsByCallId: Map<string, ToolCallItem>,
  input: { id: string; timestamp: string | undefined; content: unknown },
): void {
  const blocks =
    typeof input.content === "string"
      ? [{ type: "text", text: input.content }]
      : Array.isArray(input.content)
        ? input.content
        : [];
  let assistantCount = 0;
  let thinkingCount = 0;
  let toolCount = 0;
  for (const block of blocks) {
    if (!isPlainObject(block)) continue;
    if (block.type === "thinking" && typeof block.thinking === "string") {
      if (block.thinking.length === 0) continue;
      const suffix = thinkingCount === 0 ? "" : `:${thinkingCount}`;
      thinkingCount += 1;
      items.push({
        type: "thinking",
        id: `${input.id}:thinking${suffix}`,
        text: block.thinking,
      });
      continue;
    }
    if (block.type === "text" && typeof block.text === "string") {
      if (block.text.length === 0) continue;
      const suffix = assistantCount === 0 ? "" : `:${assistantCount}`;
      assistantCount += 1;
      items.push({
        type: "assistant_message",
        id: `${input.id}:assistant${suffix}`,
        text: block.text,
        ...(input.timestamp === undefined
          ? {}
          : { createdAt: input.timestamp }),
      });
      continue;
    }
    if (block.type === "toolCall") {
      const toolCallId =
        typeof block.id === "string" && block.id.length > 0
          ? block.id
          : undefined;
      const key = toolCallId ?? `call-${toolCount}`;
      const name =
        typeof block.name === "string" && block.name.length > 0
          ? block.name
          : "tool";
      const item: ToolCallItem = {
        type: "tool_call",
        id: `${input.id}:tool:${toolCallId ?? String(toolCount)}`,
        name,
        status: "running",
        input: formatToolValue(block.arguments),
        ...(input.timestamp === undefined
          ? {}
          : { startedAt: input.timestamp }),
      };
      toolCount += 1;
      items.push(item);
      toolsByCallId.set(key, item);
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createWebExtensionTheme(): ExtensionUIContext["theme"] {
  const identity = (text: string): string => text;
  const theme = new Proxy(
    {},
    {
      get(_target, property: string | symbol): unknown {
        if (property === "appearance") return "dark";
        if (property === "name") return "web";
        if (property === "colors") {
          return new Proxy(
            {},
            {
              get() {
                return "";
              },
            },
          );
        }
        if (property === "style") return (text: string) => text;
        if (property === "fg" || property === "bg") {
          return (_color: string, text: string) => text;
        }
        if (
          property === "bold" ||
          property === "italic" ||
          property === "underline" ||
          property === "inverse" ||
          property === "strikethrough"
        ) {
          return identity;
        }
        if (
          property === "getThinkingBorderColor" ||
          property === "getBashModeBorderColor"
        ) {
          return () => identity;
        }
        if (property === "getFgAnsi" || property === "getBgAnsi") {
          return () => "";
        }
        if (property === "getColorMode") return () => "truecolor";
        return undefined;
      },
    },
  );
  return theme as unknown as ExtensionUIContext["theme"];
}
