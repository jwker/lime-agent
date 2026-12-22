import { onUnmounted, ref } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentListResponse, AgentSummary } from "../api/types.js";

export function useAgentPicker() {
  const pickerOpen = ref(false);
  const agents = ref<AgentSummary[]>([]);
  const agentsStatus = ref<"loading" | "ready" | "error">("loading");
  const agentsError = ref<ErrorDescription | null>(null);
  let agentsSeq = 0;

  async function loadAgents(): Promise<void> {
    const seq = ++agentsSeq;
    agentsStatus.value = "loading";
    agentsError.value = null;
    try {
      const response = await apiRequest<AgentListResponse>("/api/agents");
      if (seq !== agentsSeq) return;
      agents.value = response.agents;
      agentsStatus.value = "ready";
    } catch (caught) {
      if (seq !== agentsSeq) return;
      agents.value = [];
      agentsStatus.value = "error";
      agentsError.value = describeError(caught, "无法加载 Agent 列表。");
    }
  }

  function closePicker(): void {
    pickerOpen.value = false;
    agentsSeq += 1;
  }

  function togglePicker(): void {
    if (pickerOpen.value) {
      closePicker();
      return;
    }
    pickerOpen.value = true;
    void loadAgents();
  }

  onUnmounted(() => {
    agentsSeq += 1;
  });

  return {
    pickerOpen,
    agents,
    agentsStatus,
    agentsError,
    loadAgents,
    closePicker,
    togglePicker,
  };
}
