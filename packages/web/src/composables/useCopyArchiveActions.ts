import { ref } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetail,
  AgentDetailResponse,
  AgentTarget,
  ArchiveAgentResponse,
  CopyAgentInput,
} from "../api/types.js";

export interface CopyArchiveCallbacks {
  onStart?: () => void;
  onCopySuccess?: (agent: AgentDetail) => Promise<void> | void;
  onArchiveSuccess?: (target: AgentTarget) => Promise<void> | void;
}

export function useCopyArchiveActions(callbacks: CopyArchiveCallbacks = {}) {
  const copyTarget = ref<AgentTarget | null>(null);
  const copying = ref(false);
  const copyError = ref<ErrorDescription | null>(null);
  const archiveTarget = ref<AgentTarget | null>(null);
  const archiving = ref(false);
  const archiveError = ref<ErrorDescription | null>(null);

  function openCopy(agent: AgentTarget): void {
    if (copying.value || archiving.value) return;
    copyTarget.value = { id: agent.id, name: agent.name };
    copyError.value = null;
  }

  function closeCopy(): void {
    if (copying.value) return;
    copyTarget.value = null;
    copyError.value = null;
  }

  async function submitCopy(payload: CopyAgentInput): Promise<void> {
    const source = copyTarget.value;
    if (source === null || copying.value) return;
    copying.value = true;
    copyError.value = null;
    callbacks.onStart?.();
    try {
      const response = await apiRequest<AgentDetailResponse>(
        `/api/agents/${encodeURIComponent(source.id)}/copy`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      copyTarget.value = null;
      await callbacks.onCopySuccess?.(response.agent);
    } catch (caught) {
      copyError.value = describeError(caught, "复制 Agent 失败。");
    } finally {
      copying.value = false;
    }
  }

  function openArchive(agent: AgentTarget): void {
    if (copying.value || archiving.value) return;
    archiveTarget.value = { id: agent.id, name: agent.name };
    archiveError.value = null;
  }

  function closeArchive(): void {
    if (archiving.value) return;
    archiveTarget.value = null;
    archiveError.value = null;
  }

  async function confirmArchive(): Promise<void> {
    const target = archiveTarget.value;
    if (target === null || archiving.value) return;
    archiving.value = true;
    archiveError.value = null;
    callbacks.onStart?.();
    try {
      await apiRequest<ArchiveAgentResponse>(
        `/api/agents/${encodeURIComponent(target.id)}`,
        { method: "DELETE" },
      );
      archiveTarget.value = null;
      await callbacks.onArchiveSuccess?.(target);
    } catch (caught) {
      archiveError.value = describeError(caught, "归档 Agent 失败。");
    } finally {
      archiving.value = false;
    }
  }

  return {
    copyTarget,
    copying,
    copyError,
    archiveTarget,
    archiving,
    archiveError,
    openCopy,
    closeCopy,
    submitCopy,
    openArchive,
    closeArchive,
    confirmArchive,
  };
}
