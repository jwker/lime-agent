import { clearToken, getToken } from "../composables/useToken.js";
import type { ChatEvent } from "./chat-types.js";

export const UNAUTHORIZED_EVENT = "lime:unauthorized";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint?: string;
  readonly phase?: "request" | "stream";

  constructor(
    status: number,
    code: string,
    message: string,
    hint?: string,
    phase?: "request" | "stream",
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.phase = phase;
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

function networkError(): ApiError {
  return new ApiError(
    0,
    "NETWORK_ERROR",
    "无法连接服务器，请确认 lime serve 正在运行。",
    undefined,
    "request",
  );
}

function buildHeaders(
  initHeaders: HeadersInit | undefined,
  token: string | null | undefined,
  defaultJson: boolean,
): Headers {
  const headers = new Headers(initHeaders);
  if (token !== null && token !== undefined && token.trim().length > 0) {
    headers.set("Authorization", `Bearer ${token.trim()}`);
  }
  if (defaultJson && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

async function throwForErrorResponse(
  response: Response,
  clearTokenOnUnauthorized = true,
): Promise<void> {
  if (response.status === 401) {
    const payload = await readErrorPayload(response);
    if (clearTokenOnUnauthorized) {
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
  const token = options.token !== undefined ? options.token : getToken();
  const headers = buildHeaders(
    init.headers,
    token,
    init.body !== undefined && init.body !== null,
  );

  let response: Response;
  try {
    response = await fetch(path, { method: "GET", ...init, headers });
  } catch {
    throw networkError();
  }

  await throwForErrorResponse(
    response,
    options.clearTokenOnUnauthorized !== false,
  );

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

export interface StreamChatMessageInput {
  agentId: string;
  sessionId?: string;
  message: string;
  model?: string;
  parentSessionId?: string;
  sessionName?: string;
  onEvent: (event: ChatEvent) => void;
  token?: string | null;
  signal?: AbortSignal;
}

export interface StreamChatMessageResult {
  sawTurnEnd: boolean;
}

export async function streamChatMessage(
  input: StreamChatMessageInput,
): Promise<StreamChatMessageResult> {
  const token = input.token !== undefined ? input.token : getToken();
  const headers = buildHeaders(undefined, token, true);

  let response: Response;
  try {
    response = await fetch(
      `/api/agents/${encodeURIComponent(input.agentId)}/chat/messages`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...(input.sessionId === undefined
            ? {}
            : { sessionId: input.sessionId }),
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.parentSessionId === undefined
            ? {}
            : { parentSessionId: input.parentSessionId }),
          ...(input.sessionName === undefined
            ? {}
            : { sessionName: input.sessionName }),
          message: input.message,
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
    );
  } catch {
    throw networkError();
  }

  await throwForErrorResponse(response);

  if (response.body === null) {
    throw new ApiError(
      response.status,
      "INVALID_RESPONSE",
      "服务器响应格式错误。",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let sawTurnEnd = false;

  const emit = (events: ChatEvent[]): void => {
    for (const event of events) {
      input.onEvent(event);
      if (event.type === "turn_end") {
        sawTurnEnd = true;
        return;
      }
    }
  };

  try {
    while (!sawTurnEnd) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch {
        throw new ApiError(
          0,
          "NETWORK_ERROR",
          "事件流连接中断。",
          undefined,
          "stream",
        );
      }
      if (result.done) {
        emit(parser.pushText(decoder.decode()));
        if (!sawTurnEnd) {
          emit(parser.finish());
        }
        break;
      }
      const text = decoder.decode(result.value, { stream: true });
      emit(parser.pushText(text));
      if (sawTurnEnd) {
        try {
          await reader.cancel();
        } catch {
          // 服务端可能已经结束响应流。
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 流已取消或释放。
    }
  }
  return { sawTurnEnd };
}

export class SseParser {
  private buffer = "";
  private eventType: string | undefined;
  private dataLines: string[] = [];

  pushText(text: string): ChatEvent[] {
    this.buffer += text;
    const events: ChatEvent[] = [];
    for (;;) {
      let delimiterIndex = -1;
      for (let index = 0; index < this.buffer.length; index += 1) {
        const char = this.buffer[index];
        if (char !== "\n" && char !== "\r") continue;
        if (char === "\r" && index === this.buffer.length - 1) {
          delimiterIndex = -2;
          break;
        }
        delimiterIndex = index;
        break;
      }
      if (delimiterIndex === -1 || delimiterIndex === -2) break;
      const char = this.buffer[delimiterIndex];
      const consume =
        char === "\r" && this.buffer[delimiterIndex + 1] === "\n"
          ? delimiterIndex + 2
          : delimiterIndex + 1;
      const line = this.buffer.slice(0, delimiterIndex);
      this.buffer = this.buffer.slice(consume);
      events.push(...this.processLine(line));
    }
    return events;
  }

  finish(): ChatEvent[] {
    const events: ChatEvent[] = [];
    if (this.buffer.length > 0) {
      const line =
        this.buffer.endsWith("\r")
          ? this.buffer.slice(0, -1)
          : this.buffer;
      this.buffer = "";
      events.push(...this.processLine(line));
    }
    events.push(...this.dispatch());
    return events;
  }

  private processLine(line: string): ChatEvent[] {
    if (line.length === 0) {
      return this.dispatch();
    }
    if (line.startsWith(":")) {
      return [];
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    if (field === "event") {
      this.eventType = value;
    } else if (field === "data") {
      this.dataLines.push(value);
    }
    return [];
  }

  private dispatch(): ChatEvent[] {
    const eventType = this.eventType;
    const dataLines = this.dataLines;
    this.eventType = undefined;
    this.dataLines = [];
    if (dataLines.length === 0) {
      return [];
    }
    const data = dataLines.join("\n");
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      throw invalidStreamError();
    }
    if (!isChatEvent(parsed)) {
      throw invalidStreamError();
    }
    if (eventType !== undefined && parsed.type !== eventType) {
      throw invalidStreamError();
    }
    return [parsed];
  }
}

function invalidStreamError(): ApiError {
  return new ApiError(200, "INVALID_RESPONSE", "服务器响应格式错误。");
}

function isChatEvent(value: unknown): value is ChatEvent {
  if (!isPlainObject(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "turn_start":
      return (
        typeof value.runId === "string" &&
        typeof value.sessionId === "string" &&
        isPlainObject(value.userItem)
      );
    case "item_start":
    case "item_end":
      return isPlainObject(value.item);
    case "item_delta":
      return (
        typeof value.itemId === "string" && typeof value.delta === "string"
      );
    case "error":
      return isPlainObject(value.item);
    case "turn_end":
      return (
        typeof value.runId === "string" &&
        (value.status === "completed" ||
          value.status === "cancelled" ||
          value.status === "failed")
      );
    default:
      return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
