import type { ServerType } from "@hono/node-server";
import { serve } from "@hono/node-server";
import {
  ChatService,
  LimeError,
  PiSdkDriver,
  errorMessage,
} from "@lime/core";
import { createApiApp, type ApiAppOptions } from "./app.js";

export interface StartServerOptions extends ApiAppOptions {
  host: string;
  port: number;
}

export interface RunningServer {
  server: ServerType;
  port: number;
  close(): Promise<void>;
}

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const driver =
    options.chatService?.chatDriver ??
    options.chatDriver ??
    new PiSdkDriver();
  const service =
    options.chatService ??
    new ChatService({
      ctx: options.ctx,
      driver,
      ...(options.env === undefined ? {} : { env: options.env }),
    });
  const app = createApiApp({
    ...options,
    chatDriver: driver,
    chatService: service,
  });

  return await new Promise<RunningServer>((resolve, reject) => {
    let settled = false;
    let server: ServerType;

    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(
        new LimeError(`无法启动服务：${errorMessage(error)}`, {
          code: "SERVE_START_FAILED",
          hint: "请检查端口是否被占用，或更换 --port 后重试。",
          cause: error,
        }),
      );
    };

    server = serve(
      {
        fetch: app.fetch,
        hostname: options.host,
        port: options.port,
      },
      (info) => {
        if (settled) return;
        settled = true;
        server.off("error", onError);
        resolve({
          server,
          port: info.port,
          close: () => {
            const serverClosed = new Promise<void>((closeResolve, closeReject) => {
              server.close((error) => {
                if (error) closeReject(error);
                else closeResolve();
              });
            });
            const serviceClosed = service.close().finally(() => {
              const closable = server as unknown as {
                closeAllConnections?: () => void;
              };
              closable.closeAllConnections?.();
            });
            return Promise.all([serviceClosed, serverClosed]).then(
              () => undefined,
            );
          },
        });
      },
    );

    server.on("error", onError);
  });
}
