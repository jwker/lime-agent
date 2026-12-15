import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const DEFAULT_ROOT_DIR_NAME = ".lime-agent";

export interface CoreContext {
  root: string;
  ownerId: string;
}

/**
 * 解析数据根目录，只做路径计算，不访问文件系统。
 *
 * `LIME_ROOT` 为空或只含空白时回落到 `~/.lime-agent`。相对路径按当前工作目录
 * 解析；不做 `~` 展开，`ensureRoot` 会按字面量创建目录。
 */
export function createContext(env: NodeJS.ProcessEnv = process.env): CoreContext {
  const configured = env.LIME_ROOT?.trim();
  const root = resolve(
    configured && configured.length > 0
      ? configured
      : join(homedir(), DEFAULT_ROOT_DIR_NAME),
  );

  return { root, ownerId: "local" };
}
