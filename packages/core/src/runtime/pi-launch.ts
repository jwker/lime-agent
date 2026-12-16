import type { CoreContext } from "../context.js";
import { LimeError } from "../errors.js";
import type { ResolvedRunContext } from "../run-context.js";
import {
  resolvePiLaunchConfig,
  resolveUserPiDir,
} from "./launch-config.js";
import type { AgentSpec } from "./types.js";

export interface PiLaunchInput {
  ctx: CoreContext;
  spec: AgentSpec;
  mode: "open" | "invoke";
  sessionId?: string;
  runContext: ResolvedRunContext;
  env?: NodeJS.ProcessEnv;
}

export interface PiLaunch {
  cwd: string;
  args: string[];
  sessionDir: string;
}

export async function assemblePiLaunch(
  input: PiLaunchInput,
): Promise<PiLaunch> {
  const { ctx, spec, mode, sessionId, runContext } = input;
  const env = input.env ?? process.env;

  if (mode === "open" && sessionId === undefined) {
    throw new LimeError("交互式运行需要会话 id。", {
      code: "MISSING_SESSION_ID",
      hint: "显式传入会话 id，或使用默认会话。",
    });
  }

  const config = await resolvePiLaunchConfig({
    ctx,
    agent: spec,
    runContext,
    userConfigDir: resolveUserPiDir(env),
  });

  const args: string[] = [];
  if (mode === "invoke") {
    args.push("-p");
  }
  if (sessionId === undefined) {
    args.push("--no-session");
  } else {
    args.push("--session-id", sessionId);
  }

  args.push("--session-dir", config.sessionDir);

  args.push(
    "--model",
    config.model.model,
    "--thinking",
    config.model.thinking,
  );
  if (config.tools.noTools) {
    args.push("--no-tools");
  } else {
    args.push("--tools", config.tools.tools.join(","));
  }

  for (const extension of config.resources.extensions) {
    args.push("-e", extension);
  }
  for (const skill of config.resources.skills) {
    args.push("--skill", skill);
  }

  if (config.prompts.systemPrompt !== undefined) {
    args.push("--system-prompt", config.prompts.systemPrompt);
  }
  for (const source of config.prompts.appendSystemPrompts) {
    args.push("--append-system-prompt", source);
  }

  args.push(
    config.projectTrust === "approve" ? "--approve" : "--no-approve",
  );

  return {
    cwd: config.cwd,
    args,
    sessionDir: config.sessionDir,
  };
}
