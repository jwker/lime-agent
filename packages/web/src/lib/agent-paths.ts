export const DIRECT_MODEL_AGENT_ID = "direct-model";

export function isDirectModelAgentId(id: string): boolean {
  return id === DIRECT_MODEL_AGENT_ID;
}

export function agentFilesPath(id: string): string {
  return `/agents/${encodeURIComponent(id)}/files`;
}
