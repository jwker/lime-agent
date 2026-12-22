import { Hono } from "hono";
import type {
  ChatService,
  CoreContext,
  DirectModelRuntime,
} from "@lime/core";
import { authMiddleware } from "./middleware/auth.js";
import { createStaticMiddleware } from "./http/static.js";
import { apiError, handleApiError } from "./http/errors.js";
import { registerAgentRoutes } from "./routes/agents.js";
import { registerChatRoutes, type ChatRouteOptions } from "./routes/chat.js";
import { registerMetaRoutes } from "./routes/meta.js";
import { registerModelRoutes } from "./routes/models.js";
import { registerWorkspaceRoutes } from "./routes/workspace.js";
import { isPreviewResourcePath } from "./preview-ticket.js";

export interface ApiAppOptions {
  ctx: CoreContext;
  token: string;
  webDist?: string;
  env?: NodeJS.ProcessEnv;
  chatDriver?: ChatRouteOptions["driver"];
  chatService?: ChatService;
  directModelRuntime?: DirectModelRuntime;
}

export function createApiApp(options: ApiAppOptions): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Referrer-Policy", "no-referrer");
    if (!isPreviewResourcePath(c.req.path)) {
      c.res.headers.set("X-Frame-Options", "DENY");
    }
  });

  app.use("*", createStaticMiddleware(options.webDist));
  app.use("/api/*", authMiddleware(options.token));

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/auth/verify", (c) => c.json({ ok: true }));
  registerMetaRoutes(app, options.env);
  registerModelRoutes(app, options.ctx, options.env);
  registerAgentRoutes(app, options.ctx);
  registerWorkspaceRoutes(app, options.ctx, options.token);
  registerChatRoutes(app, options.ctx, {
    ...(options.chatDriver === undefined ? {} : { driver: options.chatDriver }),
    ...(options.chatService === undefined
      ? {}
      : { service: options.chatService }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.directModelRuntime === undefined
      ? {}
      : { directModelRuntime: options.directModelRuntime }),
  });

  app.all("/api", (c) => apiError(c, 404, "NOT_FOUND", "接口不存在。"));
  app.all("/api/*", (c) => apiError(c, 404, "NOT_FOUND", "接口不存在。"));

  app.notFound((c) => c.text("页面不存在。", 404));

  app.onError((error, c) => handleApiError(error, c, options.ctx.root));

  return app;
}
