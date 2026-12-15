import { clearToken, getToken } from "../composables/useToken.js";

export const UNAUTHORIZED_EVENT = "lime:unauthorized";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint?: string;

  constructor(status: number, code: string, message: string, hint?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

interface ErrorPayload {
  code?: string;
  message?: string;
  hint?: string;
}

async function readErrorPayload(response: Response): Promise<ErrorPayload> {
  try {
    const data = (await response.json()) as {
      error?: { code?: unknown; message?: unknown; hint?: unknown };
    };
    const error = data?.error;
    if (error === undefined || error === null) return {};
    return {
      ...(typeof error.code === "string" ? { code: error.code } : {}),
      ...(typeof error.message === "string" ? { message: error.message } : {}),
      ...(typeof error.hint === "string" ? { hint: error.hint } : {}),
    };
  } catch {
    return {};
  }
}

function notifyUnauthorized(): void {
  clearToken();
  if (typeof window !== "undefined" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }
}

export interface ApiRequestOptions {
  token?: string | null;
  clearTokenOnUnauthorized?: boolean;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  options: ApiRequestOptions = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  const token = options.token !== undefined ? options.token : getToken();
  if (token !== null && token.trim().length > 0) {
    headers.set("Authorization", `Bearer ${token.trim()}`);
  }
  if (init.body !== undefined && init.body !== null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, { method: "GET", ...init, headers });
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "无法连接服务器，请确认 lime serve 正在运行。",
    );
  }

  if (response.status === 401) {
    const payload = await readErrorPayload(response);
    if (options.clearTokenOnUnauthorized !== false) {
      notifyUnauthorized();
    }
    throw new ApiError(
      401,
      payload.code ?? "UNAUTHORIZED",
      payload.message ?? "访问令牌无效或缺失。",
      payload.hint,
    );
  }

  if (!response.ok) {
    const payload = await readErrorPayload(response);
    throw new ApiError(
      response.status,
      payload.code ?? "HTTP_ERROR",
      payload.message ?? `请求失败（${response.status}）。`,
      payload.hint,
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ApiError(response.status, "INVALID_RESPONSE", "服务器响应格式错误。");
  }
  if (text.trim().length === 0) {
    return undefined as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(response.status, "INVALID_RESPONSE", "服务器响应格式错误。");
  }
}

export async function verifyServerToken(
  candidate: string,
): Promise<{ ok: boolean }> {
  return await apiRequest<{ ok: boolean }>(
    "/api/auth/verify",
    {},
    { token: candidate, clearTokenOnUnauthorized: false },
  );
}
