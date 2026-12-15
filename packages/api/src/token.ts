import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LimeError, errorMessage } from "@lime/core";

export interface ResolvedToken {
  token: string;
  source: "option" | "env" | "file";
  created: boolean;
  filePath: string;
}

export interface ResolveServerTokenOptions {
  token?: string;
  env?: NodeJS.ProcessEnv;
}

const TOKEN_FILE_NAME = "server-token";

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

export async function resolveServerToken(
  root: string,
  options: ResolveServerTokenOptions = {},
): Promise<ResolvedToken> {
  const filePath = join(root, TOKEN_FILE_NAME);
  const env = options.env ?? process.env;

  const fromOption = nonEmpty(options.token);
  if (fromOption !== undefined) {
    return { token: fromOption, source: "option", created: false, filePath };
  }

  const fromEnv = nonEmpty(env.LIME_TOKEN);
  if (fromEnv !== undefined) {
    return { token: fromEnv, source: "env", created: false, filePath };
  }

  let existing: string | undefined;
  try {
    existing = nonEmpty(await readFile(filePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new LimeError(`无法读取令牌文件：${errorMessage(error)}`, {
        code: "TOKEN_FILE_FAILED",
        hint: `请检查 ${filePath} 的读取权限。`,
        cause: error,
      });
    }
  }

  if (existing !== undefined) {
    try {
      await chmod(filePath, 0o600);
    } catch (error) {
      throw new LimeError(`无法设置令牌文件权限：${errorMessage(error)}`, {
        code: "TOKEN_FILE_FAILED",
        hint: `请检查 ${filePath} 的权限。`,
        cause: error,
      });
    }
    return { token: existing, source: "file", created: false, filePath };
  }

  const token = randomBytes(24).toString("base64url");
  try {
    await mkdir(root, { recursive: true });
    await writeFile(filePath, `${token}\n`, { encoding: "utf8", mode: 0o600 });
    await chmod(filePath, 0o600);
  } catch (error) {
    throw new LimeError(`无法写入令牌文件：${errorMessage(error)}`, {
      code: "TOKEN_FILE_FAILED",
      hint: `请检查 ${root} 的写入权限。`,
      cause: error,
    });
  }

  return { token, source: "file", created: true, filePath };
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}
