import { join } from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { splitModel } from "../config.js";
import { LimeError, errorMessage, isLimeError } from "../errors.js";
import { resolveUserPiDir } from "../runtime/launch-config.js";
import { loadPiSdk, type PiSdkModule } from "../chat/pi-sdk.js";

type SdkModel = NonNullable<ReturnType<ModelRuntime["getModel"]>>;
type SdkContext = Parameters<ModelRuntime["streamSimple"]>[1];
type SdkStreamOptions = Parameters<ModelRuntime["streamSimple"]>[2];

export interface DirectModelDescriptor {
  reference: string;
  provider: string;
  modelId: string;
}

export interface DirectModelContextMessage {
  role: "user" | "assistant";
  content: string;
  timestamp?: number;
}

export interface ResolveDirectModelOptions {
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
}

export interface DirectModelStreamRequest {
  model: DirectModelDescriptor;
  messages: readonly DirectModelContextMessage[];
  signal: AbortSignal;
  sessionId: string;
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
}

export interface DirectModelStreamResult {
  status: "completed" | "aborted" | "failed";
  text?: string;
  errorMessage?: string;
  errorCode?: string;
}

export interface DirectModelRuntime {
  resolveModel(
    reference: string,
    options?: ResolveDirectModelOptions,
  ): Promise<DirectModelDescriptor>;
  stream(
    request: DirectModelStreamRequest,
    onDelta: (delta: string) => void,
  ): Promise<DirectModelStreamResult>;
}

interface PreparedModel {
  runtime: ModelRuntime;
  model: SdkModel;
}

export interface PiDirectModelRuntimeOptions {
  loadSdk?: () => Promise<PiSdkModule>;
}

export class PiDirectModelRuntime implements DirectModelRuntime {
  private readonly prepared = new WeakMap<DirectModelDescriptor, PreparedModel>();
  private readonly loadSdk: () => Promise<PiSdkModule>;

  constructor(options: PiDirectModelRuntimeOptions = {}) {
    this.loadSdk = options.loadSdk ?? loadPiSdk;
  }

  async resolveModel(
    reference: string,
    options: ResolveDirectModelOptions = {},
  ): Promise<DirectModelDescriptor> {
    const env = options.env ?? process.env;
    const userConfigDir = options.userConfigDir ?? resolveUserPiDir(env);
    const { provider, modelId } = splitModel(reference);

    let runtime: ModelRuntime;
    try {
      const sdk = await this.loadSdk();
      runtime = await sdk.ModelRuntime.create({
        authPath: join(userConfigDir, "auth.json"),
        modelsPath: join(userConfigDir, "models.json"),
        allowModelNetwork: false,
      });
    } catch (error) {
      throw new LimeError(
        `初始化模型运行时失败：${errorMessage(error)}`,
        {
          code: "MODEL_RUNTIME_FAILED",
          hint: "检查用户配置目录中的 models.json 与 auth.json。",
          cause: error,
        },
      );
    }

    const model = runtime.getModel(provider, modelId);
    if (model === undefined) {
      throw new LimeError(`模型不存在：${reference}。`, {
        code: "MODEL_NOT_FOUND",
        hint: "检查默认模型配置，以及用户配置 models.json 中的模型定义。",
      });
    }

    const providerEnv = toProviderEnv(env);
    let auth;
    try {
      auth = await runtime.getAuth(
        model,
        providerEnv === undefined ? undefined : { env: providerEnv },
      );
    } catch (error) {
      throw new LimeError(
        `读取模型凭据失败：${reference}：${errorMessage(error)}`,
        {
          code: "MODEL_CREDENTIALS_MISSING",
          hint: "检查用户配置中的 auth.json、models.json 和对应提供商的环境变量。",
          cause: error,
        },
      );
    }
    if (auth === undefined) {
      throw new LimeError(`模型缺少可用凭据：${reference}。`, {
        code: "MODEL_CREDENTIALS_MISSING",
        hint: "使用 pi 登录对应提供商，或配置该提供商的环境变量、auth.json 或 models.json。",
      });
    }

    const descriptor: DirectModelDescriptor = {
      reference,
      provider,
      modelId,
    };
    this.prepared.set(descriptor, { runtime, model });
    return descriptor;
  }

  async stream(
    request: DirectModelStreamRequest,
    onDelta: (delta: string) => void,
  ): Promise<DirectModelStreamResult> {
    const prepared = this.prepared.get(request.model);
    if (prepared === undefined) {
      throw new LimeError("模型尚未解析，无法开始直连模型调用。", {
        code: "DIRECT_MODEL_NOT_RESOLVED",
        hint: "先通过默认模型解析获取模型描述后再发送消息。",
      });
    }
    if (request.signal.aborted) {
      return { status: "aborted", text: "" };
    }

    const { runtime, model } = prepared;
    const timestamp = Date.now();
    const context: SdkContext = {
      messages: request.messages.map((message) =>
        message.role === "user"
          ? {
              role: "user" as const,
              content: message.content,
              timestamp: message.timestamp ?? timestamp,
            }
          : {
              role: "assistant" as const,
              content: [{ type: "text" as const, text: message.content }],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: zeroUsage(),
              stopReason: "stop" as const,
              timestamp: message.timestamp ?? timestamp,
            },
      ),
    };
    const providerEnv = toProviderEnv(request.env ?? process.env);
    const streamOptions: SdkStreamOptions = {
      signal: request.signal,
      sessionId: request.sessionId,
      ...(providerEnv === undefined ? {} : { env: providerEnv }),
    };

    let text = "";
    try {
      const stream = runtime.streamSimple(model, context, streamOptions);
      for await (const event of stream) {
        if (request.signal.aborted) {
          return { status: "aborted", text };
        }
        if (event.type === "text_delta") {
          text += event.delta;
          onDelta(event.delta);
          continue;
        }
        if (event.type === "error") {
          if (request.signal.aborted) {
            return { status: "aborted", text };
          }
          return {
            status: "failed",
            text,
            errorMessage:
              assistantErrorMessage(event.error) ??
              (event.reason === "aborted"
                ? "模型调用已中止。"
                : "模型调用失败。"),
            errorCode: "MODEL_ERROR",
          };
        }
        if (event.type === "done") {
          if (request.signal.aborted) {
            return { status: "aborted", text };
          }
          if (text.length === 0) {
            const finalText = assistantText(event.message.content);
            if (finalText.length > 0) {
              text = finalText;
              onDelta(finalText);
            }
          }
          return { status: "completed", text };
        }
      }
      if (request.signal.aborted) {
        return { status: "aborted", text };
      }
      return { status: "completed", text };
    } catch (error) {
      if (request.signal.aborted) {
        return { status: "aborted", text };
      }
      return {
        status: "failed",
        text,
        errorMessage: errorMessage(error) || "模型调用失败。",
        errorCode: isLimeError(error) ? error.code : "MODEL_ERROR",
      };
    }
  }
}

function assistantErrorMessage(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const record = message as Record<string, unknown>;
  if (
    typeof record.errorMessage === "string" &&
    record.errorMessage.trim().length > 0
  ) {
    return record.errorMessage;
  }
  const text = assistantText(record.content);
  return text.trim().length > 0 ? text : undefined;
}

function assistantText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      typeof block === "object" &&
      block !== null &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("");
}

function zeroUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function toProviderEnv(
  env: NodeJS.ProcessEnv,
): Record<string, string> | undefined {
  const entries = Object.entries(env).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}
