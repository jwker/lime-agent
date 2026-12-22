import { getBuiltInAgent, loadAgent, type CoreContext } from "@lime/core";
import { writeLine, writeStderr } from "../output.js";

export async function showCommand(
  ctx: CoreContext,
  id: string,
): Promise<void> {
  const builtIn = getBuiltInAgent(id);
  if (builtIn !== undefined) {
    writeLine(JSON.stringify(builtIn, null, 2));
    return;
  }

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
