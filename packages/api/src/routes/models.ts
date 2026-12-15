import type { Hono } from "hono";
import { listModels, type CoreContext } from "@lime/core";

export function registerModelRoutes(
  app: Hono,
  ctx: CoreContext,
  env?: NodeJS.ProcessEnv,
): void {
  app.get("/api/models", async (c) => {
    const keyword = c.req.query("keyword") ?? "";
    const result = await listModels(keyword || undefined, {
      cwd: ctx.root,
      ...(env === undefined ? {} : { env }),
    });
    return c.json(result);
  });
}
