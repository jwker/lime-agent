import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { describe, expect, it } from "vitest";
import {
  createAgent,
  sessionsDir,
  workspaceDir,
  type CoreContext,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "chat-branch-test-token";

function headers(json = false): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-branch-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function userEntry(id: string, parentId: string | null, text: string) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-20T08:00:01.000Z",
    message: {
      role: "user",
      content: text,
      timestamp: Date.parse("2026-12-20T08:00:01.000Z"),
    },
  };
}

function assistantEntry(
  id: string,
  parentId: string | null,
  text: string,
) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-20T08:00:02.000Z",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      api: "test",
      provider: "test",
      model: "test",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.parse("2026-12-20T08:00:02.000Z"),
    },
  };
}

async function setupAgent() {
  const ctx = await tempContext();
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(ctx, "demo"));
  const dir = sessionsDir(ctx, "demo");
  await mkdir(dir, { recursive: true });
  const entries = [
    userEntry("u1", null, "第一个问题"),
    assistantEntry("a1", "u1", "第一段回答"),
    userEntry("u2", "a1", "第二个问题"),
    assistantEntry("a2a", "u2", "第二条分支回答"),
    userEntry("u3", "a1", "换个问法"),
    assistantEntry("a3", "u3", "第三条分支回答"),
  ];
  const lines = [
    {
      type: "session",
      version: 3,
      id: "s1",
      timestamp: "2026-12-20T08:00:00.000Z",
      cwd: workspace,
    },
    ...entries,
  ].map((entry) => JSON.stringify(entry));
  await writeFile(join(dir, "s1.jsonl"), `${lines.join("\n")}\n`, "utf8");
  return { ctx, workspace, dir };
}

describe("会话分支接口", () => {
  it("返回分支树并支持切换活动分支与预填用户消息文本", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const unauthorized = await app.request(
      "/api/agents/demo/chat/sessions/s1/tree",
    );
    expect(unauthorized.status).toBe(401);

    const treeResponse = await app.request(
      "/api/agents/demo/chat/sessions/s1/tree",
      { headers: headers() },
    );
    expect(treeResponse.status).toBe(200);
    const tree = (await treeResponse.json()) as {
      roots: Array<{
        entryId: string;
        kind: string;
        isActive: boolean;
        isCurrent: boolean;
        children: unknown[];
      }>;
      activeLeafId: string | null;
    };
    expect(tree.activeLeafId).toBe("a3");
    expect(tree.roots).toHaveLength(1);
    expect(tree.roots[0]).toMatchObject({
      entryId: "u1",
      kind: "user_message",
      isActive: true,
      isCurrent: false,
    });
    const a1 = tree.roots[0]!.children[0] as {
      entryId: string;
      children: Array<{ entryId: string; children: unknown[] }>;
    };
    expect(a1.entryId).toBe("a1");
    expect(a1.children.map((child) => child.entryId)).toEqual(["u2", "u3"]);
    expect(a1.children[1]!.children.map(
      (child) => (child as { entryId: string }).entryId,
    )).toEqual(["a3"]);

    const navigateResponse = await app.request(
      "/api/agents/demo/chat/sessions/s1/tree/navigate",
      {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ entryId: "u2" }),
      },
    );
    expect(navigateResponse.status).toBe(200);
    expect(await navigateResponse.json()).toEqual({
      editorText: "第二个问题",
    });

    const afterTree = (await (
      await app.request(
        "/api/agents/demo/chat/sessions/s1/tree?process=1",
        { headers: headers() },
      )
    ).json()) as {
      activeLeafId: string | null;
      roots: Array<{
        entryId: string;
        isCurrent: boolean;
        children: unknown[];
      }>;
    };
    expect(afterTree.activeLeafId).toBe("a1");
    expect(afterTree.roots[0]!.children[0]).toMatchObject({
      entryId: "a1",
      isCurrent: true,
    });

    const history = (await (
      await app.request(
        "/api/agents/demo/chat/sessions/s1/messages",
        { headers: headers() },
      )
    ).json()) as { items: Array<{ type: string; text?: string }> };
    expect(history.items.map((item) => item.text)).toEqual([
      "第一个问题",
      "第一段回答",
    ]);

    const missing = await app.request(
      "/api/agents/demo/chat/sessions/s1/tree/navigate",
      {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ entryId: "missing" }),
      },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "CHAT_TREE_NODE_NOT_FOUND" },
    });
  });

  it("从用户消息 fork 创建新会话，首条消息 fork 返回草稿信息", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const forkResponse = await app.request(
      "/api/agents/demo/chat/sessions/s1/fork",
      {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ entryId: "u2" }),
      },
    );
    expect(forkResponse.status).toBe(200);
    const fork = (await forkResponse.json()) as {
      editorText: string;
      session?: {
        id: string;
        name: string;
        nameSource: string;
        running: boolean;
      };
    };
    expect(fork.editorText).toBe("第二个问题");
    expect(fork.session).toMatchObject({
      name: "第一个问题（分支）",
      nameSource: "custom",
      running: false,
    });
    expect(typeof fork.session?.id).toBe("string");

    const sessions = (await (
      await app.request("/api/agents/demo/chat/sessions", {
        headers: headers(),
      })
    ).json()) as { sessions: Array<{ id: string; name: string }> };
    expect(sessions.sessions.some((session) => session.id === fork.session?.id)).toBe(true);
    expect(sessions.sessions.find((session) => session.id === fork.session?.id)?.name).toBe(
      "第一个问题（分支）",
    );

    const forkedHistory = (await (
      await app.request(
        `/api/agents/demo/chat/sessions/${fork.session!.id}/messages`,
        { headers: headers() },
      )
    ).json()) as { items: Array<{ text?: string }> };
    expect(forkedHistory.items.map((item) => item.text)).toEqual([
      "第一个问题",
      "第一段回答",
    ]);

    const firstResponse = await app.request(
      "/api/agents/demo/chat/sessions/s1/fork",
      {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ entryId: "u1" }),
      },
    );
    expect(firstResponse.status).toBe(200);
    expect(await firstResponse.json()).toEqual({
      editorText: "第一个问题",
      draft: {
        sourceSessionId: "s1",
        sessionName: "第一个问题（分支）",
      },
    });

    const invalid = await app.request(
      "/api/agents/demo/chat/sessions/s1/fork",
      {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ entryId: "a2a" }),
      },
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "INVALID_FORK_TARGET" },
    });
  });

  it("clone 复制当前活动分支到新会话，直接模型拒绝分支接口", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request(
      "/api/agents/demo/chat/sessions/s1/clone",
      { method: "POST", headers: headers() },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      session: { id: string; name: string; nameSource: string };
    };
    expect(body.session).toMatchObject({
      name: "第一个问题（副本）",
      nameSource: "custom",
    });
    expect(body.session.id).not.toBe("s1");

    const clonedHistory = (await (
      await app.request(
        `/api/agents/demo/chat/sessions/${body.session.id}/messages`,
        { headers: headers() },
      )
    ).json()) as { items: Array<{ text?: string }> };
    expect(clonedHistory.items.map((item) => item.text)).toEqual([
      "第一个问题",
      "第一段回答",
      "换个问法",
      "第三条分支回答",
    ]);

    const direct = await app.request(
      "/api/agents/direct-model/chat/sessions/direct/messages",
      { headers: headers() },
    );
    expect(direct.status).not.toBe(200);
    const unsupported = await app.request(
      "/api/agents/direct-model/chat/sessions/direct/tree",
      { headers: headers() },
    );
    expect(unsupported.status).toBe(400);
    expect(await unsupported.json()).toMatchObject({
      error: { code: "CHAT_BRANCH_UNSUPPORTED" },
    });
  });
});
