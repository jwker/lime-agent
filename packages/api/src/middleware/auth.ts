import type { MiddlewareHandler } from "hono";
import { timingSafeTokenEqual } from "../token.js";
import { apiError } from "../http/errors.js";
import { isPreviewResourcePath } from "../preview-ticket.js";

const UNAUTHORIZED_MESSAGE = "访问令牌无效或缺失。";

function isPublicApiRequest(method: string, path: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return path === "/api/health" || isPreviewResourcePath(path);
}

function extractBearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const value = match?.[1]?.trim();
  return value !== undefined && value.length > 0 ? value : undefined;
}

export function authMiddleware(token: string): MiddlewareHandler {
  return async (c, next) => {
    if (!isPublicApiRequest(c.req.method, c.req.path)) {
      const provided = extractBearerToken(c.req.header("authorization"));
      if (provided === undefined || !timingSafeTokenEqual(provided, token)) {
        c.header("WWW-Authenticate", "Bearer");
        return apiError(c, 401, "UNAUTHORIZED", UNAUTHORIZED_MESSAGE);
      }
    }
    await next();
  };
}
