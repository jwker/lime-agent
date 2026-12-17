import { inject, type InjectionKey } from "vue";
import type { AgentConfig } from "../api/types.js";

export interface AgentShellContext {
  refreshAgents: () => Promise<void>;
  removeAgent: (id: string) => void;
  updateAgentSummary: (config: AgentConfig) => void;
}

export const agentShellKey: InjectionKey<AgentShellContext> =
  Symbol("agent-shell");

export function useAgentShell(): AgentShellContext | null {
  return inject(agentShellKey, null);
}
