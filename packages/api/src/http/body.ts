import type { Context } from "hono";
import { LimeError } from "@lime/core";

export const MAX_BODY_BYTES = 1_048_576;

function bodyTooLarge(): LimeError {
  return new LimeError("请求体过大。", {
    code: "BODY_TOO_LARGE",
    hint: `请求体不能超过 ${MAX_BODY_BYTES} 字节。`,
  });
}

export async function readJsonBody(
  c: Context,
): Promise<Record<string, unknown>> {
  const contentLength = c.req.header("content-length");
  if (contentLength !== undefined) {
    const declaredLength = Number(contentLength);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      throw bodyTooLarge();
    }
  }

  let text: string;
  try {
    text = await c.req.text();
  } catch (error) {
    throw new LimeError("无法读取请求体。", {
      code: "INVALID_REQUEST_BODY",
      cause: error,
    });
  }

  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    throw bodyTooLarge();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LimeError("请求体不是合法的 JSON。", {
      code: "INVALID_REQUEST_BODY",
      hint: "请检查 JSON 语法。",
    });
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new LimeError("请求体必须是 JSON 对象。", {
      code: "INVALID_REQUEST_BODY",
    });
  }

  return parsed as Record<string, unknown>;
}
