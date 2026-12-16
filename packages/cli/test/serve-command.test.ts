import { EventEmitter } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LimeError } from "@lime/core";
import type {
  ResolveServerTokenOptions,
  ResolvedToken,
  RunningServer,
  StartServerOptions,
} from "@lime/api";
import { serveCommand, type ServeCommandDeps } from "../src/cli/commands/serve.js";
import { createTempRoot } from "./helpers.js";

function createSignalTarget(): EventEmitter {
  return new EventEmitter();
}

async function waitForSignals(target: EventEmitter): Promise<void> {
  await vi.waitFor(
    () => {
      if (target.listenerCount("SIGINT") === 0) {
        throw new Error("serveCommand 尚未注册信号处理");
      }
    },
    { timeout: 5000 },
  );
}

async function makeWebDist(root: string): Promise<string> {
  const webDist = join(root, "web-dist");
  await mkdir(webDist, { recursive: true });
  await writeFile(join(webDist, "index.html"), "<html></html>", "utf8");
  return webDist;
}

function fakeRunning(port = 4321, close = vi.fn(async () => {})) {
  const server = {
    port,
    close,
  } as unknown as RunningServer;
  return { server, close };
}

describe("serveCommand", () => {
  it("打印本机、局域网、令牌与文件来源信息并传递启动参数", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const signalTarget = createSignalTarget();
    const stdout: string[] = [];
    const stderr: string[] = [];
    const startServer = vi.fn(async (_options: StartServerOptions) => fakeRunning(4321).server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "0.0.0.0", port: 8787 },
      {
        env: {},
        webDist,
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({
          lo0: [
            { address: "127.0.0.1", family: "IPv4", internal: true },
            { address: "::1", family: "IPv6", internal: true },
          ],
          en0: [
            { address: "192.168.1.10", family: "IPv4", internal: false },
            { address: "10.0.0.2", family: "IPv4", internal: false },
            { address: "fe80::1", family: "IPv6", internal: false },
          ],
        }),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGINT");
    await promise;

    const options = startServer.mock.calls[0][0];
    expect(options).toMatchObject({
      ctx: temp.ctx,
      host: "0.0.0.0",
      port: 8787,
      webDist,
    });
    expect(options.token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const output = stdout.join("");
    expect(output).toContain("lime 管理服务已启动");
    expect(output).toContain("本地地址：http://127.0.0.1:4321");
    expect(output).toContain("局域网地址：http://192.168.1.10:4321");
    expect(output).toContain("局域网地址：http://10.0.0.2:4321");
    expect(output).not.toContain("127.0.0.1:4321\n局域网地址：http://127.0.0.1");
    expect(output).toContain(`访问令牌：${options.token}`);
    expect(output).toContain(
      `令牌保存在：${join(temp.root, "server-token")}`,
    );
    expect(output).toContain(
      "访问令牌同时拥有 Agent 管理和运行权限，可让 Agent 按配置的工具读写文件、执行命令和访问网络",
    );
    expect(output).toContain(
      "Web 对话不提供逐工具审批；请只在可信环境使用，并只配置可信的扩展和技能",
    );
    expect(stderr.join("")).toBe("");
  });

  it("令牌来自环境变量时标明来源且不写文件", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const signalTarget = createSignalTarget();
    const stdout: string[] = [];
    const startServer = vi.fn(async (_options: StartServerOptions) => fakeRunning().server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "127.0.0.1", port: 9000 },
      {
        env: { LIME_TOKEN: "env-token" },
        webDist,
        stdout: (text) => stdout.push(text),
        stderr: () => {},
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({}),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGTERM");
    await promise;

    expect(startServer.mock.calls[0][0].token).toBe("env-token");
    expect(stdout.join("")).toContain("访问令牌：env-token");
    expect(stdout.join("")).toContain("令牌来自环境变量 LIME_TOKEN");
  });

  it("监听回环地址时不打印无法访问的局域网地址", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const signalTarget = createSignalTarget();
    const stdout: string[] = [];
    const startServer = vi.fn(async (_options: StartServerOptions) => fakeRunning().server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "127.0.0.1", port: 9000 },
      {
        env: { LIME_TOKEN: "env-token" },
        webDist,
        stdout: (text) => stdout.push(text),
        stderr: () => {},
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({
          en0: [{ address: "192.168.1.10", family: "IPv4", internal: false }],
        }),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGINT");
    await promise;

    const output = stdout.join("");
    expect(output).toContain("本地地址：http://127.0.0.1:4321");
    expect(output).not.toContain("局域网地址：http://192.168.1.10");
  });

  it("令牌来自命令行参数时标明来源", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const signalTarget = createSignalTarget();
    const stdout: string[] = [];
    const resolveToken = vi.fn(
      async (_root: string, _options?: ResolveServerTokenOptions): Promise<ResolvedToken> => ({
        token: "option-token",
        source: "option",
        created: false,
        filePath: join(temp.root, "server-token"),
      }),
    );
    const startServer = vi.fn(async (_options: StartServerOptions) => fakeRunning().server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "127.0.0.1", port: 8787, token: "option-token" },
      {
        env: {},
        webDist,
        stdout: (text) => stdout.push(text),
        stderr: () => {},
        resolveToken,
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({}),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGINT");
    await promise;

    expect(resolveToken).toHaveBeenCalledWith(temp.ctx.root, {
      token: "option-token",
      env: {},
    });
    expect(stdout.join("")).toContain("令牌来自命令行参数");
  });

  it("前端构建产物缺失时警告但仍启动服务", async () => {
    const temp = await createTempRoot();
    const webDist = join(temp.root, "missing-web-dist");
    const signalTarget = createSignalTarget();
    const stdout: string[] = [];
    const stderr: string[] = [];
    const { server } = fakeRunning();
    const startServer = vi.fn(async () => server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "127.0.0.1", port: 8787 },
      {
        env: { LIME_TOKEN: "env-token" },
        webDist,
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({}),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGINT");
    await promise;

    expect(startServer).toHaveBeenCalledTimes(1);
    expect(stdout.join("")).toContain("lime 管理服务已启动");
    expect(stderr.join("")).toContain("前端构建产物不存在");
    expect(stderr.join("")).toContain("pnpm build");
  });

  it("收到信号后只关闭一次服务，并移除信号监听", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const signalTarget = createSignalTarget();
    const { server, close } = fakeRunning();
    const startServer = vi.fn(async () => server);

    const promise = serveCommand(
      temp.ctx,
      { kind: "serve", host: "127.0.0.1", port: 8787 },
      {
        env: { LIME_TOKEN: "env-token" },
        webDist,
        stdout: () => {},
        stderr: () => {},
        startServer,
        signalTarget: signalTarget as unknown as Pick<NodeJS.Process, "once" | "off">,
        networkInterfaces: () => ({}),
      },
    );

    await waitForSignals(signalTarget);
    signalTarget.emit("SIGINT");
    signalTarget.emit("SIGTERM");
    await promise;

    expect(close).toHaveBeenCalledTimes(1);
    expect(signalTarget.listenerCount("SIGINT")).toBe(0);
    expect(signalTarget.listenerCount("SIGTERM")).toBe(0);
  });

  it("启动失败时抛出错误", async () => {
    const temp = await createTempRoot();
    const webDist = await makeWebDist(temp.root);
    const failure = new LimeError("无法启动服务", {
      code: "SERVE_START_FAILED",
    });

    await expect(
      serveCommand(
        temp.ctx,
        { kind: "serve", host: "127.0.0.1", port: 8787 },
        {
          env: { LIME_TOKEN: "env-token" },
          webDist,
          stdout: () => {},
          stderr: () => {},
          startServer: vi.fn(async () => {
            throw failure;
          }),
          signalTarget: createSignalTarget() as unknown as Pick<
            NodeJS.Process,
            "once" | "off"
          >,
          networkInterfaces: () => ({}),
        },
      ),
    ).rejects.toBe(failure);
  });
});
