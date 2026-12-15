import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { splitModel } from "./config.js";
import { errorMessage } from "./errors.js";

const DEFAULT_TIMEOUT_MS = 20_000;

export type ListModelsResult =
  | { ok: true; output: string }
  | { ok: false; message: string };

export interface ListModelsOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export function resolveDefaultModel(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const fromEnv = env.LIME_DEFAULT_MODEL?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0 && isValidModel(fromEnv)) {
    return fromEnv;
  }

  const configuredDir = env.PI_CODING_AGENT_DIR?.trim();
  const agentDir =
    configuredDir !== undefined && configuredDir.length > 0
      ? configuredDir
      : join(homedir(), ".pi", "agent");

  let settings: unknown;
  try {
    settings = JSON.parse(
      readFileSync(join(agentDir, "settings.json"), "utf8"),
    ) as unknown;
  } catch {
    return undefined;
  }

  if (
    typeof settings !== "object" ||
    settings === null ||
    Array.isArray(settings)
  ) {
    return undefined;
  }

  const record = settings as Record<string, unknown>;
  const provider = record.defaultProvider;
  const model = record.defaultModel;
  if (
    typeof provider !== "string" ||
    typeof model !== "string" ||
    provider.trim().length === 0 ||
    model.trim().length === 0
  ) {
    return undefined;
  }

  const combined = `${provider.trim()}/${model.trim()}`;
  return isValidModel(combined) ? combined : undefined;
}

export async function listModels(
  keyword?: string,
  options: ListModelsOptions = {},
): Promise<ListModelsResult> {
  const args = ["--list-models"];
  if (keyword !== undefined) {
    args.push(keyword);
  }

  return new Promise((resolveResult) => {
    let settled = false;
    let stdout = "";
    let stderr = "";

    const finish = (result: ListModelsResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolveResult(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("pi", args, {
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        env: options.env ?? process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolveResult({
        ok: false,
        message: `无法启动 pi：${errorMessage(error)}`,
      });
      return;
    }

    const timer = setTimeout(() => {
      finish({
        ok: false,
        message: `pi --list-models 超时（${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} 毫秒）。`,
      });
      child.kill("SIGTERM");
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      const message =
        error.code === "ENOENT"
          ? "pi 未安装或不在 PATH 中。"
          : `无法启动 pi：${error.message}`;
      finish({ ok: false, message });
    });

    child.on("close", (code, signal) => {
      if (code === 0 && stdout.trim().length > 0) {
        finish({ ok: true, output: stdout });
        return;
      }

      if (code === 0) {
        finish({ ok: false, message: "pi --list-models 没有输出任何模型。" });
        return;
      }

      const detail = stderr.trim() || stdout.trim();
      finish({
        ok: false,
        message:
          detail.length > 0
            ? `pi --list-models 失败：${detail}`
            : `pi --list-models 失败（退出码 ${String(code)}${
                signal === null ? "" : `，信号 ${signal}`
              }）。`,
      });
    });
  });
}

function isValidModel(model: string): boolean {
  try {
    splitModel(model);
    return true;
  } catch {
    return false;
  }
}
