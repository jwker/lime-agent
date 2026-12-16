import type { ChatEvent, ChatTurnStatus } from "./types.js";

export interface SdkMapperFailure {
  message: string;
  code?: string;
}

export interface SdkMapperFinalizeOptions {
  aborted?: boolean;
  failure?: SdkMapperFailure;
}

interface AssistantRecord {
  id: string;
  started: boolean;
  ended: boolean;
  parts: Map<number, string>;
  errorMessage?: string;
}

/**
 * 将 pi SDK 的 AgentSession 事件转换为聊天领域事件。
 *
 * 只负责助手文本与回合结果；思考与工具调用由后续能力扩展。
 */
export class SdkChatEventMapper {
  private readonly runId: string;
  private readonly recordsByMessage = new Map<object, AssistantRecord>();
  private readonly records: AssistantRecord[] = [];
  private activeRecord: AssistantRecord | undefined;
  private nextAssistantIndex = 0;
  private nextErrorIndex = 0;
  private failure: SdkMapperFailure | undefined;
  private sawAborted = false;
  private errorEmitted = false;

  constructor(options: { runId: string }) {
    this.runId = options.runId;
  }

  handle(raw: unknown): ChatEvent[] {
    if (!isPlainObject(raw)) return [];
    const type = raw.type;
    if (type === "agent_settled" && raw.aborted === true) {
      this.sawAborted = true;
      return [];
    }
    if (
      type !== "message_start" &&
      type !== "message_update" &&
      type !== "message_end"
    ) {
      return [];
    }
    const message = raw.message;
    if (!isPlainObject(message) || message.role !== "assistant") {
      return [];
    }

    const record =
      type === "message_start"
        ? this.createRecord(message)
        : this.findRecord(message);
    if (type === "message_start") {
      return [];
    }
    if (type === "message_update") {
      return this.handleUpdate(record, raw.assistantMessageEvent);
    }
    return this.handleEnd(record, message);
  }

  finalize(options: SdkMapperFinalizeOptions = {}): ChatEvent[] {
    const events: ChatEvent[] = [];
    for (const record of this.records) {
      if (record.ended) continue;
      if (!record.started) {
        const accumulated = accumulatedText(record);
        if (accumulated.length > 0) {
          this.ensureStarted(record, events);
        }
      }
      if (record.started) {
        record.ended = true;
        events.push({
          type: "item_end",
          item: {
            type: "assistant_message",
            id: record.id,
            text: accumulatedText(record),
          },
        });
      } else {
        record.ended = true;
      }
    }

    if (options.failure !== undefined) {
      this.failure = options.failure;
    }

    let status: ChatTurnStatus = "completed";
    if (options.aborted === true || this.sawAborted) {
      status = "cancelled";
    } else if (this.failure !== undefined) {
      status = "failed";
    }

    if (status === "failed" && this.failure !== undefined && !this.errorEmitted) {
      this.errorEmitted = true;
      events.push({
        type: "error",
        item: {
          type: "error",
          id: `${this.runId}:error:${this.nextErrorIndex++}`,
          message: this.failure.message,
          ...(this.failure.code === undefined ? {} : { code: this.failure.code }),
        },
      });
    }

    events.push({
      type: "turn_end",
      runId: this.runId,
      status,
    });
    return events;
  }

  private createRecord(message: Record<string, unknown>): AssistantRecord {
    const record: AssistantRecord = {
      id: `${this.runId}:assistant:${this.nextAssistantIndex++}`,
      started: false,
      ended: false,
      parts: new Map(),
    };
    this.records.push(record);
    this.recordsByMessage.set(message, record);
    this.activeRecord = record;
    return record;
  }

  private findRecord(message: Record<string, unknown>): AssistantRecord {
    const existing = this.recordsByMessage.get(message);
    if (existing !== undefined) {
      this.activeRecord = existing;
      return existing;
    }
    if (this.activeRecord !== undefined && !this.activeRecord.ended) {
      this.recordsByMessage.set(message, this.activeRecord);
      return this.activeRecord;
    }
    return this.createRecord(message);
  }

  private handleUpdate(
    record: AssistantRecord,
    assistantEvent: unknown,
  ): ChatEvent[] {
    if (record.ended || !isPlainObject(assistantEvent)) return [];
    const type = assistantEvent.type;
    if (type === "text_start") {
      const events: ChatEvent[] = [];
      this.ensureStarted(record, events);
      return events;
    }
    if (type === "text_delta") {
      const delta = assistantEvent.delta;
      if (typeof delta !== "string" || delta.length === 0) return [];
      const contentIndex =
        typeof assistantEvent.contentIndex === "number"
          ? assistantEvent.contentIndex
          : 0;
      const events: ChatEvent[] = [];
      this.ensureStarted(record, events);
      record.parts.set(
        contentIndex,
        (record.parts.get(contentIndex) ?? "") + delta,
      );
      events.push({ type: "item_delta", itemId: record.id, delta });
      return events;
    }
    if (type === "error") {
      const errorMessage =
        extractErrorMessage(assistantEvent.error) ??
        extractErrorMessage(assistantEvent.message);
      if (errorMessage !== undefined) {
        record.errorMessage = errorMessage;
      }
    }
    return [];
  }

  private handleEnd(
    record: AssistantRecord,
    message: Record<string, unknown>,
  ): ChatEvent[] {
    if (record.ended) return [];
    record.ended = true;
    if (this.activeRecord === record) {
      this.activeRecord = undefined;
    }
    const events: ChatEvent[] = [];
    const text = sdkMessageText(message.content, { images: false });
    if (!record.started && text.length > 0) {
      this.ensureStarted(record, events);
    }
    if (record.started) {
      events.push({
        type: "item_end",
        item: {
          type: "assistant_message",
          id: record.id,
          text,
        },
      });
    }

    const stopReason = message.stopReason;
    if (stopReason === "error") {
      const messageText =
        extractErrorMessage(message.errorMessage) ??
        record.errorMessage ??
        "模型调用失败。";
      this.failure = { message: messageText, code: "MODEL_ERROR" };
    } else if (stopReason === "aborted") {
      this.sawAborted = true;
    } else {
      this.failure = undefined;
    }
    return events;
  }

  private ensureStarted(record: AssistantRecord, events: ChatEvent[]): void {
    if (record.started) return;
    record.started = true;
    events.push({
      type: "item_start",
      item: {
        type: "assistant_message",
        id: record.id,
        text: "",
      },
    });
  }
}

function accumulatedText(record: AssistantRecord): string {
  return [...record.parts.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, part]) => part)
    .join("\n");
}

export function sdkMessageText(
  content: unknown,
  options: { images: boolean },
): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const block of content) {
    if (!isPlainObject(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "image" && options.images) {
      parts.push("[图片]");
    }
  }
  return parts.join("\n");
}

function extractErrorMessage(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  if (!isPlainObject(value)) return undefined;
  for (const key of ["errorMessage", "message"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate;
    }
  }
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
