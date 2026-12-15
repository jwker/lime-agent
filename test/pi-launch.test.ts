import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createAgent } from "../src/core/create.js";
import { agentDir } from "../src/core/paths.js";
import { resolveRunContext } from "../src/core/run-context.js";
import { assemblePiLaunch } from "../src/core/runtime/pi-launch.js";
import type { AgentSpec } from "../src/core/runtime/types.js";
import { createTempRoot } from "./helpers.js";

function makeSpec(overrides: Partial<AgentSpec> = {}): AgentSpec {
  return {
    id: "demo",
    kind: "conversational",
    description: "",
    runtime: "pi-cli",
    model: "anthropic/claude-sonnet-5",
    thinking: "medium",
    tools: ["read", "bash"],
    prompt: "AGENT",
    promptMode: "append",
    extensions: [],
    skills: [],
    ...overrides,
  };
}

async function setup(
  promptMode: "append" | "replace" = "append",
): Promise<{
  temp: Awaited<ReturnType<typeof createTempRoot>>;
  userPiDir: string;
  projectDir: string;
  env: NodeJS.ProcessEnv;
}> {
  const temp = await createTempRoot();
  await createAgent(temp.ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "AGENT",
    promptMode,
  });
  const userPiDir = join(temp.root, "user-pi");
  const projectDir = join(temp.root, "project");
  await mkdir(join(userPiDir, ".pi"), { recursive: true });
  await mkdir(join(projectDir, ".pi"), { recursive: true });
  return {
    temp,
    userPiDir,
    projectDir,
    env: { PI_CODING_AGENT_DIR: userPiDir },
  };
}

describe("assemblePiLaunch", () => {
  it("按固定顺序组装完整参数，并分层传递提示词", async () => {
    const { temp, userPiDir, projectDir, env } = await setup();
    const canonicalProject = await realpath(projectDir);
    const projectSystem = join(canonicalProject, ".pi", "SYSTEM.md");
    const userAppend = join(userPiDir, "APPEND_SYSTEM.md");
    const projectAppend = join(canonicalProject, ".pi", "APPEND_SYSTEM.md");
    await writeFile(projectSystem, "PROJECT SYSTEM\n");
    await writeFile(join(userPiDir, "SYSTEM.md"), "USER SYSTEM\n");
    await writeFile(userAppend, "USER APPEND\n");
    await writeFile(projectAppend, "PROJECT APPEND\n");

    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "approve",
    });
    const spec = makeSpec({
      extensions: ["extensions/a.ts"],
      skills: ["skills/helper"],
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec,
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env,
    });

    expect(launch.cwd).toBe(canonicalProject);
    expect(launch.sessionDir).toBe(runContext.sessionDir);
    expect(launch.args).toEqual([
      "--session-id",
      "agent-demo",
      "--session-dir",
      runContext.sessionDir,
      "--model",
      "anthropic/claude-sonnet-5",
      "--thinking",
      "medium",
      "--tools",
      "read,bash",
      "-e",
      resolve(agentDir(temp.ctx, "demo"), "extensions/a.ts"),
      "--skill",
      resolve(agentDir(temp.ctx, "demo"), "skills/helper"),
      "--system-prompt",
      projectSystem,
      "--append-system-prompt",
      userAppend,
      "--append-system-prompt",
      projectAppend,
      "--append-system-prompt",
      join(
        agentDir(temp.ctx, "demo"),
        "workspace",
        ".pi",
        "APPEND_SYSTEM.md",
      ),
      "--approve",
    ]);
  });

  it("invoke 模式使用 -p、--no-session 和 --no-tools", async () => {
    const { temp, projectDir, env } = await setup();
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "approve",
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: makeSpec({ tools: [] }),
      mode: "invoke",
      runContext,
      env,
    });

    expect(launch.args.slice(0, 2)).toEqual(["-p", "--no-session"]);
    expect(launch.args).not.toContain("--session-id");
    expect(launch.args).toContain("--no-tools");
    expect(launch.args).not.toContain("--tools");
    expect(launch.args.at(-1)).toBe("--approve");
  });

  it("Agent 的 replace 提示词优先于受信任项目 SYSTEM.md", async () => {
    const { temp, userPiDir, projectDir, env } = await setup("replace");
    const canonicalProject = await realpath(projectDir);
    const projectSystem = join(canonicalProject, ".pi", "SYSTEM.md");
    const agentSystem = join(
      agentDir(temp.ctx, "demo"),
      "workspace",
      ".pi",
      "SYSTEM.md",
    );
    const userAppend = join(userPiDir, "APPEND_SYSTEM.md");
    await writeFile(projectSystem, "PROJECT\n");
    await writeFile(join(userPiDir, "SYSTEM.md"), "USER\n");
    await writeFile(userAppend, "USER APPEND\n");
    await writeFile(
      join(projectDir, ".pi", "APPEND_SYSTEM.md"),
      "PROJECT APPEND\n",
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "approve",
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: makeSpec({ promptMode: "replace" }),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env,
    });

    const args = launch.args;
    expect(args[args.indexOf("--system-prompt") + 1]).toBe(agentSystem);
    expect(args).not.toContain(agentSystem.replace("SYSTEM.md", "APPEND_SYSTEM.md"));
    const appendValues = args.filter((_arg, index) => {
      return args[index - 1] === "--append-system-prompt";
    });
    expect(appendValues).toEqual([
      userAppend,
      join(canonicalProject, ".pi", "APPEND_SYSTEM.md"),
    ]);
  });

  it("未信任项目时忽略项目提示词", async () => {
    const { temp, userPiDir, projectDir, env } = await setup();
    await writeFile(join(userPiDir, "SYSTEM.md"), "USER\n");
    await writeFile(
      join(projectDir, ".pi", "SYSTEM.md"),
      "PROJECT\n",
    );
    await writeFile(
      join(projectDir, ".pi", "APPEND_SYSTEM.md"),
      "PROJECT APPEND\n",
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "ignore",
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: makeSpec(),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env,
    });

    const args = launch.args;
    expect(args[args.indexOf("--system-prompt") + 1]).toBe(
      join(userPiDir, "SYSTEM.md"),
    );
    const appendValues = args.filter((_arg, index) => {
      return args[index - 1] === "--append-system-prompt";
    });
    expect(appendValues).toEqual([
      join(
        agentDir(temp.ctx, "demo"),
        "workspace",
        ".pi",
        "APPEND_SYSTEM.md",
      ),
    ]);
    expect(args).not.toContain(join(projectDir, ".pi", "SYSTEM.md"));
    expect(args).not.toContain(join(projectDir, ".pi", "APPEND_SYSTEM.md"));
    expect(args.at(-1)).toBe("--no-approve");
  });

  it("所有提示词都不存在时省略提示词参数", async () => {
    const { temp, userPiDir, projectDir, env } = await setup();
    await rm(join(userPiDir, ".pi"), { recursive: true });
    await rm(
      join(agentDir(temp.ctx, "demo"), "workspace", ".pi", "APPEND_SYSTEM.md"),
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "approve",
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: makeSpec(),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env,
    });

    expect(launch.args).not.toContain("--system-prompt");
    expect(launch.args).not.toContain("--append-system-prompt");
  });

  it("workspace 目录归一为 ignore 并传 --no-approve", async () => {
    const { temp, env } = await setup("replace");
    const workspace = await realpath(
      join(agentDir(temp.ctx, "demo"), "workspace"),
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "approve",
    });

    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: makeSpec({ promptMode: "replace" }),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env,
    });

    expect(launch.cwd).toBe(workspace);
    expect(launch.args.at(-1)).toBe("--no-approve");
    // workspace/.pi 是 Agent 的生成配置，只通过 Agent 提示词层生效一次。
    const systemArgs = launch.args.filter(
      (_arg, index) => launch.args[index - 1] === "--system-prompt",
    );
    expect(systemArgs).toEqual([
      join(agentDir(temp.ctx, "demo"), "workspace", ".pi", "SYSTEM.md"),
    ]);
  });
});
