import type { CoreContext } from "../../core/context.js";
import { piDir, syncAgent } from "../../core/sync.js";
import { writeLine } from "../output.js";

export async function syncCommand(
  ctx: CoreContext,
  id: string,
): Promise<void> {
  await syncAgent(ctx, id);
  writeLine(`已同步 Agent "${id}"：${piDir(ctx, id)}`);
}
