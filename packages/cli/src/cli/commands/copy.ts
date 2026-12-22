import { createInterface } from "node:readline";
import {
  LimeError,
  agentDir,
  copyAgent,
  loadAgent,
  type CoreContext,
} from "@lime/core";
import {
  rejectBuiltInAgentIdReservation,
  rejectBuiltInAgentMutation,
} from "../builtin-agent-guards.js";
import { writeLine, writeStderr, writeStdout } from "../output.js";

export interface CopyCommandOptions {
  isTTY?: boolean;
}

export async function copyCommand(
  ctx: CoreContext,
  sourceId: string,
  targetId: string,
  name: string | undefined,
  options: CopyCommandOptions = {},
): Promise<void> {
  rejectBuiltInAgentMutation(sourceId);
  rejectBuiltInAgentIdReservation(targetId);

  const source = await loadAgent(ctx, sourceId);
  for (const warning of source.warnings) {
    writeStderr(`警告：${warning}\n`);
  }

  let targetName = name;
  if (targetName === undefined) {
    if (!(options.isTTY ?? process.stdin.isTTY)) {
      throw new LimeError("非交互环境必须用 --name 指定新名称。", {
        code: "COPY_NAME_REQUIRED",
        hint: "例如 lime copy old new --name \"新名称\"。",
      });
    }
    targetName = await askName(`${source.config.name} 副本`);
  }

  const config = await copyAgent(ctx, sourceId, targetId, targetName);
  writeLine(`已复制 Agent "${config.id}"：${agentDir(ctx, config.id)}`);
}

async function askName(defaultName: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  const lines = rl[Symbol.asyncIterator]();

  try {
    writeStdout(`新名称 [${defaultName}]: `);
    const next = await lines.next();
    if (next.done) {
      throw new LimeError("未读取到新名称，复制已取消。", {
        code: "COPY_CANCELLED",
      });
    }
    const value = next.value.trim();
    return value.length > 0 ? value : defaultName;
  } finally {
    rl.close();
  }
}
