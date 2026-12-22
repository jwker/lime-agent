#!/usr/bin/env node
import { readFileSync } from "node:fs";
import {
  cleanupStaleAgentTemps,
  cleanupStaleBackups,
  createContext,
  ensureRoot,
  isBuiltInAgentId,
  isLimeError,
} from "@lime/core";
import { parseArgs, type ParsedCommand } from "./cli/args.js";
import { agentsCommand } from "./cli/commands/agents.js";
import { copyCommand } from "./cli/commands/copy.js";
import { editCommand } from "./cli/commands/edit.js";
import { newCommand } from "./cli/commands/new.js";
import { removeCommand } from "./cli/commands/remove.js";
import { runCommand } from "./cli/commands/run.js";
import { serveCommand } from "./cli/commands/serve.js";
import { showCommand } from "./cli/commands/show.js";
import { syncCommand } from "./cli/commands/sync.js";
import { HELP_TEXT } from "./cli/help.js";
import { writeStderr, writeStdout } from "./cli/output.js";

function readVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const pkg = JSON.parse(raw) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function needsRootBootstrap(command: ParsedCommand): boolean {
  if (command.kind === "agents") {
    return false;
  }

  switch (command.kind) {
    case "new":
      return !isBuiltInAgentId(command.id);
    case "copy":
      return (
        !isBuiltInAgentId(command.sourceId) &&
        !isBuiltInAgentId(command.targetId)
      );
    case "show":
    case "edit":
    case "sync":
    case "remove":
    case "run":
      return !isBuiltInAgentId(command.id);
    default:
      return true;
  }
}

async function main(argv: string[]): Promise<number> {
  const ctx = createContext();
  const command = parseArgs(argv);

  if (command.kind === "help") {
    writeStdout(HELP_TEXT);
    return 0;
  }
  if (command.kind === "version") {
    writeStdout(`lime ${readVersion()}\n`);
    return 0;
  }

  if (needsRootBootstrap(command)) {
    await ensureRoot(ctx);
    await cleanupStaleAgentTemps(ctx);
    await cleanupStaleBackups(ctx);
  }
  return dispatch(ctx, command);
}

async function dispatch(
  ctx: ReturnType<typeof createContext>,
  command: ParsedCommand,
): Promise<number> {
  switch (command.kind) {
    case "new":
      await newCommand(ctx, command.id, command.options);
      return 0;
    case "copy":
      await copyCommand(
        ctx,
        command.sourceId,
        command.targetId,
        command.name,
      );
      return 0;
    case "agents":
      await agentsCommand(ctx);
      return 0;
    case "show":
      await showCommand(ctx, command.id);
      return 0;
    case "edit":
      await editCommand(ctx, command.id);
      return 0;
    case "sync":
      await syncCommand(ctx, command.id);
      return 0;
    case "remove":
      await removeCommand(ctx, command.id);
      return 0;
    case "run":
      return runCommand(ctx, command);
    case "serve":
      return serveCommand(ctx, command);
    case "help":
    case "version":
      return 0;
  }
}

main(process.argv.slice(2))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    if (isLimeError(error)) {
      writeStderr(`lime: ${error.message}\n`);
      if (error.hint !== undefined) {
        writeStderr(`提示：${error.hint}\n`);
      }
      process.exitCode = error.exitCode;
      return;
    }

    const summary =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    writeStderr(`lime: 未知错误\n${summary}\n`);
    process.exitCode = 1;
  });
