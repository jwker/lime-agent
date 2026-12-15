import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiRequest,
  verifyServerToken,
} from "../src/api/client.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("apiRequest", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("自动注入 Bearer 令牌", async () => {
    window.localStorage.setItem("lime.token", "secret-token");
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await apiRequest<{ ok: boolean }>("/api/auth/verify");

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe("/api/auth/verify");
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer secret-token",
    );
    expect(new Headers(init.headers).get("content-type")).toBeNull();
  });

  it("有请求体时补充 JSON Content-Type 并保留调用方请求头", async () => {
    window.localStorage.setItem("lime.token", "secret-token");
    const fetchMock = vi.fn(async () =>
      jsonResponse({ id: "demo" }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "demo" }),
      headers: { "X-Trace": "trace-1" },
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer secret-token");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-trace")).toBe("trace-1");
  });

  it("收到 401 时清除本地令牌并抛出 ApiError", async () => {
    window.localStorage.setItem("lime.token", "expired-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "访问令牌无效或缺失。",
            },
          },
          401,
        ),
      ),
    );

    const error = await apiRequest("/api/auth/verify").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      message: "访问令牌无效或缺失。",
    });
    expect(window.localStorage.getItem("lime.token")).toBeNull();
  });

  it("401 响应无法解析时也清除令牌并使用默认错误信息", async () => {
    window.localStorage.setItem("lime.token", "expired-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unauthorized", { status: 401 })),
    );

    const error = await apiRequest("/api/auth/verify").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      message: "访问令牌无效或缺失。",
    });
    expect(window.localStorage.getItem("lime.token")).toBeNull();
  });

  it("登录验证使用候选令牌且失败时保留已有令牌", async () => {
    window.localStorage.setItem("lime.token", "old-token");
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          error: { code: "UNAUTHORIZED", message: "访问令牌无效或缺失。" },
        },
        401,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyServerToken("bad-token")).rejects.toMatchObject({
      status: 401,
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer bad-token",
    );
    expect(window.localStorage.getItem("lime.token")).toBe("old-token");
  });

  it("解析服务端错误结构和提示信息", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "INVALID_REQUEST_BODY",
              message: "请求体无效。",
              hint: "请检查字段类型。",
            },
          },
          400,
        ),
      ),
    );

    const error = await apiRequest("/api/agents", { method: "POST" }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "INVALID_REQUEST_BODY",
      message: "请求体无效。",
      hint: "请检查字段类型。",
    });
  });

  it("网络错误转换为中文可读错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );

    const error = await apiRequest("/api/health").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect((error as ApiError).message).toContain("无法连接服务器");
  });

  it("成功响应不是合法 JSON 时转换为可读错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not-json", { status: 200 })),
    );

    const error = await apiRequest("/api/agents").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 200, code: "INVALID_RESPONSE" });
    expect((error as ApiError).message).toContain("响应格式");
  });
});
