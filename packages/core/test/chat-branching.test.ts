import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SessionManager,
  collectEntriesForBranchSummary,
} from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BRANCH_LEAF_MARKER,
  PiSdkDriver,
  buildChatTree,
  effectiveLeafId,
  type BranchSessionInput,
  type NavigateTreeInput,
  type PiSdkModule,
  type SdkSessionConfig,
} from "../src/index.js";

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

function sessionHeader(id = "s1") {
  return {
    type: "session",
    version: 3,
    id,
    timestamp: "2026-12-20T08:00:00.000Z",
    cwd: "/tmp/workspace",
  };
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
  content: unknown[],
) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-20T08:00:02.000Z",
    message: {
      role: "assistant",
      content,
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

function toolResultEntry(
  id: string,
  parentId: string | null,
  toolCallId: string,
  toolName: string,
  text: string,
) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-20T08:00:03.000Z",
    message: {
      role: "toolResult",
      toolCallId,
      toolName,
      content: [{ type: "text", text }],
      isError: false,
      timestamp: Date.parse("2026-12-20T08:00:03.000Z"),
    },
  };
}

async function writeSession(
  entries: unknown[],
  id = "s1",
): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "lime-branching-"));
  roots.push(dir);
  const path = join(dir, `${id}.jsonl`);
  const lines = [sessionHeader(id), ...entries].map((entry) =>
    JSON.stringify(entry),
  );
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  return { dir, path };
}

function open(path: string, dir: string): SessionManager {
  return SessionManager.open(path, dir, "/tmp/workspace");
}

function makeBranchInput(
  path: string,
  dir: string,
  overrides: Partial<BranchSessionInput> = {},
): BranchSessionInput {
  return {
    ctx: { root: dir, ownerId: "local" },
    agentId: "demo",
    sessionId: "s1",
    sessionPath: path,
    sessionDir: dir,
    cwd: "/tmp/workspace",
    config: { id: "demo" } as BranchSessionInput["config"],
    runContext: {
      workingDirectory: "/tmp/workspace",
      projectTrust: "ignore",
      isWorkspace: true,
      sessionDir: dir,
    },
    ...overrides,
  };
}

function findNode(
  nodes: readonly { entryId: string; children: unknown[] }[],
  entryId: string,
): any {
  for (const node of nodes) {
    if (node.entryId === entryId) return node;
    const found = findNode(node.children as typeof nodes, entryId);
    if (found !== undefined) return found;
  }
  return undefined;
}

function collectIds(
  nodes: readonly { entryId: string; children: unknown[] }[],
): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.entryId);
    result.push(...collectIds(node.children as typeof nodes));
  }
  return result;
}

function branchingEntries() {
  return [
    userEntry("u1", null, "第一个问题"),
    assistantEntry("a1", "u1", [{ type: "text", text: "第一段回答" }]),
    userEntry("u2", "a1", "第二个问题"),
    assistantEntry("a2a", "u2", [{ type: "text", text: "第二条分支回答" }]),
    userEntry("u3", "a1", "换个问法"),
    assistantEntry("t1", "u3", [
      { type: "thinking", thinking: "先想一下" },
      { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a" } },
    ]),
    toolResultEntry("tr1", "t1", "call-1", "read", "文件内容"),
    assistantEntry("a3", "tr1", [{ type: "text", text: "第三条分支回答" }]),
  ];
}

describe("会话分支树", () => {
  it("按当前叶子标记活动路径，并支持默认隐藏过程项", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const manager = open(path, dir);

    const defaultTree = buildChatTree(manager, { showProcess: false });
    expect(defaultTree.activeLeafId).toBe("a3");
    expect(collectIds(defaultTree.roots)).toEqual([
      "u1",
      "a1",
      "u2",
      "a2a",
      "u3",
      "a3",
    ]);
    expect(defaultTree.roots[0]).toMatchObject({
      entryId: "u1",
      kind: "user_message",
      text: "第一个问题",
      isActive: true,
      isCurrent: false,
    });
    const defaultA1 = findNode(defaultTree.roots, "a1");
    expect(defaultA1.children.map((child: { entryId: string }) => child.entryId)).toEqual([
      "u2",
      "u3",
    ]);
    expect(findNode(defaultTree.roots, "u2")).toMatchObject({
      isActive: false,
      isCurrent: false,
    });
    expect(findNode(defaultTree.roots, "u3").children.map(
      (child: { entryId: string }) => child.entryId,
    )).toEqual(["a3"]);
    expect(findNode(defaultTree.roots, "a3")).toMatchObject({
      isActive: true,
      isCurrent: true,
    });

    const processTree = buildChatTree(manager, { showProcess: true });
    expect(collectIds(processTree.roots)).toEqual([
      "u1",
      "a1",
      "u2",
      "a2a",
      "u3",
      "t1",
      "tr1",
      "a3",
    ]);
    expect(findNode(processTree.roots, "t1")).toMatchObject({
      kind: "process",
      title: "思考",
      text: "先想一下",
      isActive: true,
    });
    expect(findNode(processTree.roots, "tr1")).toMatchObject({
      kind: "process",
      title: "read",
      text: "文件内容",
      isActive: true,
    });
  });

  it("把分支指针标记当作隐藏条目并解析出真实活动叶子", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const manager = open(path, dir);
    manager.branch("a1");
    manager.appendCustomEntry(BRANCH_LEAF_MARKER, { targetId: "a1" });

    const reopened = open(path, dir);
    expect(effectiveLeafId(reopened)).toBe("a1");

    const tree = buildChatTree(reopened, { showProcess: false });
    expect(tree.activeLeafId).toBe("a1");
    expect(findNode(tree.roots, "a2a")).toBeDefined();
    expect(findNode(tree.roots, "a1")).toMatchObject({
      isActive: true,
      isCurrent: true,
    });
    expect(findNode(tree.roots, "a2a")).toMatchObject({
      isActive: false,
      isCurrent: false,
    });
  });

  it("切换分支时持久化活动叶子，并返回用户消息文本", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const driver = new PiSdkDriver();
    const input = makeBranchInput(path, dir);

    const toAssistant = await driver.navigateTree({
      ...input,
      entryId: "a2a",
      summarize: false,
    });
    expect(toAssistant).toEqual({});
    expect(effectiveLeafId(open(path, dir))).toBe("a2a");

    const toUser = await driver.navigateTree({
      ...input,
      entryId: "u2",
      summarize: false,
    });
    expect(toUser).toEqual({ editorText: "第二个问题" });
    expect(effectiveLeafId(open(path, dir))).toBe("a1");

    const toRoot = await driver.navigateTree({
      ...input,
      entryId: "u1",
      summarize: false,
    });
    expect(toRoot).toEqual({ editorText: "第一个问题" });
    const reopened = open(path, dir);
    expect(effectiveLeafId(reopened)).toBeNull();
    const tree = buildChatTree(reopened, { showProcess: false });
    expect(tree.activeLeafId).toBeNull();
    expect(
      collectIds(tree.roots).every(
        (entryId) => findNode(tree.roots, entryId)?.isActive === false,
      ),
    ).toBe(true);

    await expect(
      driver.navigateTree({
        ...input,
        entryId: "missing",
        summarize: false,
      }),
    ).rejects.toMatchObject({ code: "CHAT_TREE_NODE_NOT_FOUND" });
  });

  it("用户消息切出新会话时只保留该消息之前的历史并设置父会话与名称", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const driver = new PiSdkDriver();

    const result = await driver.forkSession({
      sessionPath: path,
      sessionDir: dir,
      cwd: "/tmp/workspace",
      entryId: "u2",
      sessionName: "原会话（分支）",
    });
    expect(result.editorText).toBe("第二个问题");
    expect(result.created).toBeDefined();
    const createdPath = result.created!.sessionPath;
    const createdManager = open(createdPath, dir);
    expect(createdManager.getSessionId()).toBe(result.created!.sessionId);
    expect(createdManager.getSessionName()).toBe("原会话（分支）");
    expect(effectiveLeafId(createdManager)).toBe("a1");
    const header = createdManager.getHeader();
    expect(header?.parentSession).toBe(path);
    expect(
      createdManager
        .getBranch()
        .filter((entry) => entry.type === "message")
        .map((entry) => entry.id),
    ).toEqual(["u1", "a1"]);

    const original = open(path, dir);
    expect(original.getTree()[0]?.children.length).toBeGreaterThan(0);

    const emptyParent = await driver.forkSession({
      sessionPath: path,
      sessionDir: dir,
      cwd: "/tmp/workspace",
      entryId: "u1",
      sessionName: "原会话（分支）",
    });
    expect(emptyParent).toEqual({ editorText: "第一个问题" });

    await expect(
      driver.forkSession({
        sessionPath: path,
        sessionDir: dir,
        cwd: "/tmp/workspace",
        entryId: "a2a",
        sessionName: "原会话（分支）",
      }),
    ).rejects.toMatchObject({ code: "INVALID_FORK_TARGET" });
  });

  it("复制当前分支到新会话并写入副本名称", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const driver = new PiSdkDriver();
    const result = await driver.cloneSession({
      sessionPath: path,
      sessionDir: dir,
      cwd: "/tmp/workspace",
      sessionName: "原会话（副本）",
    });
    expect(result.sessionId).not.toBe("s1");
    const cloned = open(result.sessionPath, dir);
    expect(cloned.getSessionName()).toBe("原会话（副本）");
    expect(effectiveLeafId(cloned)).toBe("a3");
    expect(cloned.getHeader()?.parentSession).toBe(path);
    const branch = cloned.getBranch();
    expect(branch.slice(0, 6).map((entry) => entry.id)).toEqual([
      "u1",
      "a1",
      "u3",
      "t1",
      "tr1",
      "a3",
    ]);
    expect(branch.at(-1)?.type).toBe("session_info");
  });

  it("切换分支时可生成分支摘要并作为摘要节点保存", async () => {
    const { dir, path } = await writeSession(branchingEntries());
    const capturedEntries: unknown[] = [];
    const fakeSdk = {
      SessionManager,
      collectEntriesForBranchSummary,
      generateBranchSummary: vi.fn(async (entries: unknown[]) => {
        capturedEntries.push(...entries);
        return {
          summary: "被离开分支的摘要",
          readFiles: ["src/a.ts"],
          modifiedFiles: [],
        };
      }),
    } as unknown as PiSdkModule;
    const config = {
      model: { id: "test-model" },
      thinking: "medium",
      settingsManager: {
        getBranchSummarySettings: () => ({ reserveTokens: 16384, skipPrompt: false }),
        getRetrySettings: () => ({}),
      },
      modelRuntime: {
        getAuth: async () => ({ auth: { apiKey: "test-key" } }),
      },
    } as unknown as SdkSessionConfig;
    const driver = new PiSdkDriver({
      loadSdk: async () => fakeSdk,
      resolveSessionConfig: async () => config,
    });
    const input: NavigateTreeInput = {
      ...makeBranchInput(path, dir),
      entryId: "u3",
      summarize: true,
    };

    const result = await driver.navigateTree(input);
    expect(result).toEqual({ editorText: "换个问法" });
    expect(capturedEntries.map((entry) => (entry as { id: string }).id)).toEqual([
      "u3",
      "t1",
      "tr1",
      "a3",
    ]);
    const reopened = open(path, dir);
    const branch = reopened.getBranch();
    const summaryEntry = branch.find(
      (entry) => entry.type === "branch_summary",
    );
    expect(summaryEntry).toMatchObject({
      parentId: "a1",
      summary: "被离开分支的摘要",
    });
    expect(effectiveLeafId(reopened)).toBe(summaryEntry?.id);
    const tree = buildChatTree(reopened, { showProcess: false });
    const summaryNode = (function findSummary(
      nodes: readonly { kind: string; children: unknown[] }[],
    ): any {
      for (const node of nodes) {
        if (node.kind === "branch_summary") return node;
        const found = findSummary(node.children as typeof nodes);
        if (found !== undefined) return found;
      }
      return undefined;
    })(tree.roots);
    expect(summaryNode).toMatchObject({
      title: "分支摘要",
      text: "被离开分支的摘要",
    });
  });
});
