import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LimeError, errorMessage } from "./errors.js";
import type { ProjectTrust } from "./runtime/types.js";

export interface RunLogStart {
  mode: "interactive" | "headless" | "web";
  agentId: string;
  sessionId?: string;
  cwd: string;
  projectTrust: ProjectTrust;
}

export interface RunLogFinish {
  exitCode: number;
  stdoutPath?: string;
  stderrPath?: string;
  stdoutBytes?: number;
  stderrBytes?: number;
}

export interface RunLogger {
  runId: string;
  start(input: RunLogStart): Promise<void>;
  finish(input: RunLogFinish): Promise<void>;
}

export function createRunLogger(logsDir: string): RunLogger {
  const runId = randomUUID();
  const path = join(logsDir, `${runId}.jsonl`);

  return {
    runId,
    async start(input: RunLogStart): Promise<void> {
      await appendRecord(path, {
        runId,
        event: "run_start",
        mode: input.mode,
        agentId: input.agentId,
        ...(input.sessionId === undefined
          ? {}
          : { sessionId: input.sessionId }),
        cwd: input.cwd,
        projectTrust: input.projectTrust,
        startedAt: new Date().toISOString(),
      });
    },
    async finish(input: RunLogFinish): Promise<void> {
      await appendRecord(path, {
        runId,
        event: "run_end",
        endedAt: new Date().toISOString(),
        exitCode: input.exitCode,
        ...(input.stdoutPath === undefined
          ? {}
          : { stdoutPath: input.stdoutPath }),
        ...(input.stderrPath === undefined
          ? {}
          : { stderrPath: input.stderrPath }),
        ...(input.stdoutBytes === undefined
          ? {}
          : { stdoutBytes: input.stdoutBytes }),
        ...(input.stderrBytes === undefined
          ? {}
          : { stderrBytes: input.stderrBytes }),
      });
    },
  };
}

async function appendRecord(
  path: string,
  record: Record<string, unknown>,
): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    throw new LimeError(`写入运行日志失败：${errorMessage(error)}`, {
      code: "WRITE_RUN_LOG_FAILED",
      hint: "检查 Agent 的 logs/ 目录是否存在且可写。",
      cause: error,
    });
  }
}
