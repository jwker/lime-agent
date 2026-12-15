import { spawn } from "node:child_process";
import { join } from "node:path";
import type { CoreContext } from "../../core/context.js";
import { loadAgent } from "../../core/config.js";
import { LimeError } from "../../core/errors.js";
import { agentDir } from "../../core/paths.js";
import { writeLine, writeStderr } from "../output.js";

export async function editCommand(
  ctx: CoreContext,
  id: string,
): Promise<void> {
  const before = await loadAgent(ctx, id);
  for (const warning of before.warnings) {
    writeStderr(`警告：${warning}\n`);
  }

  const editor = process.env.EDITOR?.trim() || "vi";
  const configPath = join(agentDir(ctx, id), "agent.json");

  const exitCode = await new Promise<number>((resolve, reject) => {
    const child = spawn(editor, [configPath], { stdio: "inherit" });
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        new LimeError(`无法启动编辑器 "${editor}"：${error.message}`, {
          code: "EDITOR_START_FAILED",
          hint: "检查 $EDITOR 是否指向可执行程序。",
          cause: error,
        }),
      );
    });
    child.on("close", (code) => {
      resolve(code ?? 1);
    });
  });

  if (exitCode !== 0) {
    throw new LimeError(`编辑器以退出码 ${exitCode} 结束，配置修改未通过。`, {
      code: "EDITOR_FAILED",
      hint: "检查编辑过程，确认后重新运行 lime edit。",
    });
  }

  const after = await loadAgent(ctx, id);
  for (const warning of after.warnings) {
    writeStderr(`警告：${warning}\n`);
  }
  writeLine(`已更新 Agent "${id}"：${configPath}`);
}
