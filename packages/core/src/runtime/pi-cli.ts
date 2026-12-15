import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import { resolveRunContext } from "../run-context.js";
import { validateSessionId } from "../sessions.js";
import { assemblePiLaunch } from "./pi-launch.js";
import type {
  AgentRuntime,
  AgentSpec,
  Invocation,
  InvocationResult,
  OpenSessionOptions,
  OpenSessionResult,
} from "./types.js";

export interface SignalHost {
  on(signal: NodeJS.Signals, listener: () => void): unknown;
  off(signal: NodeJS.Signals, listener: () => void): unknown;
}

export interface PiCliRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  /** 测试可注入，默认使用 process。 */
  signals?: SignalHost;
}

/**
 * 用 pi CLI 执行 Agent。第一期只实现打开交互式会话，一次性运行在 M5 补齐。
 */
export class PiCliRuntime implements AgentRuntime {
  constructor(
    private readonly ctx: CoreContext,
    private readonly options: PiCliRuntimeOptions = {},
  ) {}

  async invoke(
    spec: AgentSpec,
    invocation: Invocation,
  ): Promise<InvocationResult> {
    assertPiCli(spec);

    let serialized: string | undefined;
    try {
      serialized =
        typeof invocation.input === "string"
          ? invocation.input
          : JSON.stringify(invocation.input);
    } catch (error) {
      throw new LimeError(
        `任务无法序列化为文本：${errorMessage(error)}`,
        {
          code: "INVALID_TASK_INPUT",
          hint: "把任务改成字符串，或去掉无法 JSON 序列化的值。",
          cause: error,
        },
      );
    }

    const input = (serialized ?? "").trim();
    if (input.length === 0) {
      throw new LimeError("任务文本不能为空。", {
        code: "EMPTY_TASK",
        hint: "通过位置参数传入任务，或把任务写到 stdin 后再运行。",
      });
    }

    if (invocation.sessionId !== undefined) {
      validateSessionId(invocation.sessionId);
    }

    const env = this.options.env ?? process.env;
    const runContext = await resolveRunContext(this.ctx, spec.id, {
      ...(invocation.workingDirectory === undefined
        ? {}
        : { workingDirectory: invocation.workingDirectory }),
      ...(invocation.projectTrust === undefined
        ? {}
        : { projectTrust: invocation.projectTrust }),
    });
    await mkdir(runContext.sessionDir, { recursive: true });
    const launch = await assemblePiLaunch({
      ctx: this.ctx,
      spec,
      mode: "invoke",
      ...(invocation.sessionId === undefined
        ? {}
        : { sessionId: invocation.sessionId }),
      runContext,
      env,
    });

    return new Promise<InvocationResult>((resolve, reject) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      let child: ReturnType<typeof spawn>;

      try {
        child = spawn("pi", launch.args, {
          cwd: launch.cwd,
          env,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (error) {
        reject(piStartError(error));
        return;
      }

      const finish = (
        action: () => void,
      ): void => {
        if (settled) {
          return;
        }
        settled = true;
        action();
      };

      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });

      child.once("error", (error) => {
        finish(() => reject(piStartError(error)));
      });

      child.once("close", (code) => {
        finish(() => {
          resolve({
            runId: invocation.runId,
            status: code === 0 ? "ok" : "error",
            output: stdout,
            stderr,
            exitCode: code ?? 1,
            ...(invocation.sessionId === undefined
              ? {}
              : { sessionId: invocation.sessionId }),
          });
        });
      });

      // 子进程可能提前退出导致 EPIPE；这里处理掉，真正的失败由退出码体现。
      child.stdin?.on("error", () => {});
      child.stdin?.end(input);
    });
  }

  async open(
    spec: AgentSpec,
    sessionId: string,
    options: OpenSessionOptions = {},
  ): Promise<OpenSessionResult> {
    assertPiCli(spec);
    validateSessionId(sessionId);

    const env = this.options.env ?? process.env;
    const runContext = await resolveRunContext(this.ctx, spec.id, options);
    await mkdir(runContext.sessionDir, { recursive: true });
    const launch = await assemblePiLaunch({
      ctx: this.ctx,
      spec,
      mode: "open",
      sessionId,
      runContext,
      env,
    });
    const signals = this.options.signals ?? process;

    return new Promise<OpenSessionResult>((resolve, reject) => {
      let settled = false;
      let interrupted = false;
      let child: ReturnType<typeof spawn>;

      try {
        child = spawn("pi", launch.args, {
          cwd: launch.cwd,
          env,
          stdio: "inherit",
        });
      } catch (error) {
        reject(piStartError(error));
        return;
      }

      const cleanup = (): void => {
        signals.off("SIGINT", onSigint);
        signals.off("SIGTERM", onSigterm);
        signals.off("SIGHUP", onSighup);
      };

      // 终端会把 SIGINT 发给整个前台进程组，pi 自己也会收到；父进程只保持
      // 存活并等待子进程退出，不重复转发。
      const onSigint = (): void => {
        interrupted = true;
      };
      const onSigterm = (): void => {
        child.kill("SIGTERM");
      };
      const onSighup = (): void => {
        child.kill("SIGHUP");
      };

      signals.on("SIGINT", onSigint);
      signals.on("SIGTERM", onSigterm);
      signals.on("SIGHUP", onSighup);

      child.once("error", (error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(piStartError(error));
      });

      child.once("close", (code) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve({
          exitCode: code ?? (interrupted ? 130 : 1),
          sessionId,
        });
      });
    });
  }
}

function assertPiCli(spec: AgentSpec): void {
  if (spec.runtime !== "pi-cli") {
    throw new LimeError(
      `不支持的 Agent runtime："${spec.runtime}"，第一期只支持 pi-cli。`,
      {
        code: "UNSUPPORTED_RUNTIME",
        hint: "把 agent.json 的 runtime 改成 pi-cli。",
      },
    );
  }
}

function piStartError(error: unknown): LimeError {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") {
    return new LimeError("pi 未安装或不在 PATH 中。", {
      code: "PI_NOT_FOUND",
      hint: "安装 pi，或把 pi 所在目录加入 PATH。",
      cause: error,
    });
  }
  return new LimeError(`启动 pi 失败：${errorMessage(error)}`, {
    code: "PI_START_FAILED",
    hint: "检查 pi 是否可执行。",
    cause: error,
  });
}
