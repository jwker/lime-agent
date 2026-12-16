import type { Hono } from "hono";
import {
  LimeError,
  listChatSessions,
  readChatHistory,
  PiSdkDriver,
  type ChatDriver,
  type CoreContext,
} from "@lime/core";

export interface ChatRouteOptions {
  driver?: ChatDriver;
}

export function registerChatRoutes(
  app: Hono,
  ctx: CoreContext,
  options: ChatRouteOptions = {},
): void {
  const driver = options.driver ?? new PiSdkDriver();

  app.get("/api/agents/:id/chat/sessions", async (c) => {
    const sessions = await listChatSessions(ctx, c.req.param("id"));
    return c.json({ sessions });
  });

  app.get("/api/agents/:id/chat/sessions/:sessionId/messages", async (c) => {
    const limit = parseHistoryLimit(c.req.query("limit"));
    const before = c.req.query("before");
    const result = await readChatHistory({
      ctx,
      agentId: c.req.param("id"),
      sessionId: c.req.param("sessionId"),
      driver,
      ...(before === undefined ? {} : { before }),
      ...(limit === undefined ? {} : { limit }),
    });
    return c.json({
      items: result.items,
      ...(result.nextCursor === undefined
        ? {}
        : { nextCursor: result.nextCursor }),
      running: result.running,
    });
  });
}

function parseHistoryLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw invalidHistoryLimit();
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalidHistoryLimit();
  }
  return value;
}

function invalidHistoryLimit(): LimeError {
  return new LimeError("历史条数限制非法。", {
    code: "INVALID_HISTORY_LIMIT",
    hint: "limit 必须是大于等于 1 的整数。",
  });
}
