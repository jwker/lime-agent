import type { AgentKind, AgentRuntimeKind, PromptMode } from "../config.js";

export type ProjectTrust = "approve" | "ignore";

export interface RunOptions {
  workingDirectory?: string;
  projectTrust?: ProjectTrust;
}

export interface OpenSessionOptions extends RunOptions {}

export interface InvokeOptions extends RunOptions {
  caller?: Invocation["caller"];
  sessionId?: string;
  runId?: string;
}

export interface AgentSpec {
  id: string;
  kind: AgentKind;
  description: string;
  inputSchema?: object;
  outputSchema?: object;
  runtime: AgentRuntimeKind;
  model: string;
  thinking: string;
  tools: string[];
  prompt: string;
  promptMode: PromptMode;
  extensions: string[];
  skills: string[];
}

export interface Invocation {
  agentId: string;
  input: unknown;
  caller: {
    type: "user" | "agent" | "schedule" | "workflow" | "ui" | "api";
    id: string;
  };
  sessionId?: string;
  runId: string;
  workingDirectory?: string;
  projectTrust?: ProjectTrust;
}

export interface InvocationResult {
  runId: string;
  status: "ok" | "error";
  /** 子进程 stdout。 */
  output: unknown;
  /** 子进程 stderr，由调用方决定是否回显或写入日志。 */
  stderr?: string;
  /** 子进程退出码；被信号终止时为 1。 */
  exitCode: number;
  sessionId?: string;
  logs?: string;
  usage?: unknown;
}

export interface OpenSessionResult {
  exitCode: number;
  sessionId: string;
}

export interface AgentRuntime {
  invoke(spec: AgentSpec, invocation: Invocation): Promise<InvocationResult>;
  open?(
    spec: AgentSpec,
    sessionId: string,
    options?: OpenSessionOptions,
  ): Promise<OpenSessionResult>;
}
