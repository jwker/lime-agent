import type { CoreContext } from "../../core/context.js";
import { loadAgent } from "../../core/config.js";
import { writeLine, writeStderr } from "../output.js";

export async function showCommand(
  ctx: CoreContext,
  id: string,
): Promise<void> {
  const loaded = await loadAgent(ctx, id);
  for (const warning of loaded.warnings) {
    writeStderr(`警告：${warning}\n`);
  }

  const output = {
    ...loaded.config,
    ...loaded.unknownFields,
  };
  writeLine(JSON.stringify(output, null, 2));
}
