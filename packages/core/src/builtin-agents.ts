import { LimeError } from "./errors.js";

export const DIRECT_MODEL_AGENT_ID = "direct-model";

export type BuiltInAgentFeature = "direct-model";

export interface BuiltInAgentDescriptor {
  id: string;
  name: string;
  description: string;
  icon: string;
  builtIn: true;
  readOnly: true;
  feature: BuiltInAgentFeature;
}

export const DIRECT_MODEL_AGENT: BuiltInAgentDescriptor = Object.freeze({
  id: DIRECT_MODEL_AGENT_ID,
  name: "直连模型",
  description: "直接调用大模型，不加载工具、技能或系统提示词",
  icon: "💬",
  builtIn: true,
  readOnly: true,
  feature: "direct-model",
});

const BUILT_IN_AGENTS: readonly BuiltInAgentDescriptor[] = [
  DIRECT_MODEL_AGENT,
];

export function listBuiltInAgents(): readonly BuiltInAgentDescriptor[] {
  return BUILT_IN_AGENTS;
}

export function getBuiltInAgent(
  id: string,
): BuiltInAgentDescriptor | undefined {
  return BUILT_IN_AGENTS.find((agent) => agent.id === id);
}

export function isBuiltInAgentId(id: string): boolean {
  return getBuiltInAgent(id) !== undefined;
}

export function isDirectModelAgentId(id: string): boolean {
  return id === DIRECT_MODEL_AGENT_ID;
}

function builtInAgentLabel(id: string): string {
  const builtIn = getBuiltInAgent(id);
  return builtIn === undefined
    ? `内置 Agent "${id}"`
    : `内置 Agent “${builtIn.name}”`;
}

export function builtInAgentReadOnlyError(id: string): LimeError {
  return new LimeError(
    `${builtInAgentLabel(id)} 为只读，不能编辑、删除、同步或复制。`,
    {
      code: "BUILTIN_AGENT_READ_ONLY",
      hint: "内置 Agent 由系统提供，不能修改或归档。",
    },
  );
}

export function builtInAgentIdReservedError(id: string): LimeError {
  return new LimeError(`Agent id "${id}" 已被${builtInAgentLabel(id)}占用。`, {
    code: "BUILTIN_AGENT_ID_RESERVED",
    hint: "内置 Agent 不能创建或复制，请换一个 id。",
  });
}

export function builtInAgentNoConfigError(id: string): LimeError {
  return new LimeError(`${builtInAgentLabel(id)} 没有可编辑的配置文件。`, {
    code: "BUILTIN_AGENT_NO_CONFIG",
    hint: "内置 Agent 由系统提供，不参与普通 Agent 配置与 workspace 流程。",
  });
}

export function builtInAgentRunNotApplicableError(id: string): LimeError {
  return new LimeError(`${builtInAgentLabel(id)} 不适用于普通 Agent 运行命令。`, {
    code: "BUILTIN_AGENT_RUN_NOT_APPLICABLE",
    hint: "请在 Web 或 iOS 的对话界面中使用内置 Agent。",
  });
}
