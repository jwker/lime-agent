import type { Hono } from "hono";
import {
  createAgent,
  listAgents,
  loadAgent,
  type AgentConfig,
  type CoreContext,
  type LoadedAgent,
} from "@lime/core";
import { parseCreateAgentBody } from "../http/agent-input.js";
import { readJsonBody } from "../http/body.js";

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

  app.post("/api/agents", async (c) => {
    const body = await readJsonBody(c);
    const input = parseCreateAgentBody(body);
    const created = await createAgent(ctx, input);
    const loaded = await loadAgent(ctx, created.id);
    return c.json({ agent: toAgentDetail(loaded) }, 201);
  });
  app.get("/api/agents/:id", async (c) => {
    const loaded = await loadAgent(ctx, c.req.param("id"));
    return c.json({ agent: toAgentDetail(loaded) });
  });
}
