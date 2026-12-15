import { LimeError, RESERVED_SUBCOMMANDS } from "@lime/core";

export interface NewOptions {
  name?: string;
  description?: string;
  model?: string;
  thinking?: string;
  tools?: string[];
  prompt?: string;
  promptFile?: string;
  config?: string;
}

export type ParsedCommand =
  | { kind: "new"; id: string; options: NewOptions }
  | { kind: "copy"; sourceId: string; targetId: string; name?: string }
  | { kind: "agents" }
  | { kind: "show"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "sync"; id: string }
  | { kind: "remove"; id: string }
  | {
      kind: "run";
      id: string;
      mode: "open" | "invoke";
      newSession: boolean;
      list: boolean;
      json: boolean;
      here: boolean;
      sessionId?: string;
      task?: string;
    }
  | {
      kind: "serve";
      host: string;
      port: number;
      token?: string;
    }
  | { kind: "help" }
  | { kind: "version" };

export function parseArgs(argv: string[]): ParsedCommand {
  const first = argv[0];

  if (first === undefined || first === "--help" || first === "-h") {
    return { kind: "help" };
  }
  if (first === "--version" || first === "-v") {
    return { kind: "version" };
  }
  if (first.startsWith("-")) {
    usageError(`未知选项 "${first}"。`);
  }

  if (RESERVED_SUBCOMMANDS.includes(first)) {
    const rest = argv.slice(1);
    switch (first) {
      case "new":
        return parseNew(rest);
      case "copy":
        return parseCopy(rest);
      case "agents":
        return parseAgents(rest);
      case "show":
        return parseSingleId("show", rest);
      case "edit":
        return parseSingleId("edit", rest);
      case "sync":
        return parseSingleId("sync", rest);
      case "remove":
        return parseSingleId("remove", rest);
      case "serve":
        return parseServe(rest);
      default:
        usageError(`未知子命令 "${first}"。`);
    }
  }

  return parseRun(first, argv.slice(1));
}

function parseNew(args: string[]): ParsedCommand {
  const options: NewOptions = {};
  const positionals: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("-")) {
      switch (arg) {
        case "--name":
          options.name = requireValue(args, ++index, arg);
          break;
        case "--description":
          options.description = requireValue(args, ++index, arg);
          break;
        case "--model":
          options.model = requireValue(args, ++index, arg);
          break;
        case "--thinking":
          options.thinking = requireValue(args, ++index, arg);
          break;
        case "--tools":
          options.tools = parseTools(requireValue(args, ++index, arg));
          break;
        case "--prompt":
          options.prompt = requireValue(args, ++index, arg);
          break;
        case "--prompt-file":
          options.promptFile = requireValue(args, ++index, arg);
          break;
        case "--config":
          options.config = requireValue(args, ++index, arg);
          break;
        default:
          usageError(`new 不支持选项 "${arg}"。`);
      }
      continue;
    }
    positionals.push(arg);
  }

  const id = requireSinglePositional(positionals, "new 需要且只能提供一个 Agent id。");
  return { kind: "new", id, options };
}

function parseCopy(args: string[]): ParsedCommand {
  let name: string | undefined;
  const positionals: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--name") {
      name = requireValue(args, ++index, arg);
      continue;
    }
    if (arg.startsWith("-")) {
      usageError(`copy 不支持选项 "${arg}"。`);
    }
    positionals.push(arg);
  }

  if (positionals.length !== 2) {
    usageError("copy 需要源 Agent id 和目标 Agent id。");
  }

  return {
    kind: "copy",
    sourceId: positionals[0],
    targetId: positionals[1],
    ...(name === undefined ? {} : { name }),
  };
}

function parseServe(args: string[]): ParsedCommand {
  let host = "0.0.0.0";
  let port = 8787;
  let token: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("-")) {
      usageError(`serve 不接受位置参数 "${arg}"。`);
    }
    switch (arg) {
      case "--host": {
        const value = requireValue(args, ++index, arg).trim();
        if (value.length === 0) {
          usageError("--host 不能为空。");
        }
        host = value;
        break;
      }
      case "--port":
        port = parsePort(requireValue(args, ++index, arg));
        break;
      case "--token": {
        const value = requireValue(args, ++index, arg).trim();
        if (value.length === 0) {
          usageError("--token 不能为空。");
        }
        token = value;
        break;
      }
      default:
        usageError(`serve 不支持选项 "${arg}"。`);
    }
  }

  return {
    kind: "serve",
    host,
    port,
    ...(token === undefined ? {} : { token }),
  };
}

function parsePort(value: string): number {
  if (!/^\d+$/.test(value)) {
    usageError("端口必须是 1 到 65535 之间的整数。");
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    usageError("端口必须是 1 到 65535 之间的整数。");
  }
  return port;
}

function parseAgents(args: string[]): ParsedCommand {
  if (args.length > 0) {
    usageError(`agents 不接受参数："${args[0]}"。`);
  }
  return { kind: "agents" };
}

function parseSingleId(
  kind: "show" | "edit" | "sync" | "remove",
  args: string[],
): ParsedCommand {
  if (args.some((arg) => arg.startsWith("-"))) {
    usageError(`${kind} 不接受选项。`);
  }
  const id = requireSinglePositional(
    args,
    `${kind} 需要且只能提供一个 Agent id。`,
  );
  return { kind, id };
}

function parseRun(id: string, args: string[]): ParsedCommand {
  let newSession = false;
  let list = false;
  let json = false;
  let here = false;
  let mode: "open" | "invoke" = "open";
  let sessionId: string | undefined;
  const taskParts: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--") {
      taskParts.push(...args.slice(index + 1));
      break;
    }
    switch (arg) {
      case "--new":
        newSession = true;
        break;
      case "--list":
        list = true;
        break;
      case "--json":
        json = true;
        break;
      case "--here":
        here = true;
        break;
      case "-p":
      case "--print":
        mode = "invoke";
        break;
      case "--session":
        sessionId = requireValue(args, ++index, arg);
        break;
      default:
        if (arg.startsWith("-")) {
          usageError(`未知选项 "${arg}"。`);
        }
        taskParts.push(arg);
    }
  }

  if (newSession && (list || mode === "invoke" || sessionId !== undefined)) {
    usageError("--new 与 --list、-p/--print、--session 互斥。");
  }
  if (list && mode === "invoke") {
    usageError("--list 与 -p/--print 互斥。");
  }
  if (json && !list) {
    usageError("--json 只能和 --list 一起使用。");
  }

  const task = taskParts.length > 0 ? taskParts.join(" ") : undefined;
  return {
    kind: "run",
    id,
    mode,
    newSession,
    list,
    json,
    here,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(task === undefined ? {} : { task }),
  };
}

function requireValue(
  args: string[],
  index: number,
  option: string,
): string {
  const value = args[index];
  if (value === undefined) {
    usageError(`选项 ${option} 需要一个值。`);
  }
  return value;
}

function requireSinglePositional(
  positionals: string[],
  message: string,
): string {
  if (positionals.length !== 1) {
    usageError(message);
  }
  return positionals[0];
}

function parseTools(value: string): string[] {
  if (value === "") {
    return [];
  }
  return value.split(",").map((tool) => tool.trim());
}

function usageError(message: string): never {
  throw new LimeError(message, {
    code: "INVALID_ARGS",
    hint: "运行 lime --help 查看用法。",
  });
}
