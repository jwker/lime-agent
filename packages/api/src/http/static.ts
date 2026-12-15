import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { MiddlewareHandler } from "hono";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function contentTypeFor(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  return CONTENT_TYPES[filePath.slice(dot).toLowerCase()] ?? "application/octet-stream";
}

function buildHint(webDist: string): string {
  return [
    "前端构建产物不存在。",
    `期望位置：${webDist}`,
    "请先在项目根目录运行 pnpm build，或运行 pnpm --filter @lime/web dev 使用 Vite 开发服务器。",
  ].join("\n");
}

function isWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${sep}`);
}

async function readFileIfPresent(filePath: string): Promise<Buffer | undefined> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return undefined;
    return await readFile(filePath);
  } catch {
    return undefined;
  }
}

function responseWithBody(
  method: string,
  body: Buffer | string,
  status: number,
  contentType: string,
): Response {
  const size =
    typeof body === "string" ? Buffer.byteLength(body, "utf8") : body.byteLength;
  const headers = {
    "Content-Type": contentType,
    "Content-Length": String(size),
  };
  if (method === "HEAD") {
    return new Response(null, { status, headers });
  }
  const payload = typeof body === "string" ? body : new Uint8Array(body);
  return new Response(payload, { status, headers });
}

function isAssetLikePath(decodedPath: string): boolean {
  if (decodedPath.startsWith("/assets/")) return true;
  const lastSegment = decodedPath.slice(decodedPath.lastIndexOf("/") + 1);
  return lastSegment.includes(".");
}

export function createStaticMiddleware(webDist: string | undefined): MiddlewareHandler {
  const root = webDist === undefined ? undefined : resolve(webDist);

  return async (c, next) => {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD") {
      await next();
      return;
    }

    const pathname = new URL(c.req.url).pathname;
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      await next();
      return;
    }

    if (root === undefined) {
      return c.text(buildHint("packages/web/dist"), 503);
    }

    const indexPath = resolve(root, "index.html");

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      return c.text("请求路径无效。", 400);
    }
    if (decodedPath.includes("\0")) {
      return c.text("请求路径无效。", 400);
    }

    const target = resolve(root, `.${decodedPath}`);
    if (!isWithin(root, target)) {
      return c.text("请求路径无效。", 400);
    }

    if (target !== root && target !== indexPath) {
      const file = await readFileIfPresent(target);
      if (file !== undefined) {
        return responseWithBody(method, file, 200, contentTypeFor(target));
      }
      if (isAssetLikePath(decodedPath)) {
        const index = await readFileIfPresent(indexPath);
        if (index === undefined) {
          return c.text(buildHint(root), 503);
        }
        return c.text("资源不存在。", 404);
      }
    }

    const index = await readFileIfPresent(indexPath);
    if (index === undefined) {
      return c.text(buildHint(root), 503);
    }

    return responseWithBody(method, index, 200, CONTENT_TYPES[".html"]);
  };
}
