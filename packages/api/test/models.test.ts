import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import type { CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "models-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-models-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

async function writeFakePi(root: string, body: string): Promise<string> {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const path = join(bin, "pi");
  await writeFile(path, `#!/bin/sh\n${body}\n`, "utf8");
  await chmod(path, 0o755);
  return bin;
}

function fakeEnv(
  bin: string,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  return { PATH: bin, ...extra };
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

describe("GET /api/models", () => {
  it("需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/models");

    expect(response.status).toBe(401);
  });

  it("返回原始输出、传递 keyword，并使用数据根目录作为工作目录", async () => {
    const ctx = await tempContext();
    const physicalRoot = await realpath(ctx.root);
    const bin = await writeFakePi(
      ctx.root,
      [
        'printf \'args=%s\\n\' "$*"',
        "pwd -P",
        "printf 'anthropic/claude-sonnet-5\\n'",
      ].join("\n"),
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: fakeEnv(bin),
    });

    const response = await app.request("/api/models?keyword=claude", {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      output: `args=--list-models claude\n${physicalRoot}\nanthropic/claude-sonnet-5\n`,
    });
    expect(physicalRoot).not.toBe(process.cwd());
  });

  it("没有 keyword 或 keyword 为空时不追加位置参数", async () => {
    const ctx = await tempContext();
    const bin = await writeFakePi(ctx.root, 'printf \'%s\\n\' "$*"');
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: fakeEnv(bin),
    });

    const bare = await app.request("/api/models", {
      headers: authHeaders(),
    });
    const empty = await app.request("/api/models?keyword=", {
      headers: authHeaders(),
    });

    expect(await bare.json()).toEqual({
      ok: true,
      output: "--list-models\n",
    });
    expect(await empty.json()).toEqual({
      ok: true,
      output: "--list-models\n",
    });
  });

  it("pi 失败时返回可读失败信息", async () => {
    const ctx = await tempContext();
    const bin = await writeFakePi(
      ctx.root,
      'printf \'认证失败\\n\' >&2\nexit 7',
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: fakeEnv(bin),
    });

    const response = await app.request("/api/models", {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      message?: string;
    };
    expect(body.ok).toBe(false);
    expect(body.message).toContain("认证失败");
  });

  it("每次请求都重新调用 pi，不缓存结果", async () => {
    const ctx = await tempContext();
    const counter = join(ctx.root, "counter");
    const bin = await writeFakePi(
      ctx.root,
      [
        'if [ -f "$LIME_TEST_COUNTER" ]; then read n < "$LIME_TEST_COUNTER"; else n=0; fi',
        "n=$((n + 1))",
        'printf \'%s\' "$n" > "$LIME_TEST_COUNTER"',
        'printf \'models-%s\\n\' "$n"',
      ].join("\n"),
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: fakeEnv(bin, { LIME_TEST_COUNTER: counter }),
    });

    const first = await app.request("/api/models", {
      headers: authHeaders(),
    });
    const second = await app.request("/api/models", {
      headers: authHeaders(),
    });

    expect(await first.json()).toEqual({ ok: true, output: "models-1\n" });
    expect(await second.json()).toEqual({ ok: true, output: "models-2\n" });
  });
});
