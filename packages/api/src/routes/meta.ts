import type { Hono } from "hono";
import {
  AGENT_KINDS,
  AGENT_RUNTIME_KINDS,
  BUILTIN_TOOLS,
  DEFAULT_TOOLS,
  PROMPT_MODES,
  THINKING_LEVELS,
  resolveDefaultModel,
} from "@lime/core";

export interface AgentMeta {
  thinkingLevels: string[];
  defaultTools: string[];
  builtinTools: string[];
  kinds: string[];
  runtimes: string[];
  promptModes: string[];
  defaultModel?: string;
}

export function buildMeta(env: NodeJS.ProcessEnv = process.env): AgentMeta {
  const defaultModel = resolveDefaultModel(env);
  return {
    thinkingLevels: [...THINKING_LEVELS],
    defaultTools: [...DEFAULT_TOOLS],
    builtinTools: [...BUILTIN_TOOLS],
    kinds: [...AGENT_KINDS],
    runtimes: [...AGENT_RUNTIME_KINDS],
    promptModes: [...PROMPT_MODES],
    ...(defaultModel === undefined ? {} : { defaultModel }),
  };
}

export function registerMetaRoutes(app: Hono, env?: NodeJS.ProcessEnv): void {
  app.get("/api/meta", (c) => c.json(buildMeta(env ?? process.env)));
}
