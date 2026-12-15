import type { Hono } from "hono";
import {
  listAgents,
  loadAgent,
  type AgentConfig,
  type CoreContext,
  type LoadedAgent,
} from "@lime/core";

export interface AgentDetail {
  config: AgentConfig;
  unknownFields: Record<string, unknown>;
  warnings: string[];
}

export function toAgentDetail(loaded: LoadedAgent): AgentDetail {
  return {
    config: loaded.config,
    unknownFields: loaded.unknownFields,
    warnings: loaded.warnings,
  };
}

export function registerAgentRoutes(app: Hono, ctx: CoreContext): void {
  app.get("/api/agents", async (c) => {
    const agents = await listAgents(ctx);
    return c.json({ agents });
  });

  app.get("/api/agents/:id", async (c) => {
    const loaded = await loadAgent(ctx, c.req.param("id"));
    return c.json({ agent: toAgentDetail(loaded) });
  });
}
