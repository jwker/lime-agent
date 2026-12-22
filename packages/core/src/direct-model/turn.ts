import type { SanitizeChatErrorOptions } from "../chat/sanitize.js";
import { sanitizeChatErrorMessage } from "../chat/sanitize.js";
import type {
  ChatEvent,
  ChatTurnHandle,
  DisplayItem,
} from "../chat/types.js";
import { errorMessage, isLimeError } from "../errors.js";
import {
  appendDirectAssistantMessage,
  appendDirectError,
  appendDirectTurnEnd,
  appendDirectUserMessage,
} from "./store.js";
import type {
  DirectModelContextMessage,
  DirectModelDescriptor,
  DirectModelRuntime,
  DirectModelStreamResult,
} from "./runtime.js";

export interface DirectTurnHandleInput {
  sessionPath: string;
  runId: string;
  userMessage: string;
  model: DirectModelDescriptor;
  messages: readonly DirectModelContextMessage[];
  runtime: DirectModelRuntime;
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
  sanitizeOptions: SanitizeChatErrorOptions;
  now: () => Date;
  notify: (event: ChatEvent) => void;
  onModelSucceeded?: (reference: string) => Promise<void> | void;
}

type TurnOutcome = "completed" | "failed" | "cancelled";

export function createDirectTurnHandle(
  input: DirectTurnHandleInput,
): ChatTurnHandle {
  const controller = new AbortController();
  const assistantItemId = `${input.runId}:assistant:0`;
  const startedAt = input.now().toISOString();
  let text = "";
  let assistantStarted = false;
  let finishing = false;
  let settled = false;

  const assistantItem = (value: string): Extract<
    DisplayItem,
    { type: "assistant_message" }
  > => ({
    type: "assistant_message",
    id: assistantItemId,
    text: value,
    createdAt: startedAt,
  });

  const emit = (event: ChatEvent): void => {
    try {
      input.notify(event);
    } catch {
      // 事件接收方异常不能破坏回合收尾。
    }
  };

  const emitDelta = (delta: string): void => {
    if (settled || controller.signal.aborted || delta.length === 0) return;
    if (!assistantStarted) {
      assistantStarted = true;
      emit({ type: "item_start", item: assistantItem("") });
    }
    text += delta;
    emit({ type: "item_delta", itemId: assistantItemId, delta });
  };

  const finish = async (
    status: TurnOutcome,
    details: {
      result?: DirectModelStreamResult;
      errorMessage?: string;
      errorCode?: string;
    } = {},
  ): Promise<void> => {
    if (finishing) return;
    finishing = true;
    settled = true;

    let finalText = text;
    if (
      finalText.length === 0 &&
      details.result?.text !== undefined &&
      details.result.text.length > 0
    ) {
      finalText = details.result.text;
    }
    if (finalText.length > 0 && !assistantStarted) {
      assistantStarted = true;
      text = finalText;
      emit({ type: "item_start", item: assistantItem("") });
      emit({ type: "item_delta", itemId: assistantItemId, delta: finalText });
    } else if (finalText.length > 0) {
      text = finalText;
    }

    try {
      if (finalText.length > 0) {
        await appendDirectAssistantMessage(input.sessionPath, {
          runId: input.runId,
          content: finalText,
          timestamp: input.now(),
        });
      }
    } catch {
      // 持久化失败不阻止回合结束事件。
    }

    if (status === "failed") {
      const rawMessage =
        details.result?.errorMessage ??
        details.errorMessage ??
        "模型调用失败。";
      const message = sanitizeChatErrorMessage(
        rawMessage,
        input.sanitizeOptions,
      );
      const code =
        details.result?.errorCode ?? details.errorCode ?? "MODEL_ERROR";
      try {
        await appendDirectError(input.sessionPath, {
          runId: input.runId,
          message,
          code,
        });
      } catch {
        // 持久化失败不阻止回合结束事件。
      }
      await recordTurnEnd("failed");
      if (assistantStarted) {
        emit({ type: "item_end", item: assistantItem(finalText) });
      }
      emit({
        type: "error",
        item: {
          type: "error",
          id: `${input.runId}:error:0`,
          message,
          code,
        },
      });
      emit({ type: "turn_end", runId: input.runId, status: "failed" });
      return;
    }

    if (status === "cancelled") {
      await recordTurnEnd("cancelled");
      if (assistantStarted) {
        emit({ type: "item_end", item: assistantItem(finalText) });
      }
      emit({ type: "turn_end", runId: input.runId, status: "cancelled" });
      return;
    }

    if (input.onModelSucceeded !== undefined) {
      try {
        await input.onModelSucceeded(input.model.reference);
      } catch {
        // 记录上次成功模型失败不阻止回合结束事件。
      }
    }
    await recordTurnEnd("completed");
    if (assistantStarted) {
      emit({ type: "item_end", item: assistantItem(finalText) });
    }
    emit({ type: "turn_end", runId: input.runId, status: "completed" });
  };

  const recordTurnEnd = async (
    status: "completed" | "failed" | "cancelled",
  ): Promise<void> => {
    try {
      await appendDirectTurnEnd(input.sessionPath, {
        runId: input.runId,
        status,
      });
    } catch {
      // 持久化失败不阻止回合结束事件。
    }
  };

  const task = (async (): Promise<void> => {
    try {
      await appendDirectUserMessage(input.sessionPath, {
        runId: input.runId,
        content: input.userMessage,
        timestamp: input.now(),
      });
    } catch (error) {
      await finish("failed", {
        errorMessage: `保存用户消息失败：${errorMessage(error)}`,
        errorCode: "DIRECT_SESSION_PERSIST_FAILED",
      });
      return;
    }

    if (controller.signal.aborted) {
      await finish("cancelled");
      return;
    }

    const streamPromise: Promise<DirectModelStreamResult> = Promise.resolve()
      .then(() =>
        input.runtime.stream(
          {
            model: input.model,
            messages: input.messages,
            signal: controller.signal,
            ...(input.env === undefined ? {} : { env: input.env }),
            ...(input.userConfigDir === undefined
              ? {}
              : { userConfigDir: input.userConfigDir }),
          },
          emitDelta,
        ),
      )
      .catch(
        (error: unknown): DirectModelStreamResult => ({
          status: "failed",
          text,
          errorMessage: errorMessage(error) || "模型调用失败。",
          errorCode: isLimeError(error) ? error.code : "MODEL_ERROR",
        }),
      );

    const abortPromise = new Promise<{ aborted: true }>((resolve) => {
      if (controller.signal.aborted) {
        resolve({ aborted: true });
        return;
      }
      controller.signal.addEventListener(
        "abort",
        () => resolve({ aborted: true }),
        { once: true },
      );
    });

    const outcome = await Promise.race([streamPromise, abortPromise]);
    if ("aborted" in outcome || controller.signal.aborted) {
      await finish("cancelled", {
        ...("aborted" in outcome ? {} : { result: outcome }),
      });
      return;
    }

    if (outcome.status === "aborted") {
      await finish("cancelled", { result: outcome });
      return;
    }
    if (outcome.status === "failed") {
      await finish("failed", { result: outcome });
      return;
    }
    await finish("completed", { result: outcome });
  })().catch(async (error: unknown) => {
    await finish("failed", {
      errorMessage: errorMessage(error) || "直连模型回合失败。",
      errorCode: isLimeError(error) ? error.code : "CHAT_TURN_FAILED",
    });
  });

  return {
    async abort(): Promise<void> {
      if (settled || controller.signal.aborted) return;
      controller.abort();
    },
    done: task.then(
      () => undefined,
      () => undefined,
    ),
  };
}
