export function agentFilesPath(id: string): string {
  return `/agents/${encodeURIComponent(id)}/files`;
}
