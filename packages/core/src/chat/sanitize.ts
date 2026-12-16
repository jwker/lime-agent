import { LimeError, errorMessage, isLimeError } from "../errors.js";

export interface SanitizeChatErrorOptions {
  paths?: readonly (string | undefined)[];
  credentials?: readonly (string | undefined)[];
  env?: NodeJS.ProcessEnv;
}

const REDACTED_PATH = "[已隐藏路径]";
const REDACTED_CREDENTIAL = "[已隐藏凭据]";
const SECRET_ENV_KEY =
  /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIAL|AUTH|COOKIE)/i;
const NON_SECRET_VALUES = new Set(["true", "false", "null", "undefined"]);
const SECRET_KEY_NAMES =
  "(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd|token|authorization|cookie|set-cookie)";

export function sanitizeChatErrorMessage(
  text: string,
  options: SanitizeChatErrorOptions = {},
): string {
  let result = text;

  for (const credential of collectCredentials(options)) {
    result = result.split(credential).join(REDACTED_CREDENTIAL);
  }

  result = result
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
      `$1${REDACTED_CREDENTIAL}@`,
    )
    .replace(
      /\b((?:proxy-)?authorization\s*[:=]\s*(?:(?:bearer|basic|token|digest|negotiate)\s+)?)[^\s"',;]+/gi,
      `$1${REDACTED_CREDENTIAL}`,
    )
    .replace(
      /\b((?:set-)?cookie\s*:\s*)[^\r\n]+/gi,
      `$1${REDACTED_CREDENTIAL}`,
    )
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED_CREDENTIAL}`)
    .replace(/(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, `$1${REDACTED_CREDENTIAL}`)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, REDACTED_CREDENTIAL)
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, REDACTED_CREDENTIAL)
    .replace(/gh[pousr]_[A-Za-z0-9_]{10,}/g, REDACTED_CREDENTIAL)
    .replace(/xox[baprs]-[A-Za-z0-9-]{10,}/g, REDACTED_CREDENTIAL)
    .replace(
      /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
      REDACTED_CREDENTIAL,
    )
    .replace(
      new RegExp(`("${SECRET_KEY_NAMES}"\\s*:\\s*")([^"]*)(")`, "gi"),
      `$1${REDACTED_CREDENTIAL}$3`,
    )
    .replace(
      new RegExp(
        `((?<![A-Za-z0-9])${SECRET_KEY_NAMES}\\s*[:=]\\s*["']?)([^\\s"',;}{]+)`,
        "gi",
      ),
      `$1${REDACTED_CREDENTIAL}`,
    );

  for (const path of collectPaths(options.paths)) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9._-])${escapeRegExp(path)}(?:[\\\\/][^\\s"'\`<>|,;:()[\\]{}]*)*`,
      "g",
    );
    result = result.replace(pattern, REDACTED_PATH);
  }

  result = result
    .replace(
      /(?<![\w:/])\/(?:[^\s"'`<>|,;:()[\]{}]+\/)*(?:[^\s"'`<>|,;:()[\]{}]+(?: [^\s"'`<>|,;:()[\]{}]+\/))*[^\s"'`<>|,;:()[\]{}]+/g,
      REDACTED_PATH,
    )
    .replace(
      /\b[A-Za-z]:\\(?:[^\\\s"'`]+\\)*[^\\\s"'`]+/g,
      REDACTED_PATH,
    );

  return result;
}

export function sanitizeChatError(
  error: unknown,
  options: SanitizeChatErrorOptions = {},
): Error {
  const message = sanitizeChatErrorMessage(errorMessage(error), options);
  if (isLimeError(error)) {
    return new LimeError(message, {
      code: error.code,
      exitCode: error.exitCode,
      ...(error.hint === undefined
        ? {}
        : { hint: sanitizeChatErrorMessage(error.hint, options) }),
    });
  }
  const sanitized = new Error(message);
  if (error instanceof Error) {
    sanitized.name = error.name;
  }
  return sanitized;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectPaths(
  paths: readonly (string | undefined)[] | undefined,
): string[] {
  if (paths === undefined) return [];
  const unique = new Set<string>();
  for (const raw of paths) {
    if (raw === undefined) continue;
    const trimmed = raw.trim().replace(/[\\/]+$/, "");
    if (trimmed.length === 0) continue;
    unique.add(trimmed);
  }
  return [...unique].sort((left, right) => right.length - left.length);
}

function collectCredentials(options: SanitizeChatErrorOptions): string[] {
  const unique = new Set<string>();
  for (const value of options.credentials ?? []) {
    if (value === undefined) continue;
    const trimmed = value.trim();
    if (trimmed.length >= 3) unique.add(trimmed);
  }
  if (options.env !== undefined) {
    for (const [key, raw] of Object.entries(options.env)) {
      if (raw === undefined || !SECRET_ENV_KEY.test(key)) continue;
      const trimmed = raw.trim();
      if (trimmed.length < 3) continue;
      if (NON_SECRET_VALUES.has(trimmed.toLowerCase())) continue;
      unique.add(trimmed);
    }
  }
  return [...unique].sort((left, right) => right.length - left.length);
}
