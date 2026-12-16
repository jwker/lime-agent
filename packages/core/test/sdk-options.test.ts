import {
  mkdir,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadAgent,
  writeAgentConfig,
  type AgentConfig,
} from "../src/config.js";
import { createAgent } from "../src/create.js";
import { resolveSdkSessionConfig } from "../src/chat/sdk-options.js";
import { agentDir } from "../src/paths.js";
import { resolveRunContext } from "../src/run-context.js";
import { assemblePiLaunch } from "../src/runtime/pi-launch.js";
import type { AgentSpec } from "../src/runtime/types.js";
import { createTempRoot } from "./helpers.js";

function specFromConfig(config: AgentConfig): AgentSpec {
  return {
    id: config.id,
    kind: config.kind,
    description: config.description,
    runtime: config.runtime,
    model: config.model,
    thinking: config.thinking,
    tools: [...config.tools],
    prompt: config.prompt,
    promptMode: config.promptMode,
    extensions: [...config.extensions],
    skills: [...config.skills],
  };
}

async function writeUserAuth(userConfigDir: string): Promise<void> {
  await writeFile(
    join(userConfigDir, "auth.json"),
    JSON.stringify({ anthropic: { type: "api_key", key: "test-key" } }),
    "utf8",
  );
}

async function writeAgentResources(
  ctx: Awaited<ReturnType<typeof createTempRoot>>["ctx"],
  id: string,
): Promise<void> {
  const loaded = await loadAgent(ctx, id);
  await mkdir(join(loaded.agentPath, "extensions"), { recursive: true });
  await writeFile(
    join(loaded.agentPath, "extensions", "sample.js"),
    "export default function sampleExtension() {}\n",
    "utf8",
  );
  await mkdir(join(loaded.agentPath, "skills", "helper"), {
    recursive: true,
  });
  await writeFile(
    join(loaded.agentPath, "skills", "helper", "SKILL.md"),
    "---\nname: helper\ndescription: Helper skill for tests\n---\n# Helper\n",
    "utf8",
  );
  await writeAgentConfig(
    loaded.agentPath,
    {
      ...loaded.config,
      extensions: ["extensions/sample.js"],
      skills: ["skills/helper"],
    },
    loaded.unknownFields,
  );
}

async function writeUserResources(userConfigDir: string): Promise<void> {
  await mkdir(join(userConfigDir, "extensions"), { recursive: true });
  await writeFile(
    join(userConfigDir, "extensions", "user-ext.js"),
    "export default function userExtension() {}\n",
    "utf8",
  );
  await mkdir(join(userConfigDir, "skills", "user-skill"), {
    recursive: true,
  });
  await writeFile(
    join(userConfigDir, "skills", "user-skill", "SKILL.md"),
    "---\nname: user-skill\ndescription: User skill for tests\n---\n# User skill\n",
    "utf8",
  );
}

async function setup(options: {
  promptMode?: "append" | "replace";
  tools?: string[];
  model?: string;
} = {}): Promise<{
  temp: Awaited<ReturnType<typeof createTempRoot>>;
  userConfigDir: string;
  workspace: string;
  config: AgentConfig;
}> {
  const temp = await createTempRoot();
  await createAgent(temp.ctx, {
    id: "demo",
    model: options.model ?? "anthropic/claude-sonnet-5",
    thinking: "medium",
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    prompt: "AGENT",
    promptMode: options.promptMode ?? "append",
  });
  const userConfigDir = join(temp.root, "user-pi");
  await mkdir(userConfigDir, { recursive: true });
  await writeUserAuth(userConfigDir);
  const workspace = await realpath(
    join(agentDir(temp.ctx, "demo"), "workspace"),
  );
  const config = (await loadAgent(temp.ctx, "demo")).config;
  return { temp, userConfigDir, workspace, config };
}

function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

function argValues(args: string[], flag: string): string[] {
  return args.flatMap((arg, index) =>
    args[index - 1] === flag ? [arg] : [],
  );
}

describe("resolveSdkSessionConfig", () => {
  it("与命令行启动参数得到相同的模型、推理强度、工具、提示词、资源和会话参数", async () => {
    const { temp, userConfigDir, workspace, config } = await setup();
    await writeAgentResources(temp.ctx, "demo");
    await writeUserResources(userConfigDir);
    await writeFile(
      join(userConfigDir, "APPEND_SYSTEM.md"),
      "USER APPEND\n",
      "utf8",
    );
    await writeFile(
      join(userConfigDir, "SYSTEM.md"),
      "USER SYSTEM\n",
      "utf8",
    );
    const loadedConfig = (await loadAgent(temp.ctx, "demo")).config;
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config: loadedConfig,
      runContext,
      userConfigDir,
    });
    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: specFromConfig(loadedConfig),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env: { PI_CODING_AGENT_DIR: userConfigDir },
    });

    expect(sdkConfig.cwd).toBe(workspace);
    expect(launch.cwd).toBe(sdkConfig.cwd);
    expect(launch.sessionDir).toBe(sdkConfig.sessionDir);
    expect(sdkConfig.modelReference).toBe(loadedConfig.model);
    expect(argValue(launch.args, "--model")).toBe(sdkConfig.modelReference);
    expect(`${sdkConfig.model.provider}/${sdkConfig.model.id}`).toBe(
      sdkConfig.modelReference,
    );
    expect(sdkConfig.provider).toBe("anthropic");
    expect(sdkConfig.modelId).toBe("claude-sonnet-5");
    expect(argValue(launch.args, "--thinking")).toBe(sdkConfig.thinking);
    expect(sdkConfig.thinking).toBe("medium");
    expect(argValue(launch.args, "--tools")?.split(",")).toEqual(
      sdkConfig.tools,
    );
    expect(sdkConfig.noTools).toBeUndefined();
    expect(argValue(launch.args, "--system-prompt")).toBe(
      sdkConfig.systemPrompt,
    );
    expect(argValues(launch.args, "--append-system-prompt")).toEqual(
      sdkConfig.appendSystemPrompts,
    );
    expect(argValues(launch.args, "-e")).toEqual(sdkConfig.extensionPaths);
    expect(argValues(launch.args, "--skill")).toEqual(sdkConfig.skillPaths);
    expect(sdkConfig.systemPrompt).toBe(
      join(userConfigDir, "SYSTEM.md"),
    );
    expect(sdkConfig.appendSystemPrompts).toEqual([
      join(userConfigDir, "APPEND_SYSTEM.md"),
      join(agentDir(temp.ctx, "demo"), "workspace", ".pi", "APPEND_SYSTEM.md"),
    ]);
    expect(argValue(launch.args, "--session-dir")).toBe(
      runContext.sessionDir,
    );
    expect(argValue(launch.args, "--approve")).toBeUndefined();
    expect(launch.args.at(-1)).toBe("--no-approve");
  });

  it("promptMode=replace 使用 Agent 系统提示词，不把 Agent 追加提示词混入", async () => {
    const { temp, userConfigDir, workspace, config } = await setup({
      promptMode: "replace",
    });
    await writeFile(
      join(userConfigDir, "SYSTEM.md"),
      "USER SYSTEM\n",
      "utf8",
    );
    await writeFile(
      join(userConfigDir, "APPEND_SYSTEM.md"),
      "USER APPEND\n",
      "utf8",
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config,
      runContext,
      userConfigDir,
    });

    const agentSystem = join(
      agentDir(temp.ctx, "demo"),
      "workspace",
      ".pi",
      "SYSTEM.md",
    );
    expect(sdkConfig.systemPrompt).toBe(agentSystem);
    expect(sdkConfig.appendSystemPrompts).toEqual([
      join(userConfigDir, "APPEND_SYSTEM.md"),
    ]);
    expect(sdkConfig.resourceLoader.getSystemPrompt()).toBe("AGENT\n");
    expect(sdkConfig.resourceLoader.getAppendSystemPrompt()).toEqual([
      "USER APPEND\n",
    ]);
  });

  it("promptMode=append 按用户、项目、Agent 顺序分层，workspace 运行不加载项目层", async () => {
    const { temp, userConfigDir, workspace, config } = await setup({
      promptMode: "append",
    });
    await writeFile(
      join(userConfigDir, "SYSTEM.md"),
      "USER SYSTEM\n",
      "utf8",
    );
    await writeFile(
      join(userConfigDir, "APPEND_SYSTEM.md"),
      "USER APPEND\n",
      "utf8",
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "approve",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config,
      runContext,
      userConfigDir,
    });

    expect(sdkConfig.projectTrust).toBe("ignore");
    expect(sdkConfig.settingsManager.isProjectTrusted()).toBe(false);
    expect(sdkConfig.systemPrompt).toBe(
      join(userConfigDir, "SYSTEM.md"),
    );
    expect(sdkConfig.appendSystemPrompts).toEqual([
      join(userConfigDir, "APPEND_SYSTEM.md"),
      join(
        agentDir(temp.ctx, "demo"),
        "workspace",
        ".pi",
        "APPEND_SYSTEM.md",
      ),
    ]);
    expect(sdkConfig.resourceLoader.getSystemPrompt()).toBe("USER SYSTEM\n");
    expect(sdkConfig.resourceLoader.getAppendSystemPrompt()).toEqual([
      "USER APPEND\n",
      "AGENT\n",
    ]);
  });

  it("工具列表为空时关闭全部工具", async () => {
    const { temp, userConfigDir, workspace, config } = await setup({
      tools: [],
    });
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config,
      runContext,
      userConfigDir,
    });
    const launch = await assemblePiLaunch({
      ctx: temp.ctx,
      spec: specFromConfig(config),
      mode: "open",
      sessionId: "agent-demo",
      runContext,
      env: { PI_CODING_AGENT_DIR: userConfigDir },
    });

    expect(sdkConfig.tools).toEqual([]);
    expect(sdkConfig.noTools).toBe("all");
    expect(launch.args).toContain("--no-tools");
    expect(launch.args).not.toContain("--tools");
  });

  it("加载用户级提示词和资源，并显式加载 CLI 内置扩展", async () => {
    const { temp, userConfigDir, workspace, config } = await setup();
    await writeAgentResources(temp.ctx, "demo");
    await writeUserResources(userConfigDir);
    await writeFile(
      join(userConfigDir, "settings.json"),
      JSON.stringify({ defaultThinkingLevel: "high" }),
      "utf8",
    );
    const loadedConfig = (await loadAgent(temp.ctx, "demo")).config;
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config: loadedConfig,
      runContext,
      userConfigDir,
    });

    expect(sdkConfig.settingsManager.getGlobalSettings()).toMatchObject({
      defaultThinkingLevel: "high",
    });
    expect(sdkConfig.thinking).toBe("medium");

    const skills = sdkConfig.resourceLoader
      .getSkills()
      .skills.map((skill) => skill.name);
    expect(skills).toContain("helper");
    expect(skills).toContain("user-skill");

    const extensionResult = sdkConfig.resourceLoader.getExtensions();
    const extensionPaths = extensionResult.extensions.map(
      (extension) => extension.path,
    );
    expect(extensionPaths).toEqual(
      expect.arrayContaining([
        join(agentDir(temp.ctx, "demo"), "extensions", "sample.js"),
        join(userConfigDir, "extensions", "user-ext.js"),
        "builtin:codemode",
        "builtin:tool-search",
        "builtin:mcp",
      ]),
    );
    expect(sdkConfig.builtinExtensions).toEqual([
      "codemode",
      "tool-search",
      "mcp",
    ]);

    const toolNames = new Set(
      extensionResult.extensions.flatMap((extension) => [
        ...extension.tools.keys(),
      ]),
    );
    expect(toolNames.has("codemode")).toBe(true);
    expect(toolNames.has("tool_search")).toBe(true);
  });

  it("不把工作目录下的 .pi 生成配置当作项目配置加载", async () => {
    const { temp, userConfigDir, workspace, config } = await setup();
    await writeAgentResources(temp.ctx, "demo");
    const loadedConfig = (await loadAgent(temp.ctx, "demo")).config;
    const workspacePi = join(workspace, ".pi");
    await writeFile(
      join(workspacePi, "settings.json"),
      JSON.stringify({
        defaultTools: ["write"],
        defaultThinkingLevel: "high",
        extensions: ["extensions/project-marker.js"],
      }),
      "utf8",
    );
    await mkdir(join(workspacePi, "extensions"), { recursive: true });
    await writeFile(
      join(workspacePi, "extensions", "project-marker.js"),
      "export default function projectMarker() {}\n",
      "utf8",
    );
    await writeFile(
      join(workspacePi, "SYSTEM.md"),
      "PROJECT SYSTEM\n",
      "utf8",
    );
    await writeFile(
      join(userConfigDir, "SYSTEM.md"),
      "USER SYSTEM\n",
      "utf8",
    );
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config: loadedConfig,
      runContext,
      userConfigDir,
    });

    expect(sdkConfig.settingsManager.isProjectTrusted()).toBe(false);
    expect(sdkConfig.settingsManager.getProjectSettings()).toEqual({});
    expect(sdkConfig.settingsManager.getDefaultTools()).toBeUndefined();
    expect(sdkConfig.systemPrompt).toBe(
      join(userConfigDir, "SYSTEM.md"),
    );
    const extensionPaths = sdkConfig.resourceLoader
      .getExtensions()
      .extensions.map((extension) => extension.path);
    expect(extensionPaths).not.toContain(
      join(workspacePi, "extensions", "project-marker.js"),
    );
    expect(extensionPaths).not.toContain(
      join(workspacePi, "extensions"),
    );
  });

  it("传入项目运行上下文时仍固定使用 workspace 工作目录并忽略项目配置", async () => {
    const { temp, userConfigDir, workspace, config } = await setup();
    const projectDir = join(temp.root, "project");
    await mkdir(join(projectDir, ".pi", "extensions"), { recursive: true });
    await writeFile(
      join(projectDir, ".pi", "settings.json"),
      JSON.stringify({ defaultTools: ["write"] }),
      "utf8",
    );
    await writeFile(
      join(projectDir, ".pi", "extensions", "project-marker.js"),
      "export default function projectMarker() {}\n",
      "utf8",
    );
    await writeFile(
      join(projectDir, ".pi", "SYSTEM.md"),
      "PROJECT SYSTEM\n",
      "utf8",
    );
    await writeFile(
      join(userConfigDir, "SYSTEM.md"),
      "USER SYSTEM\n",
      "utf8",
    );
    const projectRunContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: projectDir,
      projectTrust: "approve",
    });

    const sdkConfig = await resolveSdkSessionConfig({
      ctx: temp.ctx,
      config,
      runContext: projectRunContext,
      userConfigDir,
    });

    expect(sdkConfig.cwd).toBe(workspace);
    expect(sdkConfig.sessionDir).toBe(
      join(agentDir(temp.ctx, "demo"), "sessions"),
    );
    expect(sdkConfig.settingsManager.isProjectTrusted()).toBe(false);
    expect(sdkConfig.settingsManager.getProjectSettings()).toEqual({});
    expect(sdkConfig.systemPrompt).toBe(
      join(userConfigDir, "SYSTEM.md"),
    );
    const extensionPaths = sdkConfig.resourceLoader
      .getExtensions()
      .extensions.map((extension) => extension.path);
    expect(extensionPaths).not.toContain(
      join(await realpath(projectDir), ".pi", "extensions", "project-marker.js"),
    );
  });

  it("模型不存在时返回明确错误且不创建会话文件", async () => {
    const { temp, userConfigDir, workspace, config } = await setup({
      model: "anthropic/no-such-model",
    });
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });
    const sessionsBefore = await readdir(
      join(agentDir(temp.ctx, "demo"), "sessions"),
    );

    await expect(
      resolveSdkSessionConfig({
        ctx: temp.ctx,
        config,
        runContext,
        userConfigDir,
      }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });

    expect(
      await readdir(join(agentDir(temp.ctx, "demo"), "sessions")),
    ).toEqual(sessionsBefore);
  });

  it("模型缺少凭据时返回明确错误且不创建会话文件", async () => {
    const envName = "LIME_TEST_MISSING_MODEL_CREDENTIAL_9F7A";
    delete process.env[envName];
    const { temp, userConfigDir, workspace } = await setup({
      model: "test-provider/test-model",
    });
    await writeFile(
      join(userConfigDir, "models.json"),
      JSON.stringify({
        providers: {
          "test-provider": {
            baseUrl: "http://127.0.0.1:9/v1",
            api: "openai-completions",
            apiKey: `$${envName}`,
            models: [{ id: "test-model" }],
          },
        },
      }),
      "utf8",
    );
    await rm(join(userConfigDir, "auth.json"));
    const config = (await loadAgent(temp.ctx, "demo")).config;
    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "ignore",
    });
    const sessionsBefore = await readdir(
      join(agentDir(temp.ctx, "demo"), "sessions"),
    );

    await expect(
      resolveSdkSessionConfig({
        ctx: temp.ctx,
        config,
        runContext,
        userConfigDir,
      }),
    ).rejects.toMatchObject({ code: "MODEL_CREDENTIALS_MISSING" });

    expect(
      await readdir(join(agentDir(temp.ctx, "demo"), "sessions")),
    ).toEqual(sessionsBefore);
  });
});
