import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import { createRunLogger, type RunLogger } from "../logs.js";
import { logsDir } from "../paths.js";
import {
  listSessions,
  newSessionId,
  validateSessionId,
} from "../sessions.js";
import { findChatSession, loadChatScope } from "./history.js";
import type {
  ChatDriver,
  ChatEvent,
  ChatTurnHandle,
  CreateTurnInput,
  UserMessageItem,
} from "./types.js";

export interface StartChatTurnInput {
  agentId: string;
  sessionId?: string;
  message: string;
}

export interface ChatTurn {
  runId: string;
  agentId: string;
  sessionId: string;
  sessionPath?: string;
  subscribe(listener: (event: ChatEvent) => void): () => void;
  abort(): Promise<void>;
  readonly done: Promise<void>;
}

export interface ChatServiceOptions {
  ctx: CoreContext;
  driver: ChatDriver;
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
  now?: () => Date;
}

export class ChatService {
  private readonly ctx: CoreContext;
  private readonly driver: ChatDriver;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly userConfigDir?: string;
  private readonly now: () => Date;
  private readonly activeRuns = new Map<string, TurnRecord>();
  private readonly reservedKeys = new Set<string>();
  private readonly reservedIdsByAgent = new Map<string, Set<string>>();

  constructor(options: ChatServiceOptions) {
    this.ctx = options.ctx;
    this.driver = options.driver;
    if (options.env !== undefined) this.env = options.env;
    if (options.userConfigDir !== undefined) {
      this.userConfigDir = options.userConfigDir;
    }
    this.now = options.now ?? (() => new Date());
  }

  isRunning(agentId: string, sessionId: string): boolean {
    return this.activeRuns.has(runKey(agentId, sessionId));
  }

  async startTurn(input: StartChatTurnInput): Promise<ChatTurn> {
    const message = input.message;
    if (message.trim().length === 0) {
      throw emptyMessageError();
    }

    let sessionId = input.sessionId;
    if (sessionId !== undefined) {
      validateSessionId(sessionId);
    }

    let key: string | undefined;
    let released = false;
    let ownsReservation = false;
    const releaseReservation = (): void => {
      if (!ownsReservation || released) return;
      released = true;
      if (key !== undefined) {
        this.reservedKeys.delete(key);
      }
      if (sessionId !== undefined) {
        const ids = this.reservedIdsByAgent.get(input.agentId);
        if (ids !== undefined) {
          ids.delete(sessionId);
          if (ids.size === 0) {
            this.reservedIdsByAgent.delete(input.agentId);
          }
        }
      }
    };

    let logger: RunLogger | undefined;
    let loggerStarted = false;
    let turn: TurnRecord | undefined;
    let activeRecorded = false;

    try {
      if (sessionId !== undefined) {
        key = runKey(input.agentId, sessionId);
        this.reserveKey(key, input.agentId, sessionId);
        ownsReservation = true;
      }

      const scope = await loadChatScope(this.ctx, input.agentId);
      const { config, runContext, workspace, sessionDir } = scope;
      let sessionPath: string | undefined;

      const sessions = await listSessions(this.ctx, input.agentId, {
        cwd: workspace,
      });
      if (sessionId !== undefined) {
        sessionPath = findChatSession(sessions, sessionId).path;
      } else {
        const existingIds = new Set(sessions.map((entry) => entry.id));
        for (const id of this.reservedIdsByAgent.get(input.agentId) ?? []) {
          existingIds.add(id);
        }
        sessionId = newSessionId(input.agentId, existingIds, this.now());
        key = runKey(input.agentId, sessionId);
        this.reserveKey(key, input.agentId, sessionId);
        ownsReservation = true;
      }

      if (sessionId === undefined || key === undefined) {
        throw new LimeError("无法分配会话 id。", {
          code: "CHAT_TURN_START_FAILED",
        });
      }
      const currentSessionId: string = sessionId;
      const currentKey: string = key;
      const startedAt = this.now();
      logger = createRunLogger(logsDir(this.ctx, input.agentId));
      const runId = logger.runId;
      const runUserItem: UserMessageItem = {
        type: "user_message",
        id: `${runId}:user`,
        text: message,
        createdAt: startedAt.toISOString(),
      };
      await logger.start({
        mode: "web",
        agentId: input.agentId,
        sessionId: currentSessionId,
        cwd: workspace,
        projectTrust: runContext.projectTrust,
      });
      loggerStarted = true;

      const currentLogger = logger;
      turn = new TurnRecord({
        runId,
        agentId: input.agentId,
        sessionId: currentSessionId,
        ...(sessionPath === undefined ? {} : { sessionPath }),
        logger: currentLogger,
        userItem: runUserItem,
        onFinished: () => {
          if (this.activeRuns.get(currentKey) === turn) {
            this.activeRuns.delete(currentKey);
          }
          releaseReservation();
        },
      });

      const createInput: CreateTurnInput = {
        ctx: this.ctx,
        runId,
        agentId: input.agentId,
        sessionId: currentSessionId,
        ...(sessionPath === undefined ? {} : { sessionPath }),
        sessionDir,
        cwd: workspace,
        message,
        userItem: runUserItem,
        config,
        runContext,
        ...(this.env === undefined ? {} : { env: this.env }),
        ...(this.userConfigDir === undefined
          ? {}
          : { userConfigDir: this.userConfigDir }),
      };

      const currentTurn = turn;
      const handle = await this.driver.createTurn(createInput, (event) => {
        currentTurn.onDriverEvent(event);
      });
      turn.setHandle(handle);
      this.activeRuns.set(currentKey, turn);
      activeRecorded = true;
      turn.start();
      Promise.resolve(handle.done).then(
        () => turn?.handleDone(),
        (error) => turn?.handleDone(error),
      );
      return turn;
    } catch (error) {
      if (turn === undefined || !turn.hasStarted()) {
        if (loggerStarted && logger !== undefined) {
          try {
            await logger.finish({ exitCode: 1 });
          } catch {
            // 准备阶段失败时优先保留原始错误。
          }
        }
        if (activeRecorded && key !== undefined) {
          this.activeRuns.delete(key);
        }
        releaseReservation();
      }
      throw error;
    }
  }

  private reserveKey(key: string, agentId: string, sessionId: string): void {
    if (this.reservedKeys.has(key)) {
      throw sessionBusyError();
    }
    this.reservedKeys.add(key);
    let ids = this.reservedIdsByAgent.get(agentId);
    if (ids === undefined) {
      ids = new Set();
      this.reservedIdsByAgent.set(agentId, ids);
    }
    ids.add(sessionId);
  }
}

class TurnRecord implements ChatTurn {
  readonly runId: string;
  readonly agentId: string;
  readonly sessionId: string;
  readonly sessionPath?: string;
  readonly done: Promise<void>;

  private readonly logger: RunLogger;
  private readonly userItem: UserMessageItem;
  private readonly onFinished: () => void;
  private readonly published: ChatEvent[] = [];
  private readonly incoming: ChatEvent[] = [];
  private readonly listeners = new Set<(event: ChatEvent) => void>();
  private readonly resolveDone: () => void;
  private handle: ChatTurnHandle | undefined;
  private started = false;
  private terminalStarted = false;
  private finished = false;

  constructor(input: {
    runId: string;
    agentId: string;
    sessionId: string;
    sessionPath?: string;
    logger: RunLogger;
    userItem: UserMessageItem;
    onFinished: () => void;
  }) {
    this.runId = input.runId;
    this.agentId = input.agentId;
    this.sessionId = input.sessionId;
    if (input.sessionPath !== undefined) {
      this.sessionPath = input.sessionPath;
    }
    this.logger = input.logger;
    this.userItem = input.userItem;
    this.onFinished = input.onFinished;
    let resolveDone = (): void => {};
    this.done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    this.resolveDone = resolveDone;
  }

  setHandle(handle: ChatTurnHandle): void {
    this.handle = handle;
  }

  hasStarted(): boolean {
    return this.started;
  }

  onDriverEvent(event: ChatEvent): void {
    if (event.type === "turn_start") return;
    if (!this.started) {
      this.incoming.push(event);
      return;
    }
    this.publish(event);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.publish({
      type: "turn_start",
      runId: this.runId,
      sessionId: this.sessionId,
      userItem: this.userItem,
    });
    const queued = this.incoming.splice(0);
    for (const event of queued) {
      this.publish(event);
    }
  }

  subscribe(listener: (event: ChatEvent) => void): () => void {
    for (const event of this.published) {
      this.notify(listener, event);
    }
    if (this.finished) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async abort(): Promise<void> {
    if (this.finished || this.handle === undefined) return;
    await this.handle.abort();
  }

  handleDone(error?: unknown): void {
    if (this.terminalStarted || this.finished) return;
    const message =
      error === undefined
        ? "对话回合未正常结束。"
        : `对话回合失败：${errorMessage(error)}`;
    this.publish({
      type: "error",
      item: {
        type: "error",
        id: `${this.runId}:error:0`,
        message,
        code: "CHAT_TURN_FAILED",
      },
    });
    this.publish({
      type: "turn_end",
      runId: this.runId,
      status: "failed",
    });
  }

  private publish(event: ChatEvent): void {
    if (this.finished || this.terminalStarted) return;
    if (event.type === "turn_end") {
      this.terminalStarted = true;
      const finalEvent: ChatEvent = { ...event, runId: this.runId };
      void this.finish(finalEvent);
      return;
    }
    this.append(event);
  }

  private async finish(event: Extract<ChatEvent, { type: "turn_end" }>): Promise<void> {
    try {
      await this.logger.finish({
        exitCode: event.status === "completed" ? 0 : 1,
      });
    } catch {
      // 运行日志写入失败不能阻断回合结束事件。
    }
    this.onFinished();
    this.append(event);
    this.finished = true;
    this.listeners.clear();
    this.resolveDone();
  }

  private append(event: ChatEvent): void {
    this.published.push(event);
    for (const listener of [...this.listeners]) {
      this.notify(listener, event);
    }
  }

  private notify(listener: (event: ChatEvent) => void, event: ChatEvent): void {
    try {
      listener(event);
    } catch {
      // 单个订阅者异常不能影响其余订阅者和回合生命周期。
    }
  }
}

function runKey(agentId: string, sessionId: string): string {
  return `${agentId}\u0000${sessionId}`;
}

function emptyMessageError(): LimeError {
  return new LimeError("消息不能为空。", {
    code: "EMPTY_CHAT_MESSAGE",
    hint: "输入非空文本后再发送。",
  });
}

function sessionBusyError(): LimeError {
  return new LimeError("当前会话已有运行中的回合。", {
    code: "SESSION_BUSY",
    hint: "等待当前回合结束或先停止当前回合。",
  });
}
