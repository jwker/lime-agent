import { mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChatService,
  LimeError,
  createAgent,
  logsDir,
  sessionsDir,
  workspaceDir,
  type ChatDriver,
  type ChatEvent,
  type ChatTurnHandle,
  type CreateTurnInput,
  type HistoryPage,
  type ReadHistoryInput,
} from "../src/index.js";
import { createTempRoot } from "./helpers.js";

async function setupAgent() {
  const temp = await createTempRoot("lime-chat-service-");
  await createAgent(temp.ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
  return { ...temp, workspace };
}

interface FakeTurn {
  input: CreateTurnInput;
  listener: (event: ChatEvent) => void;
  abortCalls: number;
  finish: (events?: ChatEvent[]) => void;
  rejectDone: (error: unknown) => void;
  resolveDone: () => void;
}

class FakeDriver implements ChatDriver {
  readonly turns: FakeTurn[] = [];
  prepareEvents: ChatEvent[] = [];
  prepareError: unknown;
  onPrepare?: (input: CreateTurnInput) => Promise<void> | void;
  onAbort?: (turn: FakeTurn) => void;

  async readHistory(_input: ReadHistoryInput): Promise<HistoryPage> {
    return { items: [] };
  }

  async createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    if (this.onPrepare !== undefined) {
      await this.onPrepare(input);
    }
    for (const event of this.prepareEvents) {
      listener(event);
    }
    if (this.prepareError !== undefined) {
      throw this.prepareError;
    }
    let resolveDone = (): void => {};
    let rejectDone = (_error: unknown): void => {};
    const done = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
    const turn: FakeTurn = {
      input,
      listener,
      abortCalls: 0,
      finish: (events = []) => {
        for (const event of events) {
          listener(event);
        }
        resolveDone();
      },
      rejectDone: (error) => rejectDone(error),
      resolveDone: () => resolveDone(),
    };
    this.turns.push(turn);
    return {
      abort: async () => {
        turn.abortCalls += 1;
        this.onAbort?.(turn);
      },
      done,
    };
  }
}

async function readRunLogs(root: string, agentId = "demo") {
  const dir = logsDir({ root, ownerId: "local" }, agentId);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".jsonl"));
  const records: Record<string, unknown>[] = [];
  for (const file of files) {
    const content = await readFile(join(dir, file), "utf8");
    for (const line of content.trim().split("\n")) {
      if (line.length > 0) {
        records.push(JSON.parse(line) as Record<string, unknown>);
      }
    }
  }
  return records;
}

function userTextEvent(id: string, text: string): ChatEvent {
  return {
    type: "item_end",
    item: { type: "assistant_message", id, text },
  };
}

describe("ChatService", () => {
  it("新会话分配 id，先发出 turn_start，等待日志收尾后再发 turn_end", async () => {
    const { ctx, root, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const fixedNow = new Date("2026-12-16T10:11:12");
    const service = new ChatService({ ctx, driver, now: () => fixedNow });

    const turn = await service.startTurn({
      agentId: "demo",
      message: "你好",
    });
    expect(turn.sessionId).toBe("agent-demo-20261216101112");
    expect(driver.turns).toHaveLength(1);
    const fakeTurn = driver.turns[0]!;
    expect(fakeTurn.input.sessionId).toBe(turn.sessionId);
    expect(fakeTurn.input.sessionPath).toBeUndefined();
    expect(fakeTurn.input.message).toBe("你好");
    expect(fakeTurn.input.cwd).toBe(workspace);
    expect(fakeTurn.input.userItem).toEqual({
      type: "user_message",
      id: `${turn.runId}:user`,
      text: "你好",
      createdAt: fixedNow.toISOString(),
    });

    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));
    expect(events.map((event) => event.type)).toEqual(["turn_start"]);
    expect(events[0]).toMatchObject({
      sessionId: turn.sessionId,
      userItem: fakeTurn.input.userItem,
    });

    fakeTurn.listener({
      type: "item_start",
      item: { type: "assistant_message", id: "a1", text: "" },
    });
    fakeTurn.listener({ type: "item_delta", itemId: "a1", delta: "你" });
    fakeTurn.listener({ type: "item_delta", itemId: "a1", delta: "好" });
    fakeTurn.listener(userTextEvent("a1", "你好！"));
    fakeTurn.listener({ type: "turn_end", runId: turn.runId, status: "completed" });

    expect(events.at(-1)?.type).not.toBe("turn_end");
    await turn.done;
    expect(events.map((event) => event.type)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_delta",
      "item_end",
      "turn_end",
    ]);
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: turn.runId,
      status: "completed",
    });

    const records = await readRunLogs(root);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      runId: turn.runId,
      event: "run_start",
      mode: "web",
      agentId: "demo",
      sessionId: turn.sessionId,
      cwd: workspace,
      projectTrust: "ignore",
    });
    expect(typeof records[0]!.startedAt).toBe("string");
    expect(records[1]).toMatchObject({
      runId: turn.runId,
      event: "run_end",
      exitCode: 0,
    });
    expect(typeof records[1]!.endedAt).toBe("string");
    expect(records[1]!.stdoutPath).toBeUndefined();
    expect(records[1]!.stderrPath).toBeUndefined();
  });

  it("并发创建新会话时先占位，分配不同 id", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    driver.onPrepare = async () => {
      await gate;
    };
    const fixedNow = new Date("2026-12-16T10:11:12");
    const service = new ChatService({ ctx, driver, now: () => fixedNow });

    const first = service.startTurn({ agentId: "demo", message: "一" });
    const second = service.startTurn({ agentId: "demo", message: "二" });
    release();
    const [turnA, turnB] = await Promise.all([first, second]);

    expect(turnA.sessionId).not.toBe(turnB.sessionId);
    const ids = [turnA.sessionId, turnB.sessionId];
    expect(ids).toContain("agent-demo-20261216101112");
    expect(
      ids.filter((id) => id.startsWith("agent-demo-20261216101112-")),
    ).toHaveLength(1);
  });

  it("已有会话打开现有文件；找不到会话返回 CHAT_SESSION_NOT_FOUND", async () => {
    const { ctx, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const sessionsRoot = sessionsDir(ctx, "demo");
    await mkdir(sessionsRoot, { recursive: true });
    await writeFile(
      join(sessionsRoot, "existing.jsonl"),
      `${JSON.stringify({
        type: "session",
        version: 3,
        id: "existing",
        timestamp: "2026-12-16T00:00:00.000Z",
        cwd: workspace,
      })}\n`,
      "utf8",
    );

    const turn = await service.startTurn({
      agentId: "demo",
      sessionId: "existing",
      message: "继续",
    });
    expect(turn.sessionPath).toBe(join(sessionsRoot, "existing.jsonl"));
    expect(driver.turns[0]!.input.sessionPath).toBe(turn.sessionPath);

    await expect(
      service.startTurn({
        agentId: "demo",
        sessionId: "missing",
        message: "继续",
      }),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_NOT_FOUND" });
  });

  it("空消息、非法会话 id 和同一会话并发冲突", async () => {
    const { ctx, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const sessionsRoot = sessionsDir(ctx, "demo");
    await mkdir(sessionsRoot, { recursive: true });
    for (const id of ["s1", "s2"]) {
      await writeFile(
        join(sessionsRoot, `${id}.jsonl`),
        `${JSON.stringify({
          type: "session",
          version: 3,
          id,
          timestamp: "2026-12-16T00:00:00.000Z",
          cwd: workspace,
        })}\n`,
        "utf8",
      );
    }

    await expect(
      service.startTurn({ agentId: "demo", sessionId: "s1", message: "   \n" }),
    ).rejects.toMatchObject({ code: "EMPTY_CHAT_MESSAGE" });
    await expect(
      service.startTurn({ agentId: "demo", sessionId: "bad/id", message: "你好" }),
    ).rejects.toMatchObject({ code: "INVALID_SESSION_ID" });

    const first = await service.startTurn({
      agentId: "demo",
      sessionId: "s1",
      message: "一",
    });
    await expect(
      service.startTurn({ agentId: "demo", sessionId: "s1", message: "二" }),
    ).rejects.toMatchObject({ code: "SESSION_BUSY" });
    await expect(
      service.startTurn({ agentId: "demo", sessionId: "s1", message: "三" }),
    ).rejects.toMatchObject({ code: "SESSION_BUSY" });
    expect(driver.turns).toHaveLength(1);
    expect(service.isRunning("demo", "s1")).toBe(true);

    const other = await service.startTurn({
      agentId: "demo",
      sessionId: "s2",
      message: "并行",
    });
    expect(service.isRunning("demo", "s2")).toBe(true);
    driver.turns[1]!.listener({
      type: "turn_end",
      runId: other.runId,
      status: "completed",
    });
    await other.done;
    expect(service.isRunning("demo", "s2")).toBe(false);

    driver.turns[0]!.listener({
      type: "turn_end",
      runId: first.runId,
      status: "completed",
    });
    await first.done;
    expect(service.isRunning("demo", "s1")).toBe(false);
  });

  it("准备失败不发布事件并释放占位，写入失败结束日志", async () => {
    const { ctx, root, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const sessionsRoot = sessionsDir(ctx, "demo");
    await mkdir(sessionsRoot, { recursive: true });
    await writeFile(
      join(sessionsRoot, "s1.jsonl"),
      `${JSON.stringify({
        type: "session",
        version: 3,
        id: "s1",
        timestamp: "2026-12-16T00:00:00.000Z",
        cwd: workspace,
      })}\n`,
      "utf8",
    );

    driver.prepareEvents = [
      { type: "item_start", item: { type: "assistant_message", id: "a", text: "" } },
    ];
    driver.prepareError = new LimeError("准备失败", {
      code: "CHAT_TURN_START_FAILED",
    });
    await expect(
      service.startTurn({ agentId: "demo", sessionId: "s1", message: "你好" }),
    ).rejects.toMatchObject({ code: "CHAT_TURN_START_FAILED" });

    const records = await readRunLogs(root);
    expect(records.map((record) => record.event)).toEqual([
      "run_start",
      "run_end",
    ]);
    expect(records[1]!.exitCode).not.toBe(0);

    driver.prepareError = undefined;
    driver.prepareEvents = [];
    const retry = await service.startTurn({
      agentId: "demo",
      sessionId: "s1",
      message: "重试",
    });
    expect(retry.sessionId).toBe("s1");
  });

  it("取消并释放订阅后运行继续，结束时日志记非零退出码", async () => {
    const { ctx, root } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "取消我",
    });
    const seen: ChatEvent[] = [];
    const unsubscribe = turn.subscribe((event) => seen.push(event));
    unsubscribe();

    const fakeTurn = driver.turns[0]!;
    await turn.abort();
    expect(fakeTurn.abortCalls).toBe(1);
    fakeTurn.listener({
      type: "turn_end",
      runId: turn.runId,
      status: "cancelled",
    });
    await turn.done;

    expect(seen).toHaveLength(1);
    expect(service.isRunning("demo", turn.sessionId)).toBe(false);
    const records = await readRunLogs(root);
    const finish = records.find((record) => record.event === "run_end");
    expect(finish!.exitCode).not.toBe(0);
  });

  it("取消活动运行会中止并等待收敛，重复取消返回 false 并写入非零退出码", async () => {
    const { ctx, root } = await setupAgent();
    const driver = new FakeDriver();
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "停止我",
    });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));
    const fakeTurn = driver.turns[0]!;
    fakeTurn.listener({
      type: "item_start",
      item: { type: "assistant_message", id: "a1", text: "" },
    });
    fakeTurn.listener({ type: "item_delta", itemId: "a1", delta: "部分" });

    expect(await service.cancelTurn("demo", turn.sessionId)).toBe(true);
    expect(fakeTurn.abortCalls).toBe(1);
    expect(service.isRunning("demo", turn.sessionId)).toBe(false);
    expect(events.map((event) => event.type)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "turn_end",
    ]);
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: turn.runId,
      status: "cancelled",
    });
    expect(await service.cancelTurn("demo", turn.sessionId)).toBe(false);

    const records = await readRunLogs(root);
    expect(records.at(-1)).toMatchObject({
      runId: turn.runId,
      event: "run_end",
    });
    expect(records.at(-1)!.exitCode).not.toBe(0);
  });

  it("取消不存在的活动运行返回 false，校验会话 id 和 Agent", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });

    expect(await service.cancelTurn("demo", "never-created")).toBe(false);
    await expect(
      service.cancelTurn("demo", "bad/id"),
    ).rejects.toMatchObject({ code: "INVALID_SESSION_ID" });
    await expect(
      service.cancelTurn("missing", "never-created"),
    ).rejects.toMatchObject({ code: "AGENT_NOT_FOUND" });
  });

  it("取消只作用于当前 Agent 的会话，不影响其他 Agent 的同 id 运行", async () => {
    const { ctx } = await setupAgent();
    await createAgent(ctx, {
      id: "other",
      model: "anthropic/claude-sonnet-5",
      prompt: "其他",
    });
    const driver = new FakeDriver();
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "别停错",
    });

    expect(await service.cancelTurn("other", turn.sessionId)).toBe(false);
    expect(driver.turns[0]!.abortCalls).toBe(0);
    expect(service.isRunning("demo", turn.sessionId)).toBe(true);

    expect(await service.cancelTurn("demo", turn.sessionId)).toBe(true);
    expect(driver.turns[0]!.abortCalls).toBe(1);
  });

  it("准备阶段取消会在回合句柄就绪后立即中止并等待收敛", async () => {
    const { ctx, root } = await setupAgent();
    const driver = new FakeDriver();
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    driver.onPrepare = async () => {
      markEntered();
      await gate;
    };
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const sessionId = "agent-demo-20261216101112";
    const service = new ChatService({
      ctx,
      driver,
      now: () => new Date("2026-12-16T10:11:12"),
    });

    const startPromise = service.startTurn({
      agentId: "demo",
      message: "准备中",
    });
    await entered;
    expect(service.isRunning("demo", sessionId)).toBe(true);
    const cancelPromise = service.cancelTurn("demo", sessionId);
    release();
    const [turn, cancelled] = await Promise.all([startPromise, cancelPromise]);

    expect(cancelled).toBe(true);
    expect(turn.sessionId).toBe(sessionId);
    expect(driver.turns).toHaveLength(1);
    expect(driver.turns[0]!.abortCalls).toBe(1);
    expect(service.isRunning("demo", sessionId)).toBe(false);
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: turn.runId,
      status: "cancelled",
    });
    const records = await readRunLogs(root);
    expect(records.at(-1)).toMatchObject({ event: "run_end" });
    expect(records.at(-1)!.exitCode).not.toBe(0);
  });

  it("关闭服务包含仍在准备中的回合并写入结束日志", async () => {
    const { ctx, root } = await setupAgent();
    const driver = new FakeDriver();
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    driver.onPrepare = async () => {
      markEntered();
      await gate;
    };
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const sessionId = "agent-demo-20261216101112";
    const service = new ChatService({
      ctx,
      driver,
      now: () => new Date("2026-12-16T10:11:12"),
    });

    const startPromise = service.startTurn({ agentId: "demo", message: "准备中" });
    await entered;
    const closePromise = service.close();
    release();
    const [turn] = await Promise.all([startPromise, closePromise]);

    expect(turn.sessionId).toBe(sessionId);
    expect(driver.turns[0]!.abortCalls).toBe(1);
    expect(service.isRunning("demo", sessionId)).toBe(false);
    const records = await readRunLogs(root);
    expect(records.at(-1)).toMatchObject({ event: "run_end" });
    expect(records.at(-1)!.exitCode).not.toBe(0);
  });

  it("并发取消同一回合只调用一次 SDK 中止", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({ agentId: "demo", message: "并发停止" });

    const results = await Promise.all([
      service.cancelTurn("demo", turn.sessionId),
      service.cancelTurn("demo", turn.sessionId),
    ]);

    expect(results).toEqual([true, true]);
    expect(driver.turns[0]!.abortCalls).toBe(1);
  });

  it("中止后驱动 done 没有 turn_end 时以取消状态收尾", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({ agentId: "demo", message: "无结束事件" });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));

    const cancelPromise = service.cancelTurn("demo", turn.sessionId);
    driver.turns[0]!.resolveDone();
    expect(await cancelPromise).toBe(true);

    expect(events.map((event) => event.type)).toEqual(["turn_start", "turn_end"]);
    expect(events.at(-1)).toMatchObject({ status: "cancelled" });
  });

  it("SDK 中止抛出异常时仍等待回合收敛并返回已取消", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    driver.onAbort = () => {
      throw new Error("abort failed");
    };
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({ agentId: "demo", message: "中止异常" });

    const cancelPromise = service.cancelTurn("demo", turn.sessionId);
    await Promise.resolve();
    driver.turns[0]!.finish([
      {
        type: "turn_end",
        runId: driver.turns[0]!.input.runId,
        status: "cancelled",
      },
    ]);
    expect(await cancelPromise).toBe(true);
    expect(service.isRunning("demo", turn.sessionId)).toBe(false);
  });

  it("关闭服务时中止并收敛所有活动运行，写入结束日志", async () => {
    const { ctx, root } = await setupAgent();
    const driver = new FakeDriver();
    driver.onAbort = (fakeTurn) => {
      fakeTurn.finish([
        {
          type: "turn_end",
          runId: fakeTurn.input.runId,
          status: "cancelled",
        },
      ]);
    };
    const service = new ChatService({ ctx, driver });
    const first = await service.startTurn({ agentId: "demo", message: "一" });
    const second = await service.startTurn({ agentId: "demo", message: "二" });

    await service.close();

    expect(driver.turns).toHaveLength(2);
    expect(driver.turns.map((turn) => turn.abortCalls)).toEqual([1, 1]);
    expect(service.isRunning("demo", first.sessionId)).toBe(false);
    expect(service.isRunning("demo", second.sessionId)).toBe(false);
    const records = await readRunLogs(root);
    const finishes = records.filter((record) => record.event === "run_end");
    expect(finishes).toHaveLength(2);
    expect(finishes.every((record) => record.exitCode !== 0)).toBe(true);
  });

  it("驱动 done 在没有 turn_end 时合成失败错误和结束事件", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "异常结束",
    });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));

    driver.turns[0]!.resolveDone();
    await turn.done;

    expect(events.map((event) => event.type)).toEqual([
      "turn_start",
      "error",
      "turn_end",
    ]);
    expect(events.at(-1)).toMatchObject({ status: "failed" });
  });

  it("运行失败错误事件脱敏，保留部分输出并写入非零退出日志", async () => {
    const { ctx, root, workspace } = await setupAgent();
    const secret = "sk-service-secret-123456";
    const driver = new FakeDriver();
    const service = new ChatService({
      ctx,
      driver,
      env: { ANTHROPIC_API_KEY: secret },
    });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "失败保留部分",
    });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));

    const fakeTurn = driver.turns[0]!;
    fakeTurn.listener({
      type: "item_start",
      item: { type: "assistant_message", id: "a1", text: "" },
    });
    fakeTurn.listener({ type: "item_delta", itemId: "a1", delta: "部分" });
    fakeTurn.listener({
      type: "item_end",
      item: { type: "assistant_message", id: "a1", text: "部分" },
    });
    fakeTurn.listener({
      type: "error",
      item: {
        type: "error",
        id: "e1",
        message: `模型调用失败：${secret} 路径 ${ctx.root}/agents/demo 工作区 ${workspace}`,
        code: "MODEL_ERROR",
      },
    });
    fakeTurn.listener({
      type: "turn_end",
      runId: turn.runId,
      status: "failed",
    });
    await turn.done;

    expect(events.map((event) => event.type)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "error",
      "turn_end",
    ]);
    expect(events[3]).toEqual({
      type: "item_end",
      item: { type: "assistant_message", id: "a1", text: "部分" },
    });
    const errorEvent = events.find((event) => event.type === "error");
    if (errorEvent?.type !== "error") throw new Error("missing error event");
    expect(errorEvent.item.message).toContain("模型调用失败");
    expect(errorEvent.item.message).not.toContain(secret);
    expect(errorEvent.item.message).not.toContain(ctx.root);
    expect(errorEvent.item.message).not.toContain(workspace);
    expect(errorEvent.item.code).toBe("MODEL_ERROR");
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      runId: turn.runId,
      status: "failed",
    });
    expect(service.isRunning("demo", turn.sessionId)).toBe(false);

    const records = await readRunLogs(root);
    const runEnd = records.find((record) => record.event === "run_end");
    expect(runEnd).toBeDefined();
    expect(runEnd?.exitCode).not.toBe(0);
    const logsText = JSON.stringify(records);
    expect(logsText).not.toContain(secret);
    expect(logsText).not.toContain("模型调用失败");
  });

  it("驱动 done 拒绝时合成的错误信息脱敏且日志不记录凭据", async () => {
    const { ctx, root } = await setupAgent();
    const secret = "sk-service-done-secret-123456";
    const driver = new FakeDriver();
    const service = new ChatService({
      ctx,
      driver,
      env: { ANTHROPIC_API_KEY: secret },
    });
    const turn = await service.startTurn({
      agentId: "demo",
      message: "异常结束",
    });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));

    driver.turns[0]!.rejectDone(
      new Error(`运行异常 ${ctx.root}/agents/demo 密钥 ${secret}`),
    );
    await turn.done;

    const errorEvent = events.find((event) => event.type === "error");
    if (errorEvent?.type !== "error") throw new Error("missing error event");
    expect(errorEvent.item.message).toContain("对话回合失败");
    expect(errorEvent.item.message).not.toContain(ctx.root);
    expect(errorEvent.item.message).not.toContain(secret);
    expect(errorEvent.item.code).toBe("CHAT_TURN_FAILED");
    expect(events.at(-1)).toMatchObject({ type: "turn_end", status: "failed" });
    const records = await readRunLogs(root);
    expect(JSON.stringify(records)).not.toContain(secret);
  });

  it("准备失败错误在抛出前脱敏，凭据不进入日志", async () => {
    const { ctx, root, workspace } = await setupAgent();
    const secret = "sk-service-prep-secret-123456";
    const driver = new FakeDriver();
    driver.prepareError = new LimeError(
      `准备失败：${ctx.root}/agents/demo ${secret}`,
      {
        code: "CHAT_TURN_START_FAILED",
        hint: `检查配置 ${workspace} 和 ${secret}`,
      },
    );
    const service = new ChatService({
      ctx,
      driver,
      env: { ANTHROPIC_API_KEY: secret },
    });

    const caught = await service
      .startTurn({ agentId: "demo", message: "准备失败" })
      .catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(LimeError);
    if (!(caught instanceof LimeError)) throw new Error("expected LimeError");
    expect(caught.code).toBe("CHAT_TURN_START_FAILED");
    expect(caught.message).not.toContain(ctx.root);
    expect(caught.message).not.toContain(secret);
    expect(caught.hint).not.toContain(workspace);
    expect(caught.hint).not.toContain(secret);
    const records = await readRunLogs(root);
    expect(JSON.stringify(records)).not.toContain(secret);
    const runEnd = records.find((record) => record.event === "run_end");
    expect(runEnd?.exitCode).not.toBe(0);
  });

  it("准备阶段预先产生的事件按顺序缓冲并以 turn_start 开头", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    driver.prepareEvents = [
      { type: "item_start", item: { type: "assistant_message", id: "a", text: "" } },
      { type: "item_delta", itemId: "a", delta: "早" },
    ];
    const service = new ChatService({ ctx, driver });
    const turn = await service.startTurn({ agentId: "demo", message: "预准备" });
    const events: ChatEvent[] = [];
    turn.subscribe((event) => events.push(event));
    expect(events.map((event) => event.type)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
    ]);
    driver.turns[0]!.listener({
      type: "turn_end",
      runId: turn.runId,
      status: "completed",
    });
    await turn.done;
  });

  it("草稿分叉会话发送首条消息时传递父会话路径和分支名称", async () => {
    const { ctx, workspace } = await setupAgent();
    const dir = sessionsDir(ctx, "demo");
    await mkdir(dir, { recursive: true });
    const sourcePath = join(dir, "source.jsonl");
    await writeFile(
      sourcePath,
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: "source",
          timestamp: "2026-12-20T08:00:00.000Z",
          cwd: workspace,
        }),
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: "2026-12-20T08:00:01.000Z",
          message: { role: "user", content: "原始问题" },
        }),
      ].join("\n") + "\n",
      "utf8",
    );
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });

    const turn = await service.startTurn({
      agentId: "demo",
      message: "修改后的问题",
      parentSessionId: "source",
      sessionName: "原会话（分支）",
    });
    const input = driver.turns[0]!.input;
    expect(input.parentSessionPath).toBe(sourcePath);
    expect(input.sessionName).toBe("原会话（分支）");
    expect(input.cwd).toBe(workspace);
    expect(turn.sessionId).not.toBe("source");
  });

  it("已有会话或直连模型拒绝分支参数", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });

    await expect(
      service.startTurn({
        agentId: "demo",
        sessionId: "agent-demo-1",
        message: "你好",
        parentSessionId: "source",
        sessionName: "原会话（分支）",
      }),
    ).rejects.toMatchObject({ code: "INVALID_FORK_REQUEST" });
    await expect(
      service.startTurn({
        agentId: "direct-model",
        message: "你好",
        parentSessionId: "source",
        sessionName: "原会话（分支）",
      }),
    ).rejects.toMatchObject({ code: "INVALID_FORK_REQUEST" });
  });
});
