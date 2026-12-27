import type { Context } from "hono";
import { isLimeError, sanitizeChatErrorMessage } from "@lime/core";

const VALIDATION_CODES = new Set([
  "INVALID_ARGS",
  "INVALID_AGENT_ID",
  "INVALID_AGENT_CONFIG",
  "INVALID_AGENT_JSON",
  "INVALID_AGENT_PATH_SEGMENT",
  "AGENT_ID_MISMATCH",
  "INVALID_MODEL",
  "INVALID_SESSION_ID",
  "INVALID_SESSION_NAME",
  "INVALID_TASK_INPUT",
  "INVALID_WORKING_DIR",
  "CREATE_AGENT_INPUT_MISSING",
  "EMPTY_TASK",
  "MISSING_TASK",
  "MISSING_SESSION_ID",
  "COPY_NAME_REQUIRED",
  "UNSUPPORTED_RUNTIME",
  "RESOURCE_PATH_ESCAPE",
  "RESOURCE_DIR_NOT_FOUND",
  "RESOURCE_NOT_FOUND",
  "RESOURCE_REALPATH_FAILED",
  "PI_NOT_FOUND",
  "INVALID_REQUEST",
  "INVALID_REQUEST_BODY",
  "INVALID_JSON",
  "INVALID_HISTORY_LIMIT",
  "INVALID_HISTORY_CURSOR",
  "EMPTY_CHAT_MESSAGE",
  "INVALID_FORK_REQUEST",
  "INVALID_FORK_TARGET",
  "CLONE_EMPTY_SESSION",
  "CHAT_BRANCH_UNSUPPORTED",
  "BRANCH_SUMMARY_CANCELLED",
  "BRANCH_SUMMARY_FAILED",
  "DIRECT_MODEL_NOT_CONFIGURED",
  "MODEL_NOT_FOUND",
  "MODEL_CREDENTIALS_MISSING",
  "WORKSPACE_NOT_DIRECTORY",
  "WORKSPACE_NOT_FILE",
  "WORKSPACE_PREVIEW_UNSUPPORTED",
]);

const NOT_FOUND_CODES = new Set([
  "AGENT_NOT_FOUND",
  "CONFIG_FILE_NOT_FOUND",
  "CHAT_SESSION_NOT_FOUND",
  "CHAT_TREE_NODE_NOT_FOUND",
  "WORKSPACE_DIR_NOT_FOUND",
  "WORKSPACE_FILE_NOT_FOUND",
]);

const FORBIDDEN_CODES = new Set([
  "WORKSPACE_PATH_FORBIDDEN",
  "PREVIEW_TICKET_FORBIDDEN",
  "BUILTIN_AGENT_READ_ONLY",
  "BUILTIN_AGENT_NO_CONFIG",
]);

const CONFLICT_CODES = new Set([
  "AGENT_EXISTS",
  "COPY_SAME_AGENT",
  "COPY_SAME_NAME",
  "SESSION_BUSY",
  "CHAT_SESSION_RUNNING",
  "CHAT_SESSION_CONFLICT",
  "BUILTIN_AGENT_ID_RESERVED",
]);

export function apiError(
  c: Context,
  status: number,
  code: string,
  message: string,
  hint?: string,
) {
  return c.json(
    { error: { code, message, ...(hint === undefined ? {} : { hint }) } },
    status as 400,
  );
}

export function errorStatusForCode(code: string): number {
  if (code === "UNAUTHORIZED" || code === "PREVIEW_TICKET_INVALID") return 401;
  if (FORBIDDEN_CODES.has(code)) return 403;
  if (NOT_FOUND_CODES.has(code)) return 404;
  if (CONFLICT_CODES.has(code)) return 409;
  if (
    code === "BODY_TOO_LARGE" ||
    code === "PAYLOAD_TOO_LARGE" ||
    code === "WORKSPACE_FILE_TOO_LARGE"
  ) {
    return 413;
  }
  if (VALIDATION_CODES.has(code)) return 400;
  return 500;
}

export function redactRoot(text: string, root: string | undefined): string {
  if (root === undefined) return text;
  const trimmed = root.replace(/[\\/]+$/, "");
  if (trimmed.length === 0) return text;
  return sanitizeChatErrorMessage(text, { paths: [trimmed] });
}

export function handleApiError(error: unknown, c: Context, root?: string) {
  if (isLimeError(error)) {
    const status = errorStatusForCode(error.code);
    const hint = error.hint === undefined ? undefined : redactRoot(error.hint, root);
    return apiError(
      c,
      status,
      error.code,
      redactRoot(error.message, root),
      hint,
    );
  }

  console.error(error);
  return apiError(c, 500, "INTERNAL_ERROR", "服务器内部错误。");
}
