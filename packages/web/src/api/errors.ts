import { ApiError } from "./client.js";

export interface ErrorDescription {
  message: string;
  hint?: string;
}

export function describeError(
  caught: unknown,
  fallback = "加载失败，请重试。",
): ErrorDescription {
  if (caught instanceof ApiError) {
    return {
      message: caught.message,
      ...(caught.hint !== undefined ? { hint: caught.hint } : {}),
    };
  }
  if (caught instanceof Error) {
    return { message: caught.message };
  }
  return { message: fallback };
}
