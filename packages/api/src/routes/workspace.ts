import type { Hono } from "hono";
import type { CoreContext } from "@lime/core";
import { listWorkspaceDirectory } from "../workspace.js";

export function registerWorkspaceRoutes(app: Hono, ctx: CoreContext): void {
  app.get("/api/agents/:id/workspace/tree", async (c) => {
    const listing = await listWorkspaceDirectory(
      ctx,
      c.req.param("id"),
      c.req.query("path") ?? "",
    );
    return c.json(listing);
  });
}
