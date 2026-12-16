import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  SseParser,
  UNAUTHORIZED_EVENT,
  streamChatMessage,
} from "../src/api/client.js";
import type { ChatEvent } from "../src/api/chat-types.js";

const encoder = new TextEncoder();

const events: ChatEvent[] = [
  {
    type: "turn_start",
    runId: "r1",
    sessionId: "s1",
    userItem: {
      type: "user_message",
      id: "r1:user",
      text: "你好",
      createdAt: "2026-12-16T00:00:00.000Z",
    },
  },
  {
    type: "item_start",
    item: { type: "assistant_message", id: "a1", text: "" },
  },
  { type: "item_delta", itemId: "a1", delta: "你" },
  { type: "item_delta", itemId: "a1", delta: "好" },
  {
    type: "item_end",
    item: { type: "assistant_message", id: "a1", text: "你好！" },
  },
  { type: "turn_end", runId: "r1", status: "completed" },
];

function sse(event: ChatEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

describe("SseParser", () => {
  it("处理任意分块、同块多事件、注释行、CRLF 和结尾无空行", () => {
    const all = events.map(sse).join("");
    for (let split = 1; split < all.length; split += 1) {
      const parser = new SseParser();
      const parsed = [
        ...parser.pushText(all.slice(0, split)),
        ...parser.pushText(all.slice(split)),
        ...parser.finish(),
      ];
      expect(parsed).toEqual(events);
    }

    const parser = new SseParser();
    const withComments =
      ": keep-alive\r\n\r\n" +
      sse(events[0]).replace(/\n/g, "\r\n") +
      ": another\n" +
      events
        .slice(1, 5)
        .map(sse)
        .join("") +
      `event: ${events[5]!.type}\ndata: ${JSON.stringify(events[5])}`;
    const parsed = [
      ...parser.pushText(withComments.slice(0, 17)),
      ...parser.pushText(withComments.slice(17)),
      ...parser.finish(),
    ];
    expect(parsed).toEqual(events);
  });

  it("逐字符输入也能还原事件", () => {
    const parser = new SseParser();
    const parsed: ChatEvent[] = [];
    const all = events.map(sse).join("");
    for (const char of all) {
      parsed.push(...parser.pushText(char));
    }
    parsed.push(...parser.finish());
    expect(parsed).toEqual(events);
  });

  it("非法 JSON 或事件类型不匹配抛出 INVALID_RESPONSE", () => {
    const parser = new SseParser();
    expect(() =>
      parser.pushText("event: turn_end\ndata: not-json\n\n"),
    ).toThrowError(ApiError);
    expect(() =>
      parser.pushText('event: turn_end\ndata: {"type":"item_delta"}\n\n'),
    ).toThrowError(ApiError);
  });
});

describe("streamChatMessage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("lime.token", "stream-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("按字节任意分块读取 UTF-8 SSE，并发送 Bearer 请求体", async () => {
    const payload = events.map(sse).join("");
    const bytes = encoder.encode(payload);
    const chunks: Uint8Array[] = [];
    for (let index = 0; index < bytes.length; index += 1) {
      chunks.push(bytes.slice(index, index + 1));
    }
    const fetchMock = vi.fn(async () => new Response(streamOf(chunks), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const received: ChatEvent[] = [];

    await streamChatMessage({
      agentId: "demo",
      sessionId: "s1",
      message: "你好",
      onEvent: (event) => received.push(event),
    });

    expect(received).toEqual(events);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/agents/demo/chat/messages");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer stream-token");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({
      sessionId: "s1",
      message: "你好",
    });
  });

  it("新会话请求体省略 sessionId，EOF 无结尾空行也可解析", async () => {
    const fetchMock = vi.fn(async () => {
      const body =
        ": ping\n\n" +
        `event: ${events[5]!.type}\ndata: ${JSON.stringify(events[5])}`;
      return new Response(streamOf([encoder.encode(body)]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const received: ChatEvent[] = [];

    await streamChatMessage({
      agentId: "demo",
      message: "第一条",
      onEvent: (event) => received.push(event),
    });

    expect(received).toEqual([events[5]]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ message: "第一条" });
  });

  it("401 清除令牌、派发未授权事件并抛出 ApiError", async () => {
    window.localStorage.setItem("lime.token", "expired");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "访问令牌无效或缺失。" } },
          401,
        ),
      ),
    );
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);

    const error = await streamChatMessage({
      agentId: "demo",
      message: "你好",
      onEvent: () => {},
    }).catch((caught: unknown) => caught);
    window.removeEventListener(UNAUTHORIZED_EVENT, listener);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      message: "访问令牌无效或缺失。",
    });
    expect(window.localStorage.getItem("lime.token")).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("普通 JSON 错误转换为 ApiError 并保留状态与错误信息", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "SESSION_BUSY",
              message: "当前会话已有运行中的回合。",
              hint: "等待结束。",
            },
          },
          409,
        ),
      ),
    );

    await expect(
      streamChatMessage({ agentId: "demo", message: "你好", onEvent: () => {} }),
    ).rejects.toMatchObject({
      status: 409,
      code: "SESSION_BUSY",
      message: "当前会话已有运行中的回合。",
      hint: "等待结束。",
    });
  });

  it("网络连接失败与流中断转换为 NETWORK_ERROR", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await expect(
      streamChatMessage({ agentId: "demo", message: "你好", onEvent: () => {} }),
    ).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(encoder.encode(sse(events[0]!)));
              return;
            }
            controller.error(new Error("reset"));
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );
    const received: ChatEvent[] = [];
    await expect(
      streamChatMessage({
        agentId: "demo",
        message: "你好",
        onEvent: (event) => received.push(event),
      }),
    ).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect(received).toEqual([events[0]]);
  });
});
