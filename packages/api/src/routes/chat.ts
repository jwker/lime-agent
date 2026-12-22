import type { Hono } from "hono";
import {
  ChatService,
  DirectModelDriver,
  LimeError,
  isDirectModelAgentId,
  listAllChatSessions,
  listChatSessions,
  PiSdkDriver,
  readChatHistory,
  renameChatSession,
  type ChatDriver,
  type ChatEvent,
  type ChatTurn,
  type CoreContext,
  type DirectModelRuntime,
} from "@lime/core";
import { readJsonBody } from "../http/body.js";

export interface ChatRouteOptions {
  driver?: ChatDriver;
  service?: ChatService;
  env?: NodeJS.ProcessEnv;
  directModelRuntime?: DirectModelRuntime;
}

export function registerChatRoutes(
  app: Hono,
  ctx: CoreContext,
  options: ChatRouteOptions = {},
): void {
  const service =
    options.service ??
    new ChatService({
      ctx,
      driver: options.driver ?? new PiSdkDriver(),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.directModelRuntime === undefined
        ? {}
        : { directModelRuntime: options.directModelRuntime }),
    });
  const driver = options.driver ?? service.chatDriver;
  const directDriver = new DirectModelDriver();

  const isRunning = (agentId: string, sessionId: string): boolean =>
    service.isRunning(agentId, sessionId);

  app.get("/api/chat/sessions", async (c) => {
    const sessions = await listAllChatSessions(ctx, { isRunning });
    return c.json({ sessions });
  });

  app.get("/api/agents/:id/chat/sessions", async (c) => {
    const sessions = await listChatSessions(ctx, c.req.param("id"), {
      isRunning,
    });
    return c.json({ sessions });
  });

  app.get("/api/agents/direct-model/chat/defaults", async (c) => {
    const defaults = await service.getDirectModelDefaults();
    return c.json(defaults);
  });

  app.put(
    "/api/agents/direct-model/chat/sessions/:sessionId/model",
    async (c) => {
      const body = await readJsonBody(c);
      const model = parseUpdateModelBody(body);
      const result = await service.updateDirectSessionModel(
        c.req.param("sessionId"),
        model,
      );
      return c.json(result);
    },
  );

  app.get("/api/agents/:id/chat/sessions/:sessionId/messages", async (c) => {
    const limit = parseHistoryLimit(c.req.query("limit"));
    const before = c.req.query("before");
    const agentId = c.req.param("id");
    const sessionId = c.req.param("sessionId");
    const result = await readChatHistory({
      ctx,
      agentId,
      sessionId,
      driver: isDirectModelAgentId(agentId) ? directDriver : driver,
      isRunning,
      ...(before === undefined ? {} : { before }),
      ...(limit === undefined ? {} : { limit }),
    });
    const payload: Record<string, unknown> = {
      items: result.items,
      ...(result.nextCursor === undefined
        ? {}
        : { nextCursor: result.nextCursor }),
      running: result.running,
    };
    if (isDirectModelAgentId(agentId)) {
      const modelState = await service.getDirectSessionModelState(sessionId);
      if (modelState.model !== undefined) {
        payload.model = modelState.model;
      }
      payload.modelAvailable = modelState.modelAvailable;
    }
    return c.json(payload);
  });

  app.patch("/api/agents/:id/chat/sessions/:sessionId", async (c) => {
    const body = await readJsonBody(c);
    const name = parseRenameSessionBody(body);
    const session = await renameChatSession({
      ctx,
      agentId: c.req.param("id"),
      sessionId: c.req.param("sessionId"),
      name,
      isRunning,
    });
    return c.json({ session });
  });

  app.post(
    "/api/agents/:id/chat/sessions/:sessionId/cancel",
    async (c) => {
      const cancelled = await service.cancelTurn(
        c.req.param("id"),
        c.req.param("sessionId"),
      );
      return c.json({ cancelled });
    },
  );

  app.post("/api/agents/:id/chat/messages", async (c) => {
    const body = await readJsonBody(c);
    const agentId = c.req.param("id");
    const allowModel = isDirectModelAgentId(agentId);
    const input = parseSendMessageBody(body, allowModel);
    const turn = await service.startTurn({
      agentId,
      ...(input.sessionId === undefined
        ? {}
        : { sessionId: input.sessionId }),
      ...(input.model === undefined ? {} : { model: input.model }),
      message: input.message,
    });
    const stream = createEventStream(turn, c.req.raw.signal);
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      },
    });
  });
}

interface SendMessageBody {
  sessionId?: string;
  message: string;
  model?: string;
}

const RENAME_BODY_HINT = "请求体应为 {\"name\": string | null}。";
const UPDATE_MODEL_HINT = "请求体应为 {\"model\": string}。";

function parseSendMessageBody(
  body: Record<string, unknown>,
  allowModel: boolean,
): SendMessageBody {
  const hint = allowModel
    ? '请求体应为 {"message": string, "sessionId"?: string, "model"?: string}。'
    : '请求体应为 {"sessionId"?: string, "message": string}。';
  for (const key of Object.keys(body)) {
    const allowed =
      key === "sessionId" ||
      key === "message" ||
      (allowModel && key === "model");
    if (!allowed) {
      throw invalidRequestBody(`请求体包含未知字段：${key}。`, hint);
    }
  }
  if (typeof body.message !== "string") {
    throw invalidRequestBody("message 必须是字符串。", hint);
  }
  if (body.sessionId !== undefined && typeof body.sessionId !== "string") {
    throw invalidRequestBody("sessionId 必须是字符串。", hint);
  }
  if (body.model !== undefined && typeof body.model !== "string") {
    throw invalidRequestBody("model 必须是字符串。", hint);
  }
  return {
    ...(body.sessionId === undefined
      ? {}
      : { sessionId: body.sessionId as string }),
    ...(body.model === undefined ? {} : { model: body.model as string }),
    message: body.message,
  };
}

function parseUpdateModelBody(body: Record<string, unknown>): string {
  for (const key of Object.keys(body)) {
    if (key !== "model") {
      throw invalidRequestBody(
        `请求体包含未知字段：${key}。`,
        UPDATE_MODEL_HINT,
      );
    }
  }
  if (typeof body.model !== "string") {
    throw invalidRequestBody("model 必须是字符串。", UPDATE_MODEL_HINT);
  }
  return body.model;
}

function createEventStream(
  turn: ChatTurn,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  let removeAbortListener: (() => void) | undefined;

  const stop = (): void => {
    if (closed) return;
    closed = true;
    const current = unsubscribe;
    unsubscribe = undefined;
    current?.();
    removeAbortListener?.();
    removeAbortListener = undefined;
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const closeStream = (): void => {
        try {
          controller.close();
        } catch {
          // 流已经关闭或取消。
        }
      };

      const onAbort = (): void => {
        if (closed) return;
        stop();
        closeStream();
      };
      if (signal !== undefined) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        removeAbortListener = () => {
          signal.removeEventListener("abort", onAbort);
        };
      }

      unsubscribe = turn.subscribe((event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatSseEvent(event)));
        } catch {
          stop();
          return;
        }
        if (event.type === "turn_end") {
          stop();
          closeStream();
        }
      });
      if (closed) {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    },
    cancel() {
      stop();
    },
  });
}

function formatSseEvent(event: ChatEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function parseRenameSessionBody(body: Record<string, unknown>): string | null {
  for (const key of Object.keys(body)) {
    if (key !== "name") {
      throw invalidRequestBody(
        `请求体包含未知字段：${key}。`,
        RENAME_BODY_HINT,
      );
    }
  }
  if (!Object.prototype.hasOwnProperty.call(body, "name")) {
    throw invalidRequestBody("缺少 name 字段。", RENAME_BODY_HINT);
  }
  const name = body.name;
  if (name !== null && typeof name !== "string") {
    throw invalidRequestBody("name 必须是字符串或 null。", RENAME_BODY_HINT);
  }
  return name;
}

function invalidRequestBody(
  message: string,
  hint = "请求体应为 {\"sessionId\"?: string, \"message\": string}。",
): LimeError {
  return new LimeError(message, {
    code: "INVALID_REQUEST_BODY",
    hint,
  });
}

function parseHistoryLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw invalidHistoryLimit();
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalidHistoryLimit();
  }
  return value;
}

function invalidHistoryLimit(): LimeError {
  return new LimeError("历史条数限制非法。", {
    code: "INVALID_HISTORY_LIMIT",
    hint: "limit 必须是大于等于 1 的整数。",
  });
}

