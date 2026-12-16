import { onTestFinished } from "vitest";
import { describe, expect, it } from "vitest";
import { LimeError, type ChatService } from "@lime/core";
import { startServer } from "../src/server.js";
import type { RunningServer } from "../src/server.js";

const ctx = { root: "/tmp/lime-server-test", ownerId: "local" };
const TOKEN = "server-test-token";

async function closeQuietly(server: RunningServer | undefined) {
  if (server === undefined) return;
  await server.close().catch(() => {});
}

describe("startServer", () => {
  it("监听随机端口、响应接口并可正常关闭", async () => {
    const running = await startServer({
      ctx,
      token: TOKEN,
      host: "127.0.0.1",
      port: 0,
    });
    onTestFinished(() => closeQuietly(running));

    expect(running.port).toBeGreaterThan(0);

    const base = `http://127.0.0.1:${running.port}`;
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    const unauthorized = await fetch(`${base}/api/auth/verify`);
    expect(unauthorized.status).toBe(401);

    const authorized = await fetch(`${base}/api/auth/verify`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toEqual({ ok: true });

    await running.close();

    await expect(fetch(`${base}/api/health`)).rejects.toThrow();
  });

  it("端口被占用时返回 SERVE_START_FAILED", async () => {
    const first = await startServer({
      ctx,
      token: TOKEN,
      host: "127.0.0.1",
      port: 0,
    });
    onTestFinished(() => closeQuietly(first));

    const error = await startServer({
      ctx,
      token: TOKEN,
      host: "127.0.0.1",
      port: first.port,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LimeError);
    expect((error as LimeError).code).toBe("SERVE_START_FAILED");
    expect((error as LimeError).hint).toContain("端口");
  });

  it("关闭服务时等待对话服务释放活动运行", async () => {
    let closeCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = {
      close: async () => {
        closeCalls += 1;
        await gate;
      },
    } as unknown as ChatService;
    const running = await startServer({
      ctx,
      token: TOKEN,
      host: "127.0.0.1",
      port: 0,
      chatService: service,
    });
    onTestFinished(() => closeQuietly(running));

    let closed = false;
    const closePromise = running.close().then(() => {
      closed = true;
    });
    for (let attempt = 0; attempt < 50 && closeCalls === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(closeCalls).toBe(1);
    expect(closed).toBe(false);

    release();
    await closePromise;
    expect(closed).toBe(true);
  });
});
