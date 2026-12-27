import { rm } from "node:fs/promises";
import type { CoreContext } from "../context.js";
import {
  isBuiltInAgentId,
  isDirectModelAgentId,
} from "../builtin-agents.js";
import {
  appendDirectModelSelection,
  createDirectSessionFile,
  directSessionFilePath,
  ensureDirectModelDirs,
  listDirectSessions,
  readDirectCompletedMessages,
  readDirectSessionModel,
  readLastDirectModel,
  writeLastDirectModel,
} from "../direct-model/store.js";
import {
  PiDirectModelRuntime,
  type DirectModelContextMessage,
  type DirectModelDescriptor,
  type DirectModelRuntime,
} from "../direct-model/runtime.js";
import { createDirectTurnHandle } from "../direct-model/turn.js";
import { LimeError, errorMessage } from "../errors.js";
import { createRunLogger, type RunLogger } from "../logs.js";
import { resolveDefaultModel } from "../model-defaults.js";
import {
  directModelDir,
  directModelLogsDir,
  directModelSessionsDir,
  logsDir,
} from "../paths.js";
import { resolveUserPiDir } from "../runtime/launch-config.js";
import {
  listSessions,
  newSessionId,
  parseSessionFile,
  validateSessionId,
} from "../sessions.js";
import { branchSessionName } from "./branching.js";
import {
  archiveChatSession as archiveChatSessionFile,
  clearChatTrash as clearChatTrashFiles,
  listChatTrash as listChatTrashItems,
  permanentDeleteChatSession as permanentDeleteChatSessionFile,
  restoreChatSession as restoreChatSessionFile,
  type ChatTrashItem,
} from "./trash.js";
import {
  findChatSession,
  loadChatScope,
  normalizeSessionName,
} from "./history.js";
import {
  sanitizeChatError,
  sanitizeChatErrorMessage,
  type SanitizeChatErrorOptions,
} from "./sanitize.js";
import type {
  BranchSessionInput,
  ChatBranchSessionSummary,
  ChatDriver,
  ChatEvent,
  ChatTreeResult,
  ChatTurnHandle,
  CloneChatSessionResult,
  CreateTurnInput,
  ForkChatSessionResult,
  NavigateTreeResult,
  UserMessageItem,
} from "./types.js";

export interface StartChatTurnInput {
  agentId: string;
  sessionId?: string;
  message: string;
  model?: string;
  parentSessionId?: string;
  sessionName?: string;
}

export interface DirectModelDefaults {
  model?: string;
}

export interface DirectModelSessionState {
  model?: string;
  modelAvailable: boolean;
}

export interface DirectModelUpdateResult {
  model: string;
  modelAvailable: boolean;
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
  directModelRuntime?: DirectModelRuntime;
}

export class ChatService {
  private readonly ctx: CoreContext;
  private readonly driver: ChatDriver;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly userConfigDir?: string;
  private readonly now: () => Date;
  private readonly directModelRuntime: DirectModelRuntime;
  private readonly activeRuns = new Map<string, TurnRecord>();
  private readonly reservedKeys = new Set<string>();
  private readonly reservationWaiters = new Map<string, Set<() => void>>();
  private closing = false;
  private readonly reservedIdsByAgent = new Map<string, Set<string>>();

  constructor(options: ChatServiceOptions) {
    this.ctx = options.ctx;
    this.driver = options.driver;
    if (options.env !== undefined) this.env = options.env;
    if (options.userConfigDir !== undefined) {
      this.userConfigDir = options.userConfigDir;
    }
    this.now = options.now ?? (() => new Date());
    this.directModelRuntime =
      options.directModelRuntime ?? new PiDirectModelRuntime();
  }

  get chatDriver(): ChatDriver {
    return this.driver;
  }

  isRunning(agentId: string, sessionId: string): boolean {
    const key = runKey(agentId, sessionId);
    return this.activeRuns.has(key) || this.reservedKeys.has(key);
  }

  async deleteChatSession(agentId: string, sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    if (this.isRunning(agentId, sessionId)) {
      throw chatSessionRunningError();
    }
    const key = runKey(agentId, sessionId);
    this.reserveKey(key, agentId, sessionId);
    try {
      await archiveChatSessionFile({
        ctx: this.ctx,
        agentId,
        sessionId,
        now: this.now(),
      });
    } finally {
      this.releaseKey(key, agentId, sessionId);
    }
  }

  async restoreChatSession(agentId: string, sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    if (this.isRunning(agentId, sessionId)) {
      throw chatSessionRunningError();
    }
    const key = runKey(agentId, sessionId);
    this.reserveKey(key, agentId, sessionId);
    try {
      await restoreChatSessionFile({ ctx: this.ctx, agentId, sessionId });
    } finally {
      this.releaseKey(key, agentId, sessionId);
    }
  }

  async listChatTrash(): Promise<ChatTrashItem[]> {
    return listChatTrashItems(this.ctx);
  }

  async permanentDeleteChatSession(
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    validateSessionId(sessionId);
    await permanentDeleteChatSessionFile({
      ctx: this.ctx,
      agentId,
      sessionId,
    });
  }

  async clearChatTrash(): Promise<void> {
    await clearChatTrashFiles(this.ctx);
  }

  async cancelTurn(agentId: string, sessionId: string): Promise<boolean> {
    validateSessionId(sessionId);
    const key = runKey(agentId, sessionId);
    const turn = this.activeRuns.get(key);
    if (turn === undefined) {
      if (this.reservedKeys.has(key)) {
        await this.waitForReservation(key);
        if (this.activeRuns.has(key)) {
          return this.cancelTurn(agentId, sessionId);
        }
      }
      if (isBuiltInAgentId(agentId)) {
        return false;
      }
      await loadChatScope(this.ctx, agentId);
      return false;
    }
    try {
      await turn.abort();
    } catch {
      // 中止接口异常时仍等待回合收敛，避免会话保持占用。
    }
    await turn.done;
    return true;
  }

  async getDirectModelDefaults(): Promise<DirectModelDefaults> {
    const resolved = await this.findDefaultDirectModel();
    return resolved === undefined ? {} : { model: resolved.reference };
  }

  async getChatTree(
    agentId: string,
    sessionId: string,
    options: { showProcess?: boolean } = {},
  ): Promise<ChatTreeResult> {
    const { scope, session } = await this.resolveBranchContext(agentId, sessionId);
    this.requireBranchDriver();
    if (this.driver.readTree === undefined) {
      throw branchUnsupportedError();
    }
    return this.driver.readTree({
      ...this.branchSessionInput(scope, agentId, sessionId, session.path),
      showProcess: options.showProcess === true,
    });
  }

  async navigateChatTree(
    agentId: string,
    sessionId: string,
    input: { entryId: string; summarize?: boolean },
  ): Promise<NavigateTreeResult> {
    if (this.isRunning(agentId, sessionId)) {
      throw new LimeError("当前回复正在运行，请先停止后再切换分支。", {
        code: "CHAT_SESSION_RUNNING",
        hint: "停止当前回复后重试。",
      });
    }
    const { scope, session } = await this.resolveBranchContext(agentId, sessionId);
    this.requireBranchDriver();
    if (this.driver.navigateTree === undefined) {
      throw branchUnsupportedError();
    }
    return this.driver.navigateTree({
      ...this.branchSessionInput(scope, agentId, sessionId, session.path),
      entryId: input.entryId,
      summarize: input.summarize === true,
    });
  }

  async forkChatSession(
    agentId: string,
    sessionId: string,
    entryId: string,
  ): Promise<ForkChatSessionResult> {
    const { scope, session } = await this.resolveBranchContext(agentId, sessionId);
    this.requireBranchDriver();
    if (this.driver.forkSession === undefined) {
      throw branchUnsupportedError();
    }
    const sessionName = branchSessionName(
      session.name ?? session.id,
      "（分支）",
    );
    const result = await this.driver.forkSession({
      sessionPath: session.path,
      sessionDir: scope.sessionDir,
      cwd: scope.workspace,
      entryId,
      sessionName,
    });
    if (result.created === undefined) {
      return {
        editorText: result.editorText,
        draft: {
          sourceSessionId: sessionId,
          sessionName,
        },
      };
    }
    const created = await parseSessionFile(result.created.sessionPath);
    return {
      editorText: result.editorText,
      session: await this.branchSessionSummary(
        result.created.sessionId,
        sessionName,
        created,
      ),
    };
  }

  async cloneChatSession(
    agentId: string,
    sessionId: string,
  ): Promise<CloneChatSessionResult> {
    const { scope, session } = await this.resolveBranchContext(agentId, sessionId);
    this.requireBranchDriver();
    if (this.driver.cloneSession === undefined) {
      throw branchUnsupportedError();
    }
    const sessionName = branchSessionName(
      session.name ?? session.id,
      "（副本）",
    );
    const result = await this.driver.cloneSession({
      sessionPath: session.path,
      sessionDir: scope.sessionDir,
      cwd: scope.workspace,
      sessionName,
    });
    const created = await parseSessionFile(result.sessionPath);
    return {
      session: await this.branchSessionSummary(
        result.sessionId,
        sessionName,
        created,
      ),
    };
  }

  private requireBranchDriver(): void {
    if (
      this.driver.readTree === undefined ||
      this.driver.navigateTree === undefined ||
      this.driver.forkSession === undefined ||
      this.driver.cloneSession === undefined
    ) {
      throw branchUnsupportedError();
    }
  }

  private async resolveBranchContext(
    agentId: string,
    sessionId: string,
  ): Promise<{
    scope: Awaited<ReturnType<typeof loadChatScope>>;
    session: Awaited<ReturnType<typeof listSessions>>[number];
  }> {
    if (isDirectModelAgentId(agentId)) {
      throw branchUnsupportedError();
    }
    validateSessionId(sessionId);
    const scope = await loadChatScope(this.ctx, agentId);
    const sessions = await listSessions(this.ctx, agentId, {
      cwd: scope.workspace,
    });
    return { scope, session: findChatSession(sessions, sessionId) };
  }

  private branchSessionInput(
    scope: Awaited<ReturnType<typeof loadChatScope>>,
    agentId: string,
    sessionId: string,
    sessionPath: string,
  ): BranchSessionInput {
    return {
      ctx: this.ctx,
      agentId,
      sessionId,
      sessionPath,
      sessionDir: scope.sessionDir,
      cwd: scope.workspace,
      config: scope.config,
      runContext: scope.runContext,
      ...(this.env === undefined ? {} : { env: this.env }),
      ...(this.userConfigDir === undefined
        ? {}
        : { userConfigDir: this.userConfigDir }),
    };
  }

  private async branchSessionSummary(
    sessionId: string,
    name: string,
    parsed: Awaited<ReturnType<typeof parseSessionFile>>,
  ): Promise<ChatBranchSessionSummary> {
    return {
      id: parsed?.id ?? sessionId,
      name: parsed?.name ?? name,
      nameSource: parsed?.nameSource ?? "custom",
      createdAt: parsed?.createdAt ?? this.now().toISOString(),
      running: false,
    };
  }

  async getDirectSessionModelState(
    sessionId: string,
  ): Promise<DirectModelSessionState> {
    validateSessionId(sessionId);
    const sessions = await listDirectSessions(this.ctx);
    const session = findChatSession(sessions, sessionId);
    const model = await readDirectSessionModel(session.path);
    if (model === undefined) {
      return { modelAvailable: false };
    }
    return {
      model,
      modelAvailable: await this.isDirectModelAvailable(model),
    };
  }

  async updateDirectSessionModel(
    sessionId: string,
    model: string,
  ): Promise<DirectModelUpdateResult> {
    validateSessionId(sessionId);
    const sessions = await listDirectSessions(this.ctx);
    const session = findChatSession(sessions, sessionId);
    const descriptor = await this.resolveDirectModel(model);
    await appendDirectModelSelection(session.path, descriptor.reference);
    return { model: descriptor.reference, modelAvailable: true };
  }

  private async resolveDirectModel(
    reference: string,
  ): Promise<DirectModelDescriptor> {
    const env = this.env ?? process.env;
    const userConfigDir = this.userConfigDir ?? resolveUserPiDir(env);
    return this.directModelRuntime.resolveModel(reference, {
      env,
      userConfigDir,
    });
  }

  private async isDirectModelAvailable(reference: string): Promise<boolean> {
    try {
      await this.resolveDirectModel(reference);
      return true;
    } catch {
      return false;
    }
  }

  private async findDefaultDirectModel(): Promise<
    { reference: string; model: DirectModelDescriptor } | undefined
  > {
    const env = this.env ?? process.env;
    const candidates: string[] = [];
    const lastModel = await readLastDirectModel(this.ctx);
    if (lastModel !== undefined) {
      candidates.push(lastModel);
    }
    const systemDefault = resolveDefaultModel(env);
    if (systemDefault !== undefined && !candidates.includes(systemDefault)) {
      candidates.push(systemDefault);
    }
    for (const reference of candidates) {
      try {
        const model = await this.resolveDirectModel(reference);
        return { reference, model };
      } catch {
        // 当前不可用的候选模型继续尝试下一个默认来源。
      }
    }
    return undefined;
  }

  async close(): Promise<void> {
    this.closing = true;
    while (this.activeRuns.size > 0) {
      const turns = [...this.activeRuns.values()];
      await Promise.all(
        turns.map(async (turn) => {
          try {
            await turn.abort();
          } catch {
            // 单个中止失败不能阻止其他运行收尾。
          }
          await turn.done;
        }),
      );
    }
  }

  async startTurn(input: StartChatTurnInput): Promise<ChatTurn> {
    if (this.closing) {
      throw new LimeError("服务正在关闭，无法开始新回合。", {
        code: "SERVER_SHUTTING_DOWN",
      });
    }
    const message = input.message;
    if (message.trim().length === 0) {
      throw emptyMessageError();
    }

    let sessionId = input.sessionId;
    if (sessionId !== undefined) {
      validateSessionId(sessionId);
    }

    if (isDirectModelAgentId(input.agentId)) {
      if (
        input.parentSessionId !== undefined ||
        input.sessionName !== undefined
      ) {
        throw new LimeError("直连模型会话不支持分支参数。", {
          code: "INVALID_FORK_REQUEST",
          hint: "仅普通 Agent 会话支持切出新会话。",
        });
      }
      return this.startDirectTurn(input);
    }

    const hasParentSession = input.parentSessionId !== undefined;
    const hasSessionName = input.sessionName !== undefined;
    if (hasParentSession !== hasSessionName) {
      throw new LimeError("分支新会话参数不完整。", {
        code: "INVALID_FORK_REQUEST",
        hint: "parentSessionId 与 sessionName 需要同时提供。",
      });
    }
    if (sessionId !== undefined && hasParentSession) {
      throw new LimeError("已有会话不能指定父会话或新会话名称。", {
        code: "INVALID_FORK_REQUEST",
        hint: "仅创建新会话时可以携带分支来源信息。",
      });
    }
    if (input.parentSessionId !== undefined) {
      validateSessionId(input.parentSessionId);
    }
    const requestedSessionName =
      input.sessionName === undefined
        ? undefined
        : normalizeSessionName(input.sessionName);

    let key: string | undefined;
    let released = false;
    let ownsReservation = false;
    const releaseReservation = (): void => {
      if (!ownsReservation || released) return;
      released = true;
      if (key !== undefined && sessionId !== undefined) {
        this.releaseKey(key, input.agentId, sessionId);
      }
    };

    let logger: RunLogger | undefined;
    let loggerStarted = false;
    let turn: TurnRecord | undefined;
    let activeRecorded = false;
    const env = this.env ?? process.env;
    const baseSanitizeOptions: SanitizeChatErrorOptions = {
      env,
      paths: [
        this.ctx.root,
        this.userConfigDir,
        ...(this.userConfigDir === undefined ? [resolveUserPiDir(env)] : []),
      ],
    };
    let sanitizeOptions: SanitizeChatErrorOptions = baseSanitizeOptions;

    try {
      if (sessionId !== undefined) {
        key = runKey(input.agentId, sessionId);
        this.reserveKey(key, input.agentId, sessionId);
        ownsReservation = true;
      }

      const scope = await loadChatScope(this.ctx, input.agentId);
      this.ensureOpen();
      const { config, runContext, workspace, sessionDir } = scope;
      sanitizeOptions = {
        ...baseSanitizeOptions,
        paths: [
          ...(baseSanitizeOptions.paths ?? []),
          workspace,
          sessionDir,
          runContext.workingDirectory,
        ],
      };
      let sessionPath: string | undefined;
      let parentSessionPath: string | undefined;

      const sessions = await listSessions(this.ctx, input.agentId, {
        cwd: workspace,
      });
      this.ensureOpen();
      if (sessionId !== undefined) {
        sessionPath = findChatSession(sessions, sessionId).path;
      } else {
        if (input.parentSessionId !== undefined) {
          parentSessionPath = findChatSession(
            sessions,
            input.parentSessionId,
          ).path;
        }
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
      this.ensureOpen();

      const currentLogger = logger;
      turn = new TurnRecord({
        runId,
        agentId: input.agentId,
        sessionId: currentSessionId,
        ...(sessionPath === undefined ? {} : { sessionPath }),
        logger: currentLogger,
        userItem: runUserItem,
        sanitizeOptions,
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
        ...(parentSessionPath === undefined ? {} : { parentSessionPath }),
        ...(requestedSessionName === undefined
          ? {}
          : { sessionName: requestedSessionName }),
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
      this.activeRuns.set(currentKey, turn);
      activeRecorded = true;
      this.notifyReservationWaiters(currentKey);
      const handle = await this.driver.createTurn(createInput, (event) => {
        currentTurn.onDriverEvent(event);
      });
      turn.setHandle(handle);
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
        if (turn !== undefined && !turn.hasStarted()) {
          turn.discardBeforeStart();
        }
        releaseReservation();
      }
      throw sanitizeChatError(error, sanitizeOptions);
    }
  }

  private async startDirectTurn(
    input: StartChatTurnInput,
  ): Promise<ChatTurn> {
    const env = this.env ?? process.env;
    const userConfigDir = this.userConfigDir ?? resolveUserPiDir(env);
    const sanitizeOptions: SanitizeChatErrorOptions = {
      env,
      paths: [
        this.ctx.root,
        directModelDir(this.ctx),
        directModelSessionsDir(this.ctx),
        directModelLogsDir(this.ctx),
        this.userConfigDir,
        userConfigDir,
      ],
    };

    let sessionId = input.sessionId;
    let key: string | undefined;
    let released = false;
    let ownsReservation = false;
    const releaseReservation = (): void => {
      if (!ownsReservation || released) return;
      released = true;
      if (key !== undefined && sessionId !== undefined) {
        this.releaseKey(key, input.agentId, sessionId);
      }
    };

    let logger: RunLogger | undefined;
    let loggerStarted = false;
    let turn: TurnRecord | undefined;
    let activeRecorded = false;
    let createdSessionPath: string | undefined;

    try {
      if (sessionId !== undefined) {
        key = runKey(input.agentId, sessionId);
        this.reserveKey(key, input.agentId, sessionId);
        ownsReservation = true;
      }
      this.ensureOpen();

      let sessionPath: string | undefined;
      let savedModel: string | undefined;
      if (sessionId !== undefined) {
        const sessions = await listDirectSessions(this.ctx);
        sessionPath = findChatSession(sessions, sessionId).path;
        savedModel = await readDirectSessionModel(sessionPath);
      }

      let modelReference: string;
      let model: DirectModelDescriptor;
      if (input.model !== undefined) {
        modelReference = input.model;
        model = await this.resolveDirectModel(modelReference);
      } else if (savedModel !== undefined) {
        modelReference = savedModel;
        model = await this.resolveDirectModel(modelReference);
      } else {
        const resolved = await this.findDefaultDirectModel();
        if (resolved === undefined) {
          throw new LimeError("未配置默认模型，无法开始直连对话。", {
            code: "DIRECT_MODEL_NOT_CONFIGURED",
            hint: "请先在直连对话中选择可用模型，或设置 LIME_DEFAULT_MODEL、在 pi 的 settings.json 中配置 defaultProvider 和 defaultModel。",
          });
        }
        modelReference = resolved.reference;
        model = resolved.model;
      }
      this.ensureOpen();

      await ensureDirectModelDirs(this.ctx);
      if (sessionPath === undefined) {
        const sessions = await listDirectSessions(this.ctx);
        const existingIds = new Set(sessions.map((entry) => entry.id));
        for (const id of this.reservedIdsByAgent.get(input.agentId) ?? []) {
          existingIds.add(id);
        }
        sessionId = newSessionId(input.agentId, existingIds, this.now());
        key = runKey(input.agentId, sessionId);
        this.reserveKey(key, input.agentId, sessionId);
        ownsReservation = true;
        sessionPath = directSessionFilePath(this.ctx, sessionId);
        await createDirectSessionFile(this.ctx, sessionId, this.now());
        createdSessionPath = sessionPath;
      }
      this.ensureOpen();

      if (input.model !== undefined || savedModel === undefined) {
        await appendDirectModelSelection(sessionPath, modelReference);
      }
      this.ensureOpen();

      const previousMessages = await readDirectCompletedMessages(sessionPath);
      const messages: DirectModelContextMessage[] = [
        ...previousMessages,
        { role: "user", content: input.message },
      ];
      const startedAt = this.now();
      logger = createRunLogger(directModelLogsDir(this.ctx));
      const runId = logger.runId;
      const userItem: UserMessageItem = {
        type: "user_message",
        id: `${runId}:user`,
        text: input.message,
        createdAt: startedAt.toISOString(),
      };
      await logger.start({
        mode: "web",
        agentId: input.agentId,
        sessionId,
        cwd: directModelDir(this.ctx),
        projectTrust: "ignore",
      });
      loggerStarted = true;
      this.ensureOpen();

      if (sessionId === undefined || key === undefined) {
        throw new LimeError("无法分配会话 id。", {
          code: "CHAT_TURN_START_FAILED",
        });
      }
      const currentSessionId: string = sessionId;
      const currentKey: string = key;
      const currentLogger = logger;
      turn = new TurnRecord({
        runId,
        agentId: input.agentId,
        sessionId: currentSessionId,
        sessionPath,
        model: modelReference,
        logger: currentLogger,
        userItem,
        sanitizeOptions,
        onFinished: () => {
          if (this.activeRuns.get(currentKey) === turn) {
            this.activeRuns.delete(currentKey);
          }
          releaseReservation();
        },
      });

      const currentTurn = turn;
      this.activeRuns.set(currentKey, turn);
      activeRecorded = true;
      this.notifyReservationWaiters(currentKey);
      const handle = createDirectTurnHandle({
        sessionPath,
        sessionId: currentSessionId,
        runId,
        userMessage: input.message,
        model,
        messages,
        runtime: this.directModelRuntime,
        env: this.env,
        userConfigDir,
        sanitizeOptions,
        now: this.now,
        notify: (event) => {
          currentTurn.onDriverEvent(event);
        },
        onModelSucceeded: async () => {
          await writeLastDirectModel(this.ctx, modelReference);
        },
      });
      turn.setHandle(handle);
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
        if (turn !== undefined && !turn.hasStarted()) {
          turn.discardBeforeStart();
        }
        if (createdSessionPath !== undefined) {
          try {
            await rm(createdSessionPath, { force: true });
          } catch {
            // 清理未完成的新会话失败时不覆盖原始错误。
          }
        }
        releaseReservation();
      }
      throw sanitizeChatError(error, sanitizeOptions);
    }
  }

  private ensureOpen(): void {
    if (this.closing) {
      throw new LimeError("服务正在关闭，无法开始新回合。", {
        code: "SERVER_SHUTTING_DOWN",
      });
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

  private waitForReservation(key: string): Promise<void> {
    return new Promise((resolve) => {
      let waiters = this.reservationWaiters.get(key);
      if (waiters === undefined) {
        waiters = new Set();
        this.reservationWaiters.set(key, waiters);
      }
      waiters.add(resolve);
    });
  }

  private notifyReservationWaiters(key: string): void {
    const waiters = this.reservationWaiters.get(key);
    if (waiters === undefined) return;
    this.reservationWaiters.delete(key);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private releaseKey(key: string, agentId: string, sessionId: string): void {
    this.reservedKeys.delete(key);
    this.notifyReservationWaiters(key);
    const ids = this.reservedIdsByAgent.get(agentId);
    if (ids !== undefined) {
      ids.delete(sessionId);
      if (ids.size === 0) {
        this.reservedIdsByAgent.delete(agentId);
      }
    }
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
  private readonly model?: string;
  private readonly sanitizeOptions: SanitizeChatErrorOptions;
  private readonly onFinished: () => void;
  private readonly published: ChatEvent[] = [];
  private readonly incoming: ChatEvent[] = [];
  private readonly listeners = new Set<(event: ChatEvent) => void>();
  private readonly resolveDone: () => void;
  private handle: ChatTurnHandle | undefined;
  private started = false;
  private terminalStarted = false;
  private finished = false;
  private abortRequested = false;
  private abortPromise: Promise<void> | undefined;

  constructor(input: {
    runId: string;
    agentId: string;
    sessionId: string;
    sessionPath?: string;
    model?: string;
    logger: RunLogger;
    userItem: UserMessageItem;
    sanitizeOptions: SanitizeChatErrorOptions;
    onFinished: () => void;
  }) {
    this.runId = input.runId;
    this.agentId = input.agentId;
    this.sessionId = input.sessionId;
    if (input.sessionPath !== undefined) {
      this.sessionPath = input.sessionPath;
    }
    if (input.model !== undefined) {
      this.model = input.model;
    }
    this.logger = input.logger;
    this.userItem = input.userItem;
    this.sanitizeOptions = input.sanitizeOptions;
    this.onFinished = input.onFinished;
    let resolveDone = (): void => {};
    this.done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    this.resolveDone = resolveDone;
  }

  setHandle(handle: ChatTurnHandle): void {
    this.handle = handle;
    if (this.abortRequested && !this.finished && !this.terminalStarted) {
      void this.abort().catch(() => {
        // 中止异常由回合的 done 收敛收尾。
      });
    }
  }

  discardBeforeStart(): void {
    if (this.finished) return;
    this.finished = true;
    this.listeners.clear();
    this.resolveDone();
  }

  hasStarted(): boolean {
    return this.started;
  }

  onDriverEvent(event: ChatEvent): void {
    if (event.type === "turn_start") return;
    const sanitized =
      event.type === "error"
        ? {
            ...event,
            item: {
              ...event.item,
              message: sanitizeChatErrorMessage(
                event.item.message,
                this.sanitizeOptions,
              ),
            },
          }
        : event;
    if (!this.started) {
      this.incoming.push(sanitized);
      return;
    }
    this.publish(sanitized);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.publish({
      type: "turn_start",
      runId: this.runId,
      sessionId: this.sessionId,
      userItem: this.userItem,
      ...(this.model === undefined ? {} : { model: this.model }),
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
    if (this.finished || this.terminalStarted) return;
    this.abortRequested = true;
    if (this.handle === undefined) return;
    if (this.abortPromise === undefined) {
      const handle = this.handle;
      this.abortPromise = (async () => {
        await handle.abort();
      })();
    }
    await this.abortPromise;
  }

  handleDone(error?: unknown): void {
    if (this.terminalStarted || this.finished) return;
    if (error === undefined && this.abortRequested) {
      this.publish({
        type: "turn_end",
        runId: this.runId,
        status: "cancelled",
      });
      return;
    }
    const rawMessage =
      error === undefined
        ? "对话回合未正常结束。"
        : `对话回合失败：${errorMessage(error)}`;
    const message = sanitizeChatErrorMessage(rawMessage, this.sanitizeOptions);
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

function chatSessionRunningError(): LimeError {
  return new LimeError("当前会话正在运行，请先停止后再操作。", {
    code: "CHAT_SESSION_RUNNING",
    hint: "等待当前回合结束或先停止当前回复后重试。",
  });
}

function branchUnsupportedError(): LimeError {
  return new LimeError("当前会话不支持分支操作。", {
    code: "CHAT_BRANCH_UNSUPPORTED",
    hint: "只有普通 Agent 会话支持分支树、切出新会话和复制会话。",
  });
}
