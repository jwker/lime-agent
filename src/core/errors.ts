export interface LimeErrorOptions {
  code?: string;
  hint?: string;
  exitCode?: number;
  cause?: unknown;
}

export class LimeError extends Error {
  readonly code: string;
  readonly hint?: string;
  readonly exitCode: number;

  constructor(message: string, options: LimeErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "LimeError";
    this.code = options.code ?? "LIME_ERROR";
    this.hint = options.hint;
    this.exitCode = options.exitCode ?? 1;
  }
}

export function isLimeError(error: unknown): error is LimeError {
  return error instanceof LimeError;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
