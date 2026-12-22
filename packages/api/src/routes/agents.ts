import type { Hono } from "hono";
import {
  DIRECT_MODEL_AGENT,
  DIRECT_MODEL_AGENT_ID,
  builtInAgentReadOnlyError,
  copyAgent,
  createAgent,
  listAgents,
  loadAgent,
  removeAgent,
  isBuiltInAgentId,
  syncAgent,
  updateAgent,
  type AgentConfig,
  type CoreContext,
  type LoadedAgent,
  type UpdateAgentSyncError,
} from "@lime/core";
import {
  parseCopyAgentBody,
  parseCreateAgentBody,
  parseUpdateAgentBody,
} from "../http/agent-input.js";
import { readJsonBody } from "../http/body.js";
import { redactRoot } from "../http/errors.js";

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

function redactSyncError(
  error: UpdateAgentSyncError,
  root: string,
): UpdateAgentSyncError {
  return {
    code: error.code,
    message: redactRoot(error.message, root),
    ...(error.hint === undefined
      ? {}
      : { hint: redactRoot(error.hint, root) }),
  };
}

export function registerAgentRoutes(app: Hono, ctx: CoreContext): void {
  app.get("/api/agents", async (c) => {
    const agents = await listAgents(ctx);
    return c.json({ agents });
  });

  app.get(`/api/agents/${DIRECT_MODEL_AGENT_ID}`, (c) => {
    return c.json({ agent: DIRECT_MODEL_AGENT });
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

  app.patch("/api/agents/:id", async (c) => {
    const id = c.req.param("id");
    if (isBuiltInAgentId(id)) {
      throw builtInAgentReadOnlyError(id);
    }
    const body = await readJsonBody(c);
    const input = parseUpdateAgentBody(body);
    const result = await updateAgent(ctx, c.req.param("id"), input);
    return c.json({
      agent: toAgentDetail(result.agent),
      ...(result.syncError === undefined
        ? {}
        : { syncError: redactSyncError(result.syncError, ctx.root) }),
    });
  });

  app.post("/api/agents/:id/sync", async (c) => {
    const id = c.req.param("id");
    await syncAgent(ctx, id);
    const loaded = await loadAgent(ctx, id);
    return c.json({ agent: toAgentDetail(loaded) });
  });

  app.post("/api/agents/:id/copy", async (c) => {
    const sourceId = c.req.param("id");
    if (isBuiltInAgentId(sourceId)) {
      throw builtInAgentReadOnlyError(sourceId);
    }
    const body = await readJsonBody(c);
    const input = parseCopyAgentBody(body);
    const config = await copyAgent(
      ctx,
      sourceId,
      input.targetId,
      input.name,
    );
    const loaded = await loadAgent(ctx, config.id);
    return c.json({ agent: toAgentDetail(loaded) }, 201);
  });

  app.delete("/api/agents/:id", async (c) => {
    await removeAgent(ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
}
