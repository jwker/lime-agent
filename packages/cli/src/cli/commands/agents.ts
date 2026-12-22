import { listAgents, type AgentSummary, type CoreContext } from "@lime/core";
import { formatTable, writeLine, writeStdout } from "../output.js";

function agentStatus(agent: AgentSummary): string {
  if (agent.builtIn && agent.readOnly) {
    return "内置/只读";
  }
  if (agent.builtIn) {
    return "内置";
  }
  if (agent.readOnly) {
    return "只读";
  }
  return "";
}

function agentDisplayName(agent: AgentSummary): string {
  const status = agentStatus(agent);
  if (status.length === 0) {
    return agent.name;
  }
  const iconPrefix = agent.icon === undefined ? "" : `${agent.icon} `;
  return `${iconPrefix}${agent.name}（${status}）`;
}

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
        agentDisplayName(agent),
        agent.model ?? "",
        agent.description,
      ]),
    ),
  );
}
