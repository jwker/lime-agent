import type { ChatEvent, ChatTurnStatus, DisplayItem } from "./types.js";
import {
  formatMessageText,
  formatToolOutput,
  formatToolValue,
} from "./pi-sdk-format.js";

export interface SdkMapperFailure {
  message: string;
  code?: string;
}

export interface SdkMapperFinalizeOptions {
  aborted?: boolean;
  failure?: SdkMapperFailure;
}

type AssistantBlockKind = "text" | "thinking";

interface AssistantBlockRecord {
  id: string;
  kind: AssistantBlockKind;
  contentIndex: number;
  started: boolean;
  ended: boolean;
  text: string;
}

interface AssistantRecord {
  blocks: Map<number, AssistantBlockRecord>;
  ended: boolean;
  errorMessage?: string;
}

interface ToolRecord {
  id: string;
  toolCallId: string;
  name: string;
  input?: string;
  startedAt?: string;
  startedAtMs?: number;
  ended: boolean;
}

type ToolCallItem = Extract<DisplayItem, { type: "tool_call" }>;

/**
 * 将 pi SDK 的 AgentSession 事件转换为聊天领域事件。
 *
 * 负责助手文本、思考、工具执行以及回合一览状态的转换，原始 SDK 结构不离开本模块。
 */
export class SdkChatEventMapper {
  private readonly runId: string;
  private readonly now: () => Date;
  private readonly recordsByMessage = new Map<object, AssistantRecord>();
  private readonly records: AssistantRecord[] = [];
  private readonly tools: ToolRecord[] = [];
  private readonly toolsByCallId = new Map<string, ToolRecord>();
  private activeRecord: AssistantRecord | undefined;
  private nextAssistantIndex = 0;
  private nextThinkingIndex = 0;
  private nextErrorIndex = 0;
  private failure: SdkMapperFailure | undefined;
  private sawAborted = false;
  private errorEmitted = false;

  constructor(options: { runId: string; now?: () => Date }) {
    this.runId = options.runId;
    this.now = options.now ?? (() => new Date());
  }

  handle(raw: unknown): ChatEvent[] {
    if (!isPlainObject(raw)) return [];
    const type = raw.type;
    if (type === "agent_settled" && raw.aborted === true) {
      this.sawAborted = true;
      return [];
    }
    if (
      typeof raw.parentToolCallId === "string" &&
      raw.parentToolCallId.length > 0 &&
      (type === "tool_execution_start" ||
        type === "tool_execution_update" ||
        type === "tool_execution_end")
    ) {
      return [];
    }
    if (type === "tool_execution_start") {
      return this.handleToolStart(raw);
    }
    if (type === "tool_execution_end") {
      return this.handleToolEnd(raw);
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
      record.ended = true;
      for (const block of sortedBlocks(record)) {
        if (block.ended) continue;
        block.ended = true;
        if (!block.started && block.text.length > 0) {
          this.ensureBlockStarted(block, events);
        }
        if (block.started) {
          events.push({
            type: "item_end",
            item: blockItem(block, block.text),
          });
        }
      }
    }

    for (const tool of this.tools) {
      if (tool.ended) continue;
      tool.ended = true;
      events.push({
        type: "item_end",
        item: toolItem(
          tool,
          "failed",
          "工具执行未完成。",
          this.now().toISOString(),
        ),
      });
    }

    if (options.failure !== undefined) {
      this.failure = options.failure;
    }

    let status: ChatTurnStatus = "completed";
    if (options.aborted === true) {
      status = "cancelled";
    } else if (this.failure !== undefined) {
      status = "failed";
    } else if (this.sawAborted) {
      status = "cancelled";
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
      blocks: new Map(),
      ended: false,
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
    const contentIndex =
      typeof assistantEvent.contentIndex === "number"
        ? assistantEvent.contentIndex
        : 0;
    const type = assistantEvent.type;
    if (type === "text_start" || type === "thinking_start") {
      const block = this.blockFor(
        record,
        contentIndex,
        type === "text_start" ? "text" : "thinking",
      );
      if (block.ended) return [];
      const events: ChatEvent[] = [];
      this.ensureBlockStarted(block, events);
      return events;
    }
    if (type === "text_delta" || type === "thinking_delta") {
      const delta = assistantEvent.delta;
      if (typeof delta !== "string" || delta.length === 0) return [];
      const block = this.blockFor(
        record,
        contentIndex,
        type === "text_delta" ? "text" : "thinking",
      );
      if (block.ended) return [];
      const events: ChatEvent[] = [];
      this.ensureBlockStarted(block, events);
      block.text += delta;
      events.push({ type: "item_delta", itemId: block.id, delta });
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
    const blocks = contentBlocks(message.content);
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (!isPlainObject(block)) continue;
      let kind: AssistantBlockKind | undefined;
      let text: string | undefined;
      if (block.type === "text" && typeof block.text === "string") {
        kind = "text";
        text = block.text;
      } else if (
        block.type === "thinking" &&
        typeof block.thinking === "string"
      ) {
        kind = "thinking";
        text = block.thinking;
      }
      if (kind === undefined || text === undefined) continue;
      let blockRecord = record.blocks.get(index);
      if (blockRecord !== undefined && blockRecord.kind !== kind) {
        blockRecord.ended = true;
        blockRecord = undefined;
      }
      if (blockRecord === undefined) {
        if (text.length === 0) continue;
        blockRecord = this.blockFor(record, index, kind);
      }
      if (blockRecord.ended) continue;
      if (!blockRecord.started && text.length > 0) {
        this.ensureBlockStarted(blockRecord, events);
      }
      blockRecord.ended = true;
      if (blockRecord.started) {
        blockRecord.text = text;
        events.push({
          type: "item_end",
          item: blockItem(blockRecord, text),
        });
      }
    }

    for (const blockRecord of sortedBlocks(record)) {
      if (blockRecord.ended) continue;
      blockRecord.ended = true;
      if (!blockRecord.started && blockRecord.text.length > 0) {
        this.ensureBlockStarted(blockRecord, events);
      }
      if (blockRecord.started) {
        events.push({
          type: "item_end",
          item: blockItem(blockRecord, blockRecord.text),
        });
      }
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

  private handleToolStart(raw: Record<string, unknown>): ChatEvent[] {
    const toolCallId = this.toolCallId(raw.toolCallId);
    if (toolCallId === undefined) return [];
    if (this.toolsByCallId.has(toolCallId)) return [];
    const started = this.now();
    const tool: ToolRecord = {
      id: `${this.runId}:tool:${toolCallId}`,
      toolCallId,
      name:
        typeof raw.toolName === "string" && raw.toolName.length > 0
          ? raw.toolName
          : "tool",
      input: formatToolValue(raw.args),
      startedAt: started.toISOString(),
      startedAtMs: started.getTime(),
      ended: false,
    };
    this.tools.push(tool);
    this.toolsByCallId.set(toolCallId, tool);
    return [{ type: "item_start", item: toolItem(tool, "running") }];
  }

  private handleToolEnd(raw: Record<string, unknown>): ChatEvent[] {
    const toolCallId = this.toolCallId(raw.toolCallId);
    if (toolCallId === undefined) return [];
    const existing = this.toolsByCallId.get(toolCallId);
    if (existing !== undefined && existing.ended) return [];
    const isError = raw.isError === true;
    const status = isError ? "failed" : "completed";
    const output = formatToolOutput(raw.result);
    const name =
      typeof raw.toolName === "string" && raw.toolName.length > 0
        ? raw.toolName
        : existing?.name ?? "tool";
    let endedAt: string;
    if (
      existing !== undefined &&
      existing.startedAtMs !== undefined &&
      typeof raw.durationMs === "number" &&
      Number.isFinite(raw.durationMs) &&
      raw.durationMs >= 0
    ) {
      endedAt = new Date(
        existing.startedAtMs + raw.durationMs,
      ).toISOString();
    } else {
      endedAt = this.now().toISOString();
    }
    let tool = existing;
    if (tool === undefined) {
      tool = {
        id: `${this.runId}:tool:${toolCallId}`,
        toolCallId,
        name,
        ended: true,
      };
      this.tools.push(tool);
      this.toolsByCallId.set(toolCallId, tool);
    } else {
      tool.ended = true;
      tool.name = name;
    }
    return [{ type: "item_end", item: toolItem(tool, status, output, endedAt) }];
  }

  private toolCallId(raw: unknown): string | undefined {
    return typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }

  private blockFor(
    record: AssistantRecord,
    contentIndex: number,
    kind: AssistantBlockKind,
  ): AssistantBlockRecord {
    const existing = record.blocks.get(contentIndex);
    if (existing !== undefined && existing.kind === kind) {
      return existing;
    }
    const block: AssistantBlockRecord = {
      id:
        kind === "text"
          ? `${this.runId}:assistant:${this.nextAssistantIndex++}`
          : `${this.runId}:thinking:${this.nextThinkingIndex++}`,
      kind,
      contentIndex,
      started: false,
      ended: false,
      text: "",
    };
    record.blocks.set(contentIndex, block);
    return block;
  }

  private ensureBlockStarted(
    block: AssistantBlockRecord,
    events: ChatEvent[],
  ): void {
    if (block.started) return;
    block.started = true;
    events.push({
      type: "item_start",
      item: blockItem(block, ""),
    });
  }
}

function blockItem(
  block: AssistantBlockRecord,
  text: string,
): DisplayItem {
  return block.kind === "thinking"
    ? { type: "thinking", id: block.id, text }
    : { type: "assistant_message", id: block.id, text };
}

function toolItem(
  tool: ToolRecord,
  status: ToolCallItem["status"],
  output?: string,
  endedAt?: string,
): ToolCallItem {
  return {
    type: "tool_call",
    id: tool.id,
    name: tool.name,
    status,
    ...(tool.input === undefined ? {} : { input: tool.input }),
    ...(output === undefined ? {} : { output }),
    ...(tool.startedAt === undefined ? {} : { startedAt: tool.startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
  };
}

function sortedBlocks(record: AssistantRecord): AssistantBlockRecord[] {
  return [...record.blocks.values()].sort(
    (left, right) => left.contentIndex - right.contentIndex,
  );
}

function contentBlocks(content: unknown): unknown[] {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  return Array.isArray(content) ? content : [];
}

export function sdkMessageText(
  content: unknown,
  options: { images: boolean },
): string {
  return formatMessageText(content, options);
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
