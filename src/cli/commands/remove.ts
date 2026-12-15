import type { CoreContext } from "../../core/context.js";
import { removeAgent } from "../../core/create.js";
import { writeLine } from "../output.js";

export async function removeCommand(
  ctx: CoreContext,
  id: string,
): Promise<void> {
  const archived = await removeAgent(ctx, id);
  writeLine(`已归档 Agent "${id}"：${archived}`);
}
