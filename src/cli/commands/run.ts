import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import type { CoreContext } from "../../core/context.js";
import { loadAgent, type AgentConfig } from "../../core/config.js";
import { LimeError, errorMessage } from "../../core/errors.js";
import { createRunLogger } from "../../core/logs.js";
import { ensureDirs, logsDir } from "../../core/paths.js";
import { resolveRunContext } from "../../core/run-context.js";
import { PiCliRuntime } from "../../core/runtime/pi-cli.js";
import type {
  AgentRuntime,
  AgentSpec,
  RunOptions,
} from "../../core/runtime/types.js";
import {
  defaultSessionId,
  listSessions,
  newSessionId,
  validateSessionId,
} from "../../core/sessions.js";
import { syncAgent } from "../../core/sync.js";
import type { ParsedCommand } from "../args.js";
import {
  formatTable,
  writeLine,
  writeStderr,
  writeStdout,
} from "../output.js";

export interface RunCommandOptions {
  runtime?: AgentRuntime;
  stdin?: Readable;
  isTTY?: boolean;
  /** 测试可注入启动目录，默认使用 process.cwd()。 */
  launchDirectory?: string;
}

export async function runCommand(
  ctx: CoreContext,
  command: Extract<ParsedCommand, { kind: "run" }>,
  options: RunCommandOptions = {},
): Promise<number> {
  if (command.list) {
    return listCommand(ctx, command, options);
  }

  if (command.mode === "invoke") {
    return invokeCommand(ctx, command, options);
  }

  const runOptions = runOptionsFromCommand(command, options);
  const loaded = await loadAgent(ctx, command.id);
  writeWarnings(loaded.warnings);

  await ensureDirs(ctx, command.id);
  await syncAgent(ctx, command.id);
  const runContext = await resolveRunContext(ctx, command.id, runOptions);

  let sessionId: string;
  if (command.newSession) {
    const existing = await listSessions(ctx, command.id, {
      cwd: runContext.workingDirectory,
    });
    sessionId = newSessionId(
      command.id,
      existing.map((session) => session.id),
    );
    writeStderr(`新会话：${sessionId}\n`);
  } else if (command.sessionId !== undefined) {
    validateSessionId(command.sessionId);
    sessionId = command.sessionId;
  } else {
    sessionId = defaultSessionId(command.id);
  }

  const runtime = options.runtime ?? new PiCliRuntime(ctx);
  if (runtime.open === undefined) {
    throw new LimeError(
      `Agent "${command.id}" 的 runtime 不支持打开交互式会话。`,
      {
        code: "OPEN_SESSION_UNSUPPORTED",
        hint: "第一期只有 pi-cli runtime 支持交互式会话。",
      },
    );
  }

  const logger = createRunLogger(logsDir(ctx, command.id));
  await logger.start({
    mode: "interactive",
    agentId: command.id,
    sessionId,
    cwd: runContext.workingDirectory,
    projectTrust: runContext.projectTrust,
  });

  let result;
  try {
    result = await runtime.open(
      specFromConfig(loaded.config),
      sessionId,
      runtimeRunOptions(runContext),
    );
  } catch (error) {
    await logger.finish({ exitCode: 1 });
    throw error;
  }

  await logger.finish({ exitCode: result.exitCode });
  return result.exitCode;
}

async function listCommand(
  ctx: CoreContext,
  command: Extract<ParsedCommand, { kind: "run" }>,
  options: RunCommandOptions,
): Promise<number> {
  const loaded = await loadAgent(ctx, command.id);
  writeWarnings(loaded.warnings);

  let cwd: string | undefined;
  if (command.here) {
    const runContext = await resolveRunContext(
      ctx,
      command.id,
      runOptionsFromCommand(command, options),
    );
    cwd = runContext.workingDirectory;
  }

  const sessions = await listSessions(
    ctx,
    command.id,
    cwd === undefined ? {} : { cwd },
  );
  if (command.json) {
    writeLine(JSON.stringify(sessions, null, 2));
    return 0;
  }

  if (sessions.length === 0) {
    writeLine("暂无会话。");
    return 0;
  }

  writeStdout(
    formatTable(
      ["ID", "NAME", "CWD", "CREATED"],
      sessions.map((session) => [
        session.id,
        session.name ?? "",
        session.cwd,
        session.createdAt,
      ]),
    ),
  );
  return 0;
}

async function invokeCommand(
  ctx: CoreContext,
  command: Extract<ParsedCommand, { kind: "run" }>,
  options: RunCommandOptions,
): Promise<number> {
  const task = await resolveTask(command.task, options);

  const loaded = await loadAgent(ctx, command.id);
  writeWarnings(loaded.warnings);

  if (command.sessionId !== undefined) {
    validateSessionId(command.sessionId);
  }

  await ensureDirs(ctx, command.id);
  await syncAgent(ctx, command.id);
  const runContext = await resolveRunContext(
    ctx,
    command.id,
    runOptionsFromCommand(command, options),
  );

  const logger = createRunLogger(logsDir(ctx, command.id));
  await logger.start({
    mode: "headless",
    agentId: command.id,
    ...(command.sessionId === undefined
      ? {}
      : { sessionId: command.sessionId }),
    cwd: runContext.workingDirectory,
    projectTrust: runContext.projectTrust,
  });

  const runtime = options.runtime ?? new PiCliRuntime(ctx);
  let result;
  try {
    result = await runtime.invoke(specFromConfig(loaded.config), {
      agentId: command.id,
      input: task,
      caller: { type: "user", id: "local" },
      ...(command.sessionId === undefined
        ? {}
        : { sessionId: command.sessionId }),
      runId: logger.runId,
      workingDirectory: runContext.workingDirectory,
      projectTrust: runContext.projectTrust,
    });
  } catch (error) {
    await logger.finish({ exitCode: 1 });
    throw error;
  }

  const output = outputText(result.output);
  const stderr = result.stderr ?? "";
  const stdoutPath = join(logsDir(ctx, command.id), `${logger.runId}.stdout.log`);
  const stderrPath = join(logsDir(ctx, command.id), `${logger.runId}.stderr.log`);
  await writeRunOutput(stdoutPath, output);
  await writeRunOutput(stderrPath, stderr);

  await logger.finish({
    exitCode: result.exitCode,
    stdoutPath,
    stderrPath,
    stdoutBytes: Buffer.byteLength(output, "utf8"),
    stderrBytes: Buffer.byteLength(stderr, "utf8"),
  });

  if (output.length > 0) {
    writeStdout(output);
  }
  if (stderr.length > 0) {
    writeStderr(stderr);
  }
  return result.exitCode;
}

function outputText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }
  if (output === undefined) {
    return "";
  }
  return JSON.stringify(output);
}

async function writeRunOutput(path: string, content: string): Promise<void> {
  try {
    await writeFile(path, content, "utf8");
  } catch (error) {
    throw new LimeError(
      `写入运行输出失败：${path}：${errorMessage(error)}`,
      {
        code: "WRITE_RUN_OUTPUT_FAILED",
        hint: "检查 Agent 的 logs/ 目录是否可写。",
        cause: error,
      },
    );
  }
}

async function resolveTask(
  task: string | undefined,
  options: RunCommandOptions,
): Promise<string> {
  let text = task;
  if (text === undefined) {
    const isTTY = options.isTTY ?? process.stdin.isTTY === true;
    if (isTTY) {
      throw new LimeError("缺少任务文本。", {
        code: "MISSING_TASK",
        hint: "在 -p 后面写任务，或通过管道把任务传给 stdin。",
      });
    }

    const stdin = options.stdin ?? process.stdin;
    let data = "";
    for await (const chunk of stdin) {
      data += chunk.toString();
    }
    text = data;
  }

  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new LimeError("任务文本不能为空。", {
      code: "EMPTY_TASK",
      hint: "通过位置参数传入任务，或把任务写到 stdin 后再运行。",
    });
  }
  return trimmed;
}

function writeWarnings(warnings: string[]): void {
  for (const warning of warnings) {
    writeStderr(`警告：${warning}\n`);
  }
}

function specFromConfig(config: AgentConfig): AgentSpec {
  return {
    id: config.id,
    kind: config.kind,
    description: config.description,
    ...(config.inputSchema === undefined
      ? {}
      : { inputSchema: config.inputSchema }),
    ...(config.outputSchema === undefined
      ? {}
      : { outputSchema: config.outputSchema }),
    runtime: config.runtime,
    model: config.model,
    thinking: config.thinking,
    tools: [...config.tools],
    prompt: config.prompt,
    promptMode: config.promptMode,
    extensions: [...config.extensions],
    skills: [...config.skills],
  };
}

function runOptionsFromCommand(
  command: Extract<ParsedCommand, { kind: "run" }>,
  options: RunCommandOptions,
): RunOptions {
  if (!command.here) {
    return {};
  }
  return {
    workingDirectory: options.launchDirectory ?? process.cwd(),
    projectTrust: "approve",
  };
}

function runtimeRunOptions(
  runContext: Awaited<ReturnType<typeof resolveRunContext>>,
): RunOptions {
  return {
    workingDirectory: runContext.workingDirectory,
    projectTrust: runContext.projectTrust,
  };
}
