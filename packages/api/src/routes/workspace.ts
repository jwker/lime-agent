import type { Hono } from "hono";
import { LimeError, loadAgent, type CoreContext } from "@lime/core";
import {
  buildPreviewCookie,
  issuePreviewTicket,
  readPreviewTicketCookie,
  verifyPreviewTicket,
} from "../preview-ticket.js";
import {
  getWorkspaceFileMetadata,
  listWorkspaceDirectory,
  PREVIEW_CONTENT_SECURITY_POLICY,
  readWorkspacePreviewFile,
  workspacePreviewRelativePath,
} from "../workspace.js";

function previewTicketError(reason: "invalid" | "mismatch"): LimeError {
  if (reason === "mismatch") {
    return new LimeError("预览票据与当前 Agent 不匹配。", {
      code: "PREVIEW_TICKET_FORBIDDEN",
      hint: "重新进入文件预览页后再试。",
    });
  }
  return new LimeError("预览票据无效或已过期。", {
    code: "PREVIEW_TICKET_INVALID",
    hint: "刷新文件预览页后重试。",
  });
}

export function registerWorkspaceRoutes(
  app: Hono,
  ctx: CoreContext,
  token: string,
): void {
  app.get("/api/agents/:id/workspace/tree", async (c) => {
    const listing = await listWorkspaceDirectory(
      ctx,
      c.req.param("id"),
      c.req.query("path") ?? "",
    );
    return c.json(listing);
  });

  app.get("/api/agents/:id/workspace/file", async (c) => {
    const metadata = await getWorkspaceFileMetadata(
      ctx,
      c.req.param("id"),
      c.req.query("path") ?? "",
    );
    return c.json(metadata);
  });

  app.post("/api/agents/:id/workspace/preview-ticket", async (c) => {
    const agentId = c.req.param("id");
    await loadAgent(ctx, agentId);
    const { ticket, expiresAt } = issuePreviewTicket(token, agentId);
    c.header("Set-Cookie", buildPreviewCookie(ticket, agentId));
    return c.json({ expiresAt: new Date(expiresAt).toISOString() });
  });

  app.get("/api/agents/:id/workspace/preview/*", async (c) => {
    const agentId = c.req.param("id");
    const ticket = readPreviewTicketCookie(c.req.header("cookie"));
    if (ticket === undefined) {
      throw previewTicketError("invalid");
    }
    const verification = verifyPreviewTicket(token, ticket, agentId);
    if (!verification.ok) {
      throw previewTicketError(verification.reason);
    }

    const file = await readWorkspacePreviewFile(
      ctx,
      agentId,
      workspacePreviewRelativePath(c.req.url),
    );
    const contentSecurityPolicy =
      file.contentType === "image/svg+xml"
        ? "sandbox"
        : PREVIEW_CONTENT_SECURITY_POLICY;
    return new Response(new Uint8Array(file.body), {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.size),
        "Content-Security-Policy": contentSecurityPolicy,
        "Cache-Control": "no-store",
      },
    });
  });
}
