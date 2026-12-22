import { LimeError, errorMessage } from "../errors.js";
import { sanitizeChatErrorMessage } from "../chat/sanitize.js";
import type {
  ChatDriver,
  ChatEvent,
  ChatTurnHandle,
  CreateTurnInput,
  HistoryPage,
  ReadHistoryInput,
} from "../chat/types.js";
import { readDirectHistoryFile } from "./store.js";

export class DirectModelDriver implements ChatDriver {
  async readHistory(input: ReadHistoryInput): Promise<HistoryPage> {
    if (input.sessionPath === undefined) {
      return { items: [] };
    }
    try {
      return { items: await readDirectHistoryFile(input.sessionPath) };
    } catch (error) {
      throw new LimeError(
        `读取会话历史失败：${sanitizeChatErrorMessage(errorMessage(error), {
          paths: [input.sessionPath, input.sessionDir, input.cwd],
          env: process.env,
        })}`,
        {
          code: "READ_CHAT_HISTORY_FAILED",
          hint: "检查会话文件是否完整且可读。",
        },
      );
    }
  }

  async createTurn(
    _input: CreateTurnInput,
    _listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    throw new LimeError("直连模型回合只能由聊天服务启动。", {
      code: "UNSUPPORTED_OPERATION",
    });
  }
}
