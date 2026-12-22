export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type PromptMode = "append" | "replace";

export type AgentKind = "conversational" | "tool" | "program";

export type AgentRuntimeKind = "pi-cli" | "pi-sdk" | "command" | "http";

export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  icon?: string;
  model: string;
  thinking: ThinkingLevel;
  tools: string[];
  prompt: string;
  promptMode: PromptMode;
  extensions: string[];
  skills: string[];
  kind: AgentKind;
  runtime: AgentRuntimeKind;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export type BuiltInAgentFeature = "direct-model";

export interface AgentSummary {
  id: string;
  name: string;
  description: string;
  model?: string;
  icon?: string;
  builtIn?: boolean;
  readOnly?: boolean;
  feature?: BuiltInAgentFeature;
}

export interface BuiltInAgentDescriptor {
  id: string;
  name: string;
  description: string;
  icon?: string;
  builtIn: true;
  readOnly: true;
  feature: BuiltInAgentFeature;
}

export interface BuiltInAgentResponse {
  agent: BuiltInAgentDescriptor;
}

export interface AgentTarget {
  id: string;
  name: string;
  icon?: string;
}

export interface AgentDetail {
  config: AgentConfig;
  unknownFields: Record<string, unknown>;
  warnings: string[];
}

export interface AgentListResponse {
  agents: AgentSummary[];
}

export interface AgentDetailResponse {
  agent: AgentDetail;
}

export interface SyncErrorPayload {
  code: string;
  message: string;
  hint?: string;
}

export interface AgentUpdateResponse {
  agent: AgentDetail;
  syncError?: SyncErrorPayload;
}

export interface AgentMeta {
  thinkingLevels: ThinkingLevel[];
  defaultTools: string[];
  builtinTools: string[];
  kinds: AgentKind[];
  runtimes: AgentRuntimeKind[];
  promptModes: PromptMode[];
  defaultModel?: string;
}

export interface CreateAgentInput {
  id: string;
  name?: string;
  description?: string;
  icon?: string;
  model: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  prompt: string;
  promptMode?: PromptMode;
  extensions?: string[];
  skills?: string[];
  kind?: AgentKind;
  runtime?: AgentRuntimeKind;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface CopyAgentInput {
  targetId: string;
  name?: string;
}

export interface ArchiveAgentResponse {
  ok: true;
}

export interface UpdateAgentInput {
  name?: string;
  description?: string;
  icon?: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  prompt?: string;
  promptMode?: PromptMode;
  extensions?: string[];
  skills?: string[];
  kind?: AgentKind;
  runtime?: AgentRuntimeKind;
  inputSchema?: Record<string, unknown> | null;
  outputSchema?: Record<string, unknown> | null;
}

export type ModelListResult =
  | { ok: true; output: string }
  | { ok: false; message: string };

export type WorkspacePreviewType =
  | "html"
  | "markdown"
  | "image"
  | "unsupported";

export type WorkspaceEntry =
  | { name: string; path: string; type: "directory" }
  | {
      name: string;
      path: string;
      type: "file";
      size: number;
      previewType: WorkspacePreviewType;
    };

export interface WorkspaceTreeResponse {
  path: string;
  entries: WorkspaceEntry[];
}

export type WorkspaceFileStatus = "ready" | "unsupported" | "too_large";

export interface WorkspaceFileMetadataResponse {
  path: string;
  name: string;
  size: number;
  previewType: WorkspacePreviewType;
  status: WorkspaceFileStatus;
  previewUrl?: string;
  limitBytes?: number;
  content?: string;
}

export interface PreviewTicketResponse {
  expiresAt: string;
}
