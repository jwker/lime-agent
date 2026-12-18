import {
  LimeError,
  type AgentKind,
  type AgentRuntimeKind,
  type CreateAgentInput,
  type PromptMode,
  type ThinkingLevel,
  type UpdateAgentInput,
} from "@lime/core";

const CREATE_FIELDS = new Set([
  "id",
  "name",
  "description",
  "icon",
  "model",
  "thinking",
  "tools",
  "prompt",
  "promptMode",
  "extensions",
  "skills",
  "kind",
  "runtime",
  "inputSchema",
  "outputSchema",
]);

const COPY_FIELDS = new Set(["targetId", "name"]);

const UPDATE_FIELDS = new Set([
  "name",
  "description",
  "icon",
  "model",
  "thinking",
  "tools",
  "prompt",
  "promptMode",
  "extensions",
  "skills",
  "kind",
  "runtime",
  "inputSchema",
  "outputSchema",
]);

function invalid(field: string, message: string, hint?: string): LimeError {
  return new LimeError(`字段 "${field}" ${message}`, {
    code: "INVALID_REQUEST_BODY",
    ...(hint === undefined ? {} : { hint }),
  });
}

function assertKnownFields(
  body: Record<string, unknown>,
  allowed: Set<string>,
  hint: string,
): void {
  for (const field of Object.keys(body)) {
    if (!allowed.has(field)) {
      throw new LimeError(`请求体包含未知字段 "${field}"。`, {
        code: "INVALID_REQUEST_BODY",
        hint,
      });
    }
  }
}

function requireString(body: Record<string, unknown>, field: string): string {
  if (!(field in body) || body[field] === undefined) {
    throw new LimeError(`缺少必填字段 "${field}"。`, {
      code: "INVALID_REQUEST_BODY",
      hint: `请在请求体中提供 "${field}"。`,
    });
  }
  const value = body[field];
  if (typeof value !== "string") {
    throw invalid(field, "必须是字符串。");
  }
  return value;
}

function optionalString(
  body: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw invalid(field, "必须是字符串。");
  }
  return value;
}

function optionalStringArray(
  body: Record<string, unknown>,
  field: string,
): string[] | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw invalid(field, "必须是字符串数组。");
  }
  return [...value] as string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

function optionalObject(
  body: Record<string, unknown>,
  field: string,
): object | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) {
    throw invalid(field, "必须是普通对象。");
  }
  return value;
}

function optionalNullableObject(
  body: Record<string, unknown>,
  field: string,
): object | null | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isPlainObject(value)) {
    throw invalid(field, "必须是普通对象或 null。");
  }
  return value;
}

export function parseCreateAgentBody(
  body: Record<string, unknown>,
): CreateAgentInput {
  assertKnownFields(
    body,
    CREATE_FIELDS,
    "只允许提交创建 Agent 约定的字段。",
  );

  const input: CreateAgentInput = {
    id: requireString(body, "id"),
    model: requireString(body, "model"),
    prompt: requireString(body, "prompt"),
  };

  const name = optionalString(body, "name");
  if (name !== undefined) input.name = name;
  const description = optionalString(body, "description");
  if (description !== undefined) input.description = description;
  const icon = optionalString(body, "icon");
  if (icon !== undefined) input.icon = icon;
  const thinking = optionalString(body, "thinking");
  if (thinking !== undefined) input.thinking = thinking as ThinkingLevel;
  const tools = optionalStringArray(body, "tools");
  if (tools !== undefined) input.tools = tools;
  const promptMode = optionalString(body, "promptMode");
  if (promptMode !== undefined) input.promptMode = promptMode as PromptMode;
  const extensions = optionalStringArray(body, "extensions");
  if (extensions !== undefined) input.extensions = extensions;
  const skills = optionalStringArray(body, "skills");
  if (skills !== undefined) input.skills = skills;
  const kind = optionalString(body, "kind");
  if (kind !== undefined) input.kind = kind as AgentKind;
  const runtime = optionalString(body, "runtime");
  if (runtime !== undefined) input.runtime = runtime as AgentRuntimeKind;
  const inputSchema = optionalObject(body, "inputSchema");
  if (inputSchema !== undefined) input.inputSchema = inputSchema;
  const outputSchema = optionalObject(body, "outputSchema");
  if (outputSchema !== undefined) input.outputSchema = outputSchema;

  return input;
}

export interface CopyAgentBody {
  targetId: string;
  name?: string;
}

export function parseCopyAgentBody(
  body: Record<string, unknown>,
): CopyAgentBody {
  assertKnownFields(
    body,
    COPY_FIELDS,
    "只允许提交复制 Agent 约定的字段。",
  );

  const parsed: CopyAgentBody = {
    targetId: requireString(body, "targetId"),
  };
  const name = optionalString(body, "name");
  if (name !== undefined) parsed.name = name;
  return parsed;
}

export function parseUpdateAgentBody(
  body: Record<string, unknown>,
): UpdateAgentInput {
  if ("id" in body) {
    throw new LimeError("字段 \"id\" 不可修改。", {
      code: "INVALID_REQUEST_BODY",
      hint: "id 不可修改，更新时请省略该字段。",
    });
  }

  assertKnownFields(
    body,
    UPDATE_FIELDS,
    "只允许提交更新 Agent 约定的字段。",
  );

  const input: UpdateAgentInput = {};

  const name = optionalString(body, "name");
  if (name !== undefined) input.name = name;
  const description = optionalString(body, "description");
  if (description !== undefined) input.description = description;
  const icon = optionalString(body, "icon");
  if (icon !== undefined) input.icon = icon;
  const model = optionalString(body, "model");
  if (model !== undefined) input.model = model;
  const thinking = optionalString(body, "thinking");
  if (thinking !== undefined) input.thinking = thinking as ThinkingLevel;
  const tools = optionalStringArray(body, "tools");
  if (tools !== undefined) input.tools = tools;
  const prompt = optionalString(body, "prompt");
  if (prompt !== undefined) input.prompt = prompt;
  const promptMode = optionalString(body, "promptMode");
  if (promptMode !== undefined) input.promptMode = promptMode as PromptMode;
  const extensions = optionalStringArray(body, "extensions");
  if (extensions !== undefined) input.extensions = extensions;
  const skills = optionalStringArray(body, "skills");
  if (skills !== undefined) input.skills = skills;
  const kind = optionalString(body, "kind");
  if (kind !== undefined) input.kind = kind as AgentKind;
  const runtime = optionalString(body, "runtime");
  if (runtime !== undefined) input.runtime = runtime as AgentRuntimeKind;
  const inputSchema = optionalNullableObject(body, "inputSchema");
  if (inputSchema !== undefined) input.inputSchema = inputSchema;
  const outputSchema = optionalNullableObject(body, "outputSchema");
  if (outputSchema !== undefined) input.outputSchema = outputSchema;

  return input;
}
