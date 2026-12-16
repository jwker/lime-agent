import { stat } from "node:fs/promises";
import { networkInterfaces as osNetworkInterfaces } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveServerToken,
  startServer,
  type ResolvedToken,
  type ResolveServerTokenOptions,
  type RunningServer,
  type StartServerOptions,
} from "@lime/api";
import type { CoreContext } from "@lime/core";
import { writeStderr, writeStdout } from "../output.js";

export interface ServeCommand {
  kind: "serve";
  host: string;
  port: number;
  token?: string;
}

export interface NetworkInterfaceEntry {
  address: string;
  family: string | number;
  internal: boolean;
}

type SignalName = "SIGINT" | "SIGTERM";

interface SignalTarget {
  once(event: SignalName, listener: () => void): unknown;
  off?(event: SignalName, listener: () => void): unknown;
  removeListener?(event: SignalName, listener: () => void): unknown;
}

export interface ServeCommandDeps {
  env?: NodeJS.ProcessEnv;
  webDist?: string;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  resolveToken?: (
    root: string,
    options: ResolveServerTokenOptions,
  ) => Promise<ResolvedToken>;
  startServer?: (options: StartServerOptions) => Promise<RunningServer>;
  networkInterfaces?: () => NodeJS.Dict<NetworkInterfaceEntry[]>;
  signalTarget?: SignalTarget;
}

export function defaultWebDist(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.LIME_WEB_DIST?.trim();
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  return fileURLToPath(new URL("../../../../web/dist", import.meta.url));
}

async function hasWebBuild(webDist: string): Promise<boolean> {
  try {
    const info = await stat(join(webDist, "index.html"));
    return info.isFile();
  } catch {
    return false;
  }
}

function lanAddresses(
  interfaces: NodeJS.Dict<NetworkInterfaceEntry[]>,
): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (entries === undefined) continue;
    for (const entry of entries) {
      const family = String(entry.family);
      if (family !== "IPv4" && family !== "4") continue;
      if (entry.internal || entry.address.startsWith("127.")) continue;
      if (!addresses.includes(entry.address)) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function isWildcardHost(host: string): boolean {
  const value = host.trim().toLowerCase();
  return value === "0.0.0.0" || value === "::" || value === "[::]" || value === "";
}

function isLoopbackHost(host: string): boolean {
  const value = host.trim().toLowerCase();
  return (
    value === "localhost" ||
    value === "::1" ||
    value === "[::1]" ||
    value.startsWith("127.")
  );
}

function formatUrlHost(host: string): string {
  const value = host.trim();
  return value.includes(":") && !value.startsWith("[") ? `[${value}]` : value;
}

function tokenSourceLine(resolved: ResolvedToken): string {
  switch (resolved.source) {
    case "option":
      return "令牌来自命令行参数\n";
    case "env":
      return "令牌来自环境变量 LIME_TOKEN\n";
    case "file":
      return `令牌保存在：${resolved.filePath}\n`;
  }
}

export async function serveCommand(
  ctx: CoreContext,
  command: ServeCommand,
  deps: ServeCommandDeps = {},
): Promise<number> {
  const env = deps.env ?? process.env;
  const writeOut = deps.stdout ?? writeStdout;
  const writeErr = deps.stderr ?? writeStderr;
  const resolveToken = deps.resolveToken ?? resolveServerToken;
  const start = deps.startServer ?? startServer;
  const getInterfaces = deps.networkInterfaces ?? osNetworkInterfaces;
  const signalTarget: SignalTarget = deps.signalTarget ?? process;
  const webDist = deps.webDist ?? defaultWebDist(env);

  const resolved = await resolveToken(ctx.root, {
    ...(command.token === undefined ? {} : { token: command.token }),
    env,
  });

  const hasBuild = await hasWebBuild(webDist);
  if (!hasBuild) {
    writeErr(
      `警告：前端构建产物不存在：${webDist}\n请先在项目根目录运行 pnpm build；当前页面将返回 503，API 仍可使用。\n`,
    );
  }

  const running = await start({
    ctx,
    host: command.host,
    port: command.port,
    token: resolved.token,
    webDist,
    env,
  });

  let lines = "lime 管理服务已启动\n";
  if (isWildcardHost(command.host)) {
    lines += `本地地址：http://127.0.0.1:${running.port}\n`;
    for (const address of lanAddresses(getInterfaces())) {
      lines += `局域网地址：http://${address}:${running.port}\n`;
    }
  } else {
    lines += `本地地址：http://${formatUrlHost(command.host)}:${running.port}\n`;
    if (!isLoopbackHost(command.host)) {
      lines += `局域网地址：http://${formatUrlHost(command.host)}:${running.port}\n`;
    }
  }
  lines += `访问令牌：${resolved.token}\n`;
  lines += tokenSourceLine(resolved);
  lines +=
    "权限提示：访问令牌同时拥有 Agent 管理和运行权限，可让 Agent 按配置的工具读写文件、执行命令和访问网络。\n";
  lines +=
    "Web 对话不提供逐工具审批；请只在可信环境使用，并只配置可信的扩展和技能。\n";
  writeOut(lines);

  await waitForShutdown(signalTarget, () => running.close());
  return 0;
}

function waitForShutdown(
  target: SignalTarget,
  close: () => Promise<void>,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let closing = false;

    const cleanup = () => {
      const remove = target.off?.bind(target) ?? target.removeListener?.bind(target);
      remove?.("SIGINT", onSignal);
      remove?.("SIGTERM", onSignal);
    };

    const onSignal = () => {
      if (closing) return;
      closing = true;
      cleanup();
      close().then(resolve, reject);
    };

    target.once("SIGINT", onSignal);
    target.once("SIGTERM", onSignal);
  });
}
