import { LimeError, errorMessage, isLimeError } from "../errors.js";
import { loadPiSdk, type PiSdkModule } from "./pi-sdk.js";
import { SdkChatEventMapper, sdkMessageText } from "./pi-sdk-events.js";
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
}

export class PiSdkDriver implements ChatDriver {
  private readonly loadSdk: () => Promise<PiSdkModule>;
  private readonly resolveSessionConfig: (
    input: ResolveSdkSessionConfigInput,
  ) => Promise<SdkSessionConfig>;

  constructor(options: PiSdkDriverOptions = {}) {
    this.loadSdk = options.loadSdk ?? loadPiSdk;
    this.resolveSessionConfig =
      options.resolveSessionConfig ?? resolveSdkSessionConfig;
  }

  async readHistory(input: ReadHistoryInput): Promise<HistoryPage> {
    if (input.sessionPath === undefined) {
      return { items: [] };
    }
    const sdk = await this.loadSdk();
    let branch: unknown[];
    try {
      const manager = sdk.SessionManager.open(
        input.sessionPath,
        input.sessionDir,
        input.cwd,
      );
      branch = manager.getBranch();
    } catch (error) {
      throw new LimeError(`读取会话历史失败：${errorMessage(error)}`, {
        code: "READ_CHAT_HISTORY_FAILED",
        hint: "检查会话文件是否完整且可读。",
        cause: error,
      });
    }
    return { items: displayItemsFromBranch(branch) };
  }

  async createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    const sdkConfig = await this.resolveSessionConfig({
      ctx: input.ctx,
      config: input.config,
      runContext: input.runContext,
      ...(input.env === undefined ? {} : { env: input.env }),
      ...(input.userConfigDir === undefined
        ? {}
        : { userConfigDir: input.userConfigDir }),
    });
    const sdk = await this.loadSdk();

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
      throw sessionStartError(error);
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
      throw sessionStartError(error);
    }

    const mapper = new SdkChatEventMapper({ runId: input.runId });
    const unsubscribe = session.subscribe((event: unknown) => {
      for (const mapped of mapper.handle(event)) {
        listener(mapped);
      }
    });

    try {
      await session.bindExtensions({ mode: "print" });
    } catch (error) {
      releaseSession(session, unsubscribe);
      throw sessionStartError(error);
    }

    let abortRequested = false;
    let settled = false;
    const promptTask = (async (): Promise<void> => {
      let finalEvents: ChatEvent[];
      try {
        try {
          await session.prompt(input.message);
          finalEvents = mapper.finalize({ aborted: abortRequested });
        } catch (error) {
          finalEvents = mapper.finalize({
            aborted: abortRequested,
            failure: {
              message: errorMessage(error) || "对话回合运行失败。",
              code: isLimeError(error) ? error.code : "CHAT_TURN_FAILED",
            },
          });
        }
      } finally {
        settled = true;
        releaseSession(session, unsubscribe);
      }
      for (const event of finalEvents) {
        try {
          listener(event);
        } catch {
          // 事件接收方异常不能破坏回合清理。
        }
      }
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

function sessionStartError(error: unknown): Error {
  if (isLimeError(error)) return error;
  return new LimeError(`准备对话回合失败：${errorMessage(error)}`, {
    code: "CHAT_TURN_START_FAILED",
    hint: "检查 Agent 配置、模型凭据、会话文件和用户配置。",
    cause: error,
  });
}

export function displayItemsFromBranch(branch: readonly unknown[]): DisplayItem[] {
  const items: DisplayItem[] = [];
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
      const text = sdkMessageText(message.content, { images: false });
      if (text.length === 0) continue;
      items.push({
        type: "assistant_message",
        id: `${id}:assistant`,
        text,
        ...(timestamp === undefined ? {} : { createdAt: timestamp }),
      });
    }
  }
  return items;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
