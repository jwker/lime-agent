import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { AgentConfig, AgentConfigDraft } from "../src/core/config.js";
import {
  DEFAULT_TOOLS,
  validateAgentConfig,
} from "../src/core/config.js";
import type { CoreContext } from "../src/core/context.js";

export interface TempRoot {
  ctx: CoreContext;
  root: string;
}

export async function createTempRoot(prefix = "lime-test-"): Promise<TempRoot> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { ctx: { root, ownerId: "local" }, root };
}

export function makeDraft(
  overrides: Record<string, unknown> = {},
): AgentConfigDraft {
  return {
    id: "demo",
    name: "Demo",
    description: "",
    model: "anthropic/claude-sonnet-5",
    thinking: "medium",
    tools: [...DEFAULT_TOOLS],
    prompt: "You are a helpful assistant.",
    promptMode: "append",
    extensions: [],
    skills: [],
    kind: "conversational",
    runtime: "pi-cli",
    ...overrides,
  } as unknown as AgentConfigDraft;
}

export function makeConfig(
  overrides: Record<string, unknown> = {},
  agentPath?: string,
): AgentConfig {
  return validateAgentConfig(makeDraft(overrides), { agentPath }).config;
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}
