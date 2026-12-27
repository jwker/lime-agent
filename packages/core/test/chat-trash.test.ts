import { mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChatService,
  archiveChatSession,
  chatSessionTrashDir,
  clearChatTrash,
  createAgent,
  directModelSessionsDir,
  listChatSessions,
  listChatTrash,
  listSessions,
  permanentDeleteChatSession,
  restoreChatSession,
  sessionsDir,
  workspaceDir,
  type ChatDriver,
  type ChatEvent,
  type ChatTurnHandle,
  type CreateTurnInput,
  type HistoryPage,
  type ReadHistoryInput,
} from "../src/index.js";
import { createTempRoot, pathExists } from "./helpers.js";

function sessionLines(input: {
  id: string;
  timestamp: string;
  cwd: string;
  text: string;
  name?: string;
}): string {
  const lines: unknown[] = [
    {
      type: "session",
      version: 3,
      id: input.id,
      timestamp: input.timestamp,
      cwd: input.cwd,
    },
    {
      type: "message",
      id: "u1",
      parentId: null,
      timestamp: input.timestamp,
      message: {
        role: "user",
        content: input.text,
        timestamp: Date.parse(input.timestamp),
      },
    },
  ];
  if (input.name !== undefined) {
    lines.push({
      type: "session_info",
      id: "info",
      parentId: "u1",
      timestamp: input.timestamp,
      name: input.name,
    });
  }
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function setupAgent() {
  const temp = await createTempRoot("lime-chat-trash-");
  await createAgent(temp.ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
  const sessionsRoot = sessionsDir(temp.ctx, "demo");
  await mkdir(sessionsRoot, { recursive: true });
  await writeFile(
    join(sessionsRoot, "20261214100000_agent-demo-20261214100000.jsonl"),
    sessionLines({
      id: "agent-demo-20261214100000",
      timestamp: "2026-12-14T02:00:00.000Z",
      cwd: workspace,
      text: "第一条会话",
    }),
    "utf8",
  );
  await writeFile(
    join(sessionsRoot, "second.jsonl"),
    sessionLines({
      id: "agent-demo-second",
      timestamp: "2026-12-15T02:00:00.000Z",
      cwd: workspace,
      text: "第二条会话",
      name: "自定义名称",
    }),
    "utf8",
  );
  return { ...temp, workspace, sessionsRoot };
}

describe("删除会话与回收站", () => {
  it("删除会话把文件移入 sessions/.trash/ 并从会话列表消失", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const now = new Date(2026, 11, 20, 8, 9, 10);

    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-20261214100000",
      now,
    });

    const sessions = await listSessions(ctx, "demo");
    expect(sessions.map((session) => session.id)).toEqual(["agent-demo-second"]);

    const trashDir = join(sessionsRoot, ".trash");
    const entries = await readdir(trashDir);
    expect(entries).toEqual([
      "20261220080910_20261214100000_agent-demo-20261214100000.jsonl",
    ]);
    expect(
      await pathExists(join(sessionsRoot, "20261214100000_agent-demo-20261214100000.jsonl")),
    ).toBe(false);
  });

  it("同一秒再次删除时回收站文件名追加 4 位十六进制后缀", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const now = new Date(2026, 11, 20, 8, 9, 10);
    const first = "20261220080910_20261214100000_agent-demo-20261214100000.jsonl";
    await mkdir(join(sessionsRoot, ".trash"), { recursive: true });
    await writeFile(
      join(sessionsRoot, ".trash", first),
      sessionLines({
        id: "already-trashed",
        timestamp: "2026-12-14T01:00:00.000Z",
        cwd: "",
        text: "已删除",
      }),
      "utf8",
    );

    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-20261214100000",
      now,
    });

    const entries = (await readdir(join(sessionsRoot, ".trash"))).sort();
    expect(entries).toHaveLength(2);
    expect(
      entries.some((name) =>
        /^20261220080910-[0-9a-f]{4}_20261214100000_agent-demo-20261214100000\.jsonl$/.test(
          name,
        ),
      ),
    ).toBe(true);
  });

  it("列出回收站按删除时间倒序并解析会话名称与 Agent 摘要", async () => {
    const { ctx } = await setupAgent();

    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-20261214100000",
      now: new Date(2026, 11, 20, 8, 0, 0),
    });
    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
      now: new Date(2026, 11, 21, 9, 30, 0),
    });

    const items = await listChatTrash(ctx);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      agent: { id: "demo", name: "demo" },
      sessionId: "agent-demo-second",
      name: "自定义名称",
    });
    expect(Date.parse(items[0]!.deletedAt)).toBe(
      new Date(2026, 11, 21, 9, 30, 0).getTime(),
    );
    expect(items[1]).toMatchObject({
      sessionId: "agent-demo-20261214100000",
      name: "第一条会话",
    });
    expect(Date.parse(items[1]!.deletedAt)).toBe(
      new Date(2026, 11, 20, 8, 0, 0).getTime(),
    );
  });

  it("回收站包含直连模型会话，并使用直连模型 Agent 摘要", async () => {
    const { ctx } = await setupAgent();
    const directDir = directModelSessionsDir(ctx);
    await mkdir(directDir, { recursive: true });
    await writeFile(
      join(directDir, "direct-session.jsonl"),
      sessionLines({
        id: "direct-session",
        timestamp: "2026-12-16T03:00:00.000Z",
        cwd: "",
        text: "直连模型会话",
      }),
      "utf8",
    );

    await archiveChatSession({
      ctx,
      agentId: "direct-model",
      sessionId: "direct-session",
      now: new Date(2026, 11, 22, 10, 0, 0),
    });

    const items = await listChatTrash(ctx);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      agent: { id: "direct-model", name: "直连模型" },
      sessionId: "direct-session",
      name: "直连模型会话",
    });
  });

  it("恢复会话把文件移回原目录并保留自定义名称", async () => {
    const { ctx } = await setupAgent();
    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
      now: new Date(2026, 11, 20, 8, 0, 0),
    });

    await restoreChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
    });

    expect(await listChatTrash(ctx)).toEqual([]);
    const sessions = await listSessions(ctx, "demo");
    expect(sessions.map((session) => session.id).sort()).toEqual([
      "agent-demo-20261214100000",
      "agent-demo-second",
    ]);
    expect(
      sessions.find((session) => session.id === "agent-demo-second")?.name,
    ).toBe("自定义名称");
  });

  it("恢复时目标目录已存在相同会话 id 时返回 CHAT_SESSION_CONFLICT", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
      now: new Date(2026, 11, 20, 8, 0, 0),
    });
    await writeFile(
      join(sessionsRoot, "recreated.jsonl"),
      sessionLines({
        id: "agent-demo-second",
        timestamp: "2026-12-16T02:00:00.000Z",
        cwd: "",
        text: "重建的同 id 会话",
      }),
      "utf8",
    );

    await expect(
      restoreChatSession({
        ctx,
        agentId: "demo",
        sessionId: "agent-demo-second",
      }),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_CONFLICT" });
    expect(await listChatTrash(ctx)).toHaveLength(1);
  });

  it("恢复不存在的回收项返回 404 错误", async () => {
    const { ctx } = await setupAgent();

    await expect(
      restoreChatSession({
        ctx,
        agentId: "demo",
        sessionId: "missing-session",
      }),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_NOT_FOUND" });
  });

  it("永久删除单条回收项只删除该文件", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
      now: new Date(2026, 11, 20, 8, 0, 0),
    });

    await permanentDeleteChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
    });

    expect(await listChatTrash(ctx)).toEqual([]);
    expect(await readdir(join(sessionsRoot, ".trash"))).toEqual([]);
    await expect(
      permanentDeleteChatSession({
        ctx,
        agentId: "demo",
        sessionId: "agent-demo-second",
      }),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_NOT_FOUND" });
  });

  it("清空回收站删除所有现有 Agent 回收项且幂等", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    await archiveChatSession({
      ctx,
      agentId: "demo",
      sessionId: "agent-demo-second",
      now: new Date(2026, 11, 20, 8, 0, 0),
    });

    await clearChatTrash(ctx);
    expect(await listChatTrash(ctx)).toEqual([]);
    expect(await readdir(join(sessionsRoot, ".trash"))).toEqual([]);

    await expect(clearChatTrash(ctx)).resolves.toBeUndefined();
  });

  it("回收站目录是 sessions/.trash", async () => {
    const { sessionsRoot } = await setupAgent();
    expect(chatSessionTrashDir(sessionsRoot)).toBe(join(sessionsRoot, ".trash"));
  });

  it("运行中的会话不能删除", async () => {
    const { ctx } = await setupAgent();
    const driver = new RecordingDriver();
    const service = new ChatService({ ctx, driver });

    const turn = await service.startTurn({
      agentId: "demo",
      sessionId: "agent-demo-second",
      message: "你好",
    });

    await expect(
      service.deleteChatSession("demo", "agent-demo-second"),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_RUNNING" });

    driver.finishTurn();
    await turn.done;
  });

  it("服务层删除后会话进入回收站并可恢复", async () => {
    const { ctx } = await setupAgent();
    const service = new ChatService({ ctx, driver: new RecordingDriver() });

    await service.deleteChatSession("demo", "agent-demo-second");
    expect((await service.listChatTrash()).map((item) => item.sessionId)).toEqual([
      "agent-demo-second",
    ]);
    await service.restoreChatSession("demo", "agent-demo-second");
    expect(await service.listChatTrash()).toEqual([]);
    expect(
      (await listChatSessions(ctx, "demo")).some(
        (session) => session.id === "agent-demo-second",
      ),
    ).toBe(true);
    await service.deleteChatSession("demo", "agent-demo-second");
    await service.permanentDeleteChatSession("demo", "agent-demo-second");
    expect(await service.listChatTrash()).toEqual([]);
  });
});

class RecordingDriver implements ChatDriver {
  private listener?: (event: ChatEvent) => void;
  private resolveDone?: () => void;

  async readHistory(_input: ReadHistoryInput): Promise<HistoryPage> {
    return { items: [] };
  }

  async createTurn(
    _input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    this.listener = listener;
    const done = new Promise<void>((resolve) => {
      this.resolveDone = resolve;
    });
    return {
      abort: async () => {},
      done,
    };
  }

  finishTurn(): void {
    this.listener?.({
      type: "turn_end",
      runId: "r",
      status: "completed",
    });
    this.resolveDone?.();
  }
}
