import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRunLogger } from "../src/logs.js";
import { createTempRoot } from "./helpers.js";

async function readRecords(path: string): Promise<Array<Record<string, unknown>>> {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("createRunLogger", () => {
  it("交互式运行记录 run_start 和 run_end", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "logs");
    await mkdir(dir, { recursive: true });

    const logger = createRunLogger(dir);
    expect(logger.runId).toMatch(/^[0-9a-f-]{36}$/);

    await logger.start({
      mode: "interactive",
      agentId: "demo",
      sessionId: "agent-demo",
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
    await logger.finish({ exitCode: 3 });

    const path = join(dir, `${logger.runId}.jsonl`);
    const records = await readRecords(path);
    expect(records).toHaveLength(2);

    expect(records[0]).toMatchObject({
      runId: logger.runId,
      event: "run_start",
      mode: "interactive",
      agentId: "demo",
      sessionId: "agent-demo",
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
    expect(records[0]?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(records[1]).toMatchObject({
      runId: logger.runId,
      event: "run_end",
      exitCode: 3,
    });
    expect(records[1]?.endedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(records[1]).not.toHaveProperty("stdoutPath");
  });

  it("headless 运行记录输出路径和字节数", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "logs");
    await mkdir(dir, { recursive: true });

    const logger = createRunLogger(dir);
    await logger.start({
      mode: "headless",
      agentId: "demo",
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
    await logger.finish({
      exitCode: 0,
      stdoutPath: "/logs/out.log",
      stderrPath: "/logs/err.log",
      stdoutBytes: 12,
      stderrBytes: 4,
    });

    const records = await readRecords(join(dir, `${logger.runId}.jsonl`));
    expect(records[1]).toEqual({
      runId: logger.runId,
      event: "run_end",
      endedAt: expect.any(String),
      exitCode: 0,
      stdoutPath: "/logs/out.log",
      stderrPath: "/logs/err.log",
      stdoutBytes: 12,
      stderrBytes: 4,
    });
    expect(records[0]).not.toHaveProperty("sessionId");
    expect(records[0]).toMatchObject({
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
  });

  it("web 模式写入 mode 为 web 的启动记录", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "logs");
    await mkdir(dir, { recursive: true });

    const logger = createRunLogger(dir);
    await logger.start({
      mode: "web",
      agentId: "demo",
      sessionId: "agent-demo",
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
    await logger.finish({ exitCode: 0 });

    const records = await readRecords(join(dir, `${logger.runId}.jsonl`));
    expect(records[0]).toMatchObject({
      event: "run_start",
      mode: "web",
      agentId: "demo",
      sessionId: "agent-demo",
      cwd: "/tmp/demo/workspace",
      projectTrust: "ignore",
    });
    expect(records[1]).toMatchObject({
      event: "run_end",
      exitCode: 0,
    });
    expect(records[1]).not.toHaveProperty("stdoutPath");
    expect(records[1]).not.toHaveProperty("stderrPath");
  });

  it("日志目录不可写时返回明确错误", async () => {
    const temp = await createTempRoot();
    const notDir = join(temp.root, "logs");
    await writeFile(notDir, "file", "utf8");

    const logger = createRunLogger(notDir);
    await expect(
      logger.start({
        mode: "headless",
        agentId: "demo",
        cwd: "/tmp/demo/workspace",
        projectTrust: "ignore",
      }),
    ).rejects.toMatchObject({ code: "WRITE_RUN_LOG_FAILED" });

    expect(await readdir(temp.root)).toContain("logs");
  });
});
