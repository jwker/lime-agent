import type { CoreContext } from "../../core/context.js";
import { listAgents } from "../../core/create.js";
import { formatTable, writeLine, writeStdout } from "../output.js";

export async function agentsCommand(ctx: CoreContext): Promise<void> {
  const agents = await listAgents(ctx);
  if (agents.length === 0) {
    writeLine("暂无 Agent。");
    return;
  }

  writeStdout(
    formatTable(
      ["ID", "NAME", "MODEL", "DESCRIPTION"],
      agents.map((agent) => [
        agent.id,
        agent.name,
        agent.model,
        agent.description,
      ]),
    ),
  );
}
