import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOOLS,
  RESERVED_SUBCOMMANDS,
  loadAgent,
  loadAgentFromDir,
  normalizeAgentConfig,
  splitModel,
  validateAgentConfig,
  validateAgentId,
  writeAgentConfig,
} from "../src/config.js";
import { LimeError } from "../src/errors.js";
import { agentDir } from "../src/paths.js";
import { createTempRoot, makeConfig, makeDraft } from "./helpers.js";

describe("validateAgentId", () => {
  it.each(["a", "a1", "my-agent", "a-b-c", "1a"])("接受合法 id %s", (id) => {
    expect(() => validateAgentId(id)).not.toThrow();
  });

  it.each(["", ".", "..", "A", "My-Agent", "-a", "a-", "a_b", "a/b", "a b", "a.b"])(
    "拒绝非法 id %j",
    (id) => {
      expect(() => validateAgentId(id)).toThrow(LimeError);
    },
  );

  it("拒绝非字符串 id", () => {
    expect(() => validateAgentId(123)).toThrow(/不能为空/);
  });

  it("拒绝保留字并在提示里列出全部保留字", () => {
    for (const reserved of RESERVED_SUBCOMMANDS) {
      expect(() => validateAgentId(reserved)).toThrow(/与内置子命令同名/);
    }

    let error: unknown;
    try {
      validateAgentId("new");
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(LimeError);
    const hint = (error as LimeError).hint ?? "";
    for (const reserved of RESERVED_SUBCOMMANDS) {
      expect(hint).toContain(reserved);
    }
  });
});

describe("splitModel", () => {
  it("按第一个斜杠拆分模型", () => {
    expect(splitModel("anthropic/claude-sonnet-5")).toEqual({
      provider: "anthropic",
      modelId: "claude-sonnet-5",
    });
  });

  it("允许模型 ID 中包含更多斜杠", () => {
    expect(splitModel("openrouter/anthropic/claude-sonnet-5")).toEqual({
      provider: "openrouter",
      modelId: "anthropic/claude-sonnet-5",
    });
  });

  it.each(["", "claude-sonnet-5", "/claude", "anthropic/", " anthropic/claude", "anthropic/ claude"])(
    "拒绝非法模型 %j",
    (model) => {
      expect(() => splitModel(model)).toThrow(LimeError);
    },
  );
});

describe("normalizeAgentConfig", () => {
  it("补齐默认值并复用 fallbackId", () => {
    const { config, unknownFields } = normalizeAgentConfig({}, "demo");

    expect(config).toMatchObject({
      id: "demo",
      name: "demo",
      description: "",
      thinking: "medium",
      tools: [...DEFAULT_TOOLS],
      promptMode: "append",
      extensions: [],
      skills: [],
      kind: "conversational",
      runtime: "pi-cli",
    });
    expect(config.model).toBeUndefined();
    expect(config.prompt).toBeUndefined();
    expect(unknownFields).toEqual({});
  });

  it("每次返回独立的默认 tools 数组", () => {
    const first = normalizeAgentConfig({}, "one").config.tools;
    const second = normalizeAgentConfig({}, "two").config.tools;

    expect(first).toEqual([...DEFAULT_TOOLS]);
    expect(second).toEqual([...DEFAULT_TOOLS]);
    expect(first).not.toBe(second);
  });

  it("只有 id 缺失时才使用 fallbackId", () => {
    expect(normalizeAgentConfig({ id: "actual" }, "fallback").config.id).toBe(
      "actual",
    );
  });

  it("保留显式空字符串和空数组", () => {
    const { config } = normalizeAgentConfig({
      id: "demo",
      name: "Demo",
      description: "",
      model: "anthropic/claude-sonnet-5",
      thinking: "",
      tools: [],
      prompt: "Prompt",
      promptMode: "replace",
      extensions: [],
      skills: [],
      kind: "tool",
      runtime: "command",
    });

    expect(config.description).toBe("");
    expect(config.thinking).toBe("");
    expect(config.tools).toEqual([]);
    expect(config.promptMode).toBe("replace");
    expect(config.kind).toBe("tool");
    expect(config.runtime).toBe("command");
  });

  it("识别 icon 为已知字段，不把它当作未知字段", () => {
    const { config, unknownFields } = normalizeAgentConfig({
      id: "demo",
      icon: "🦊",
      futureField: true,
    });

    expect(config.icon).toBe("🦊");
    expect(unknownFields).toEqual({ futureField: true });
  });

  it("没有 icon 时不补默认值", () => {
    const { config } = normalizeAgentConfig({ id: "demo" });

    expect(config).not.toHaveProperty("icon");
  });

  it("收集未知字段并跳过危险键", () => {
    const raw = JSON.parse(
      '{"id":"demo","futureField":1,"nested":{"a":1},"__proto__":{"polluted":true},"constructor":"x","prototype":"y"}',
    );

    const { config, unknownFields } = normalizeAgentConfig(raw);

    expect(Object.keys(unknownFields).sort()).toEqual([
      "futureField",
      "nested",
    ]);
    expect((config as unknown as Record<string, unknown>).futureField).toBe(
      undefined,
    );
    expect(({} as Record<string, unknown>).polluted).toBe(undefined);
  });

  it.each([null, [], "text", 1])("拒绝非对象配置 %j", (raw) => {
    expect(() => normalizeAgentConfig(raw)).toThrow(/顶层必须是 JSON 对象/);
  });
});

describe("validateAgentConfig", () => {
  it("通过完整配置并返回成品", () => {
    const draft = makeDraft();
    const { config, warnings } = validateAgentConfig(draft, {
      expectedId: "demo",
    });

    expect(config).toEqual(draft);
    expect(warnings).toEqual([]);
  });

  it("缺少 id、model 或 prompt 时报错", () => {
    const noId = makeDraft();
    delete noId.id;
    expect(() => validateAgentConfig(noId)).toThrow(/缺少必填字段 "id"/);

    expect(() => validateAgentConfig(makeDraft({ model: undefined }))).toThrow(
      /缺少必填字段 "model"/,
    );
    expect(() => validateAgentConfig(makeDraft({ prompt: undefined }))).toThrow(
      /缺少必填字段 "prompt"/,
    );
  });

  it("id 与目录名不一致时报错并指出两个 id", () => {
    expect(() =>
      validateAgentConfig(makeDraft(), { expectedId: "other" }),
    ).toThrow(/id "demo" 与 Agent 目录名 "other" 不一致/);
  });

  it("校验 id 格式和保留字", () => {
    expect(() => validateAgentConfig(makeDraft({ id: "Bad" }))).toThrow(
      /格式非法/,
    );
    expect(() => validateAgentConfig(makeDraft({ id: "new" }))).toThrow(
      /与内置子命令同名/,
    );
  });

  it("校验模型拆分", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ model: "claude-sonnet-5" })),
    ).toThrow(/模型格式非法/);
  });

  it("校验 thinking 枚举", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ thinking: "turbo" })),
    ).toThrow(/字段 "thinking" 必须是以下值之一/);
  });

  it("校验 tools 的元素类型", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ tools: "read" })),
    ).toThrow(/必须是字符串数组/);
    expect(() =>
      validateAgentConfig(makeDraft({ tools: ["read", ""] })),
    ).toThrow(/每个条目都必须是非空字符串/);
    expect(() =>
      validateAgentConfig(makeDraft({ tools: ["read", "   "] })),
    ).toThrow(/每个条目都必须是非空字符串/);
  });

  it("prompt 去掉空白后必须非空", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ prompt: "   \n" })),
    ).toThrow(/字段 "prompt" 不能为空/);
  });

  it("校验 promptMode、kind 和 runtime 枚举", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ promptMode: "merge" })),
    ).toThrow(/字段 "promptMode" 必须是以下值之一/);
    expect(() => validateAgentConfig(makeDraft({ kind: "agent" }))).toThrow(
      /字段 "kind" 必须是以下值之一/,
    );
    expect(() => validateAgentConfig(makeDraft({ runtime: "grpc" }))).toThrow(
      /字段 "runtime" 必须是以下值之一/,
    );
  });

  it("接受落约定目录内的扩展和技能路径", () => {
    const agentPath = "/tmp/lime-agent-test-agent";
    const { config } = validateAgentConfig(
      makeDraft({
        extensions: ["extensions/my-ext.ts", "./extensions/another.ts"],
        skills: ["skills/weekly-report"],
      }),
      { agentPath },
    );

    expect(config.extensions).toEqual([
      "extensions/my-ext.ts",
      "./extensions/another.ts",
    ]);
    expect(config.skills).toEqual(["skills/weekly-report"]);
  });

  it("拒绝逃出约定目录的扩展和技能路径", () => {
    const agentPath = "/tmp/lime-agent-test-agent";

    expect(() =>
      validateAgentConfig(
        makeDraft({ extensions: ["extensions2/my-ext.ts"] }),
        { agentPath },
      ),
    ).toThrow(/不在 extensions\/ 目录内/);
    expect(() =>
      validateAgentConfig(makeDraft({ extensions: ["../outside.ts"] }), {
        agentPath,
      }),
    ).toThrow(/不在 extensions\/ 目录内/);
    expect(() =>
      validateAgentConfig(makeDraft({ extensions: ["/etc/passwd"] }), {
        agentPath,
      }),
    ).toThrow(/必须是相对 Agent 根目录的路径/);
    expect(() =>
      validateAgentConfig(makeDraft({ skills: ["extensions/my-ext.ts"] }), {
        agentPath,
      }),
    ).toThrow(/不在 skills\/ 目录内/);
  });

  it("拒绝空的资源路径条目", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ extensions: [""] })),
    ).toThrow(/每个条目都必须是非空字符串/);
    expect(() =>
      validateAgentConfig(makeDraft({ skills: ["   "] })),
    ).toThrow(/每个条目都必须是非空字符串/);
  });

  it("没有 agentPath 时只检查路径形态", () => {
    const { config } = validateAgentConfig(
      makeDraft({ extensions: ["extensions2/my-ext.ts"] }),
    );

    expect(config.extensions).toEqual(["extensions2/my-ext.ts"]);
  });

  it("校验 inputSchema 和 outputSchema 必须是对象", () => {
    expect(() =>
      validateAgentConfig(makeDraft({ inputSchema: null })),
    ).toThrow(/字段 "inputSchema" 必须是 JSON 对象/);
    expect(() =>
      validateAgentConfig(makeDraft({ inputSchema: [] })),
    ).toThrow(/字段 "inputSchema" 必须是 JSON 对象/);
    expect(() =>
      validateAgentConfig(makeDraft({ outputSchema: "schema" })),
    ).toThrow(/字段 "outputSchema" 必须是 JSON 对象/);
    expect(() =>
      validateAgentConfig(makeDraft({ outputSchema: null })),
    ).toThrow(/字段 "outputSchema" 必须是 JSON 对象/);
    expect(() =>
      validateAgentConfig(makeDraft({ outputSchema: [] })),
    ).toThrow(/字段 "outputSchema" 必须是 JSON 对象/);

    const schema = { type: "object" };
    const { config } = validateAgentConfig(
      makeDraft({ inputSchema: schema, outputSchema: {} }),
    );
    expect(config.inputSchema).toEqual(schema);
    expect(config.outputSchema).toEqual({});
  });

  it("接受并规范化单个 Emoji 字形簇作为 icon", () => {
    const cases: Array<[string, string]> = [
      ["🦊", "🦊"],
      ["  🤖  ", "🤖"],
      ["👨‍👩‍👧‍👦", "👨‍👩‍👧‍👦"],
      ["👍🏽", "👍🏽"],
      ["🇨🇳", "🇨🇳"],
    ];
    for (const [input, expected] of cases) {
      const { config } = validateAgentConfig(makeDraft({ icon: input }));
      expect(config.icon).toBe(expected);
    }
  });

  it("省略 icon 时成品中不包含该字段", () => {
    const { config } = validateAgentConfig(makeDraft());
    expect(config).not.toHaveProperty("icon");
  });

  it.each(["", "   ", "🤖🤖", "a b", 1, null, [], {}])(
    "拒绝非法 icon %j 并指向 icon 字段",
    (icon) => {
      let error: unknown;
      try {
        validateAgentConfig(makeDraft({ icon }));
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(LimeError);
      expect((error as LimeError).message).toContain("icon");
      expect((error as LimeError).code).toBe("INVALID_AGENT_CONFIG");
    },
  );

  it("icon 不产生未知字段警告", () => {
    const { warnings } = validateAgentConfig(makeDraft({ icon: "🦊" }), {}, {});
    expect(warnings).toEqual([]);
  });

  it("为未知字段生成警告", () => {
    const { warnings } = validateAgentConfig(makeDraft(), {}, {
      futureField: 1,
      anotherField: true,
    });

    expect(warnings).toHaveLength(2);
    expect(warnings.some((warning) => warning.includes('"futureField"'))).toBe(
      true,
    );
    expect(warnings.some((warning) => warning.includes('"anotherField"'))).toBe(
      true,
    );
  });

  it("为可疑工具名生成非阻断提示", () => {
    const emptyExtensions = validateAgentConfig(
      makeDraft({ tools: ["reed"] }),
    ).warnings;
    expect(
      emptyExtensions.some(
        (warning) => warning.includes('"reed"') && warning.includes("extensions 为空"),
      ),
    ).toBe(true);

    const withExtensions = validateAgentConfig(
      makeDraft({
        tools: ["reed"],
        extensions: ["extensions/custom.ts"],
      }),
    ).warnings;
    expect(
      withExtensions.some((warning) =>
        warning.includes("名称相近，可能是拼写错误"),
      ),
    ).toBe(true);

    const customTool = validateAgentConfig(
      makeDraft({
        tools: ["custom_tool"],
        extensions: ["extensions/custom.ts"],
      }),
    ).warnings;
    expect(customTool).toEqual([]);
  });
});

describe("loadAgent", () => {
  it("读取配置、补默认值并返回未知字段", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "demo",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
        futureField: true,
      }),
    );

    const loaded = await loadAgent(temp.ctx, "demo");

    expect(loaded.config.name).toBe("demo");
    expect(loaded.config.description).toBe("");
    expect(loaded.config.tools).toEqual([...DEFAULT_TOOLS]);
    expect(loaded.unknownFields).toEqual({ futureField: true });
    expect(
      loaded.warnings.some((warning) => warning.includes("futureField")),
    ).toBe(true);
    expect(loaded.agentPath).toBe(dir);
  });

  it("读取 agent.json 中的 icon，且不把 icon 视为未知字段", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "demo",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
        icon: "🦊",
        futureField: true,
      }),
    );

    const loaded = await loadAgent(temp.ctx, "demo");

    expect(loaded.config.icon).toBe("🦊");
    expect(loaded.unknownFields).toEqual({ futureField: true });
    expect(loaded.warnings).toEqual([
      'agent.json 含未知字段 "futureField"，已原样保留。',
    ]);
  });

  it("agent.json 中的 icon 非法时报出指向 icon 的中文错误", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "demo",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
        icon: "🤖🤖",
      }),
    );

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      /字段 "icon"/,
    );
  });

  it("在读取文件前校验 id", async () => {
    const temp = await createTempRoot();

    await expect(loadAgent(temp.ctx, "Bad")).rejects.toThrow(/格式非法/);
  });

  it("Agent 不存在时报错", async () => {
    const temp = await createTempRoot();

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      /Agent "demo" 不存在/,
    );
  });

  it("配置缺少 id 时报错", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
      }),
    );

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      /缺少必填字段 "id"/,
    );
  });

  it("配置 id 与目录名不一致时报错", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "other",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
      }),
    );

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      /id "other" 与 Agent 目录名 "demo" 不一致/,
    );
  });

  it("JSON 解析失败时输出路径、行和列", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    const configPath = join(dir, "agent.json");
    await writeFile(configPath, '{\n  "id": "demo",\n  bad\n}');

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      `${configPath}:3:3`,
    );
  });

  it("顶层不是对象时报错", async () => {
    const temp = await createTempRoot();
    const dir = agentDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "agent.json"), "[]");

    await expect(loadAgent(temp.ctx, "demo")).rejects.toThrow(
      /顶层必须是 JSON 对象/,
    );
  });

  it("loadAgentFromDir 可省略 expectedId", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "standalone");
    await mkdir(dir);
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "standalone",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
      }),
    );

    const loaded = await loadAgentFromDir(dir);

    expect(loaded.config.id).toBe("standalone");
  });

  it("loadAgentFromDir 传入 expectedId 时比较目录名", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "standalone");
    await mkdir(dir);
    await writeFile(
      join(dir, "agent.json"),
      JSON.stringify({
        id: "standalone",
        model: "anthropic/claude-sonnet-5",
        prompt: "Hi",
      }),
    );

    await expect(loadAgentFromDir(dir, "other")).rejects.toThrow(
      /id "standalone" 与 Agent 目录名 "other" 不一致/,
    );
  });
});

describe("writeAgentConfig", () => {
  it("写入全量字段、schema 和未知字段", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "demo");
    await mkdir(dir);

    const config = makeConfig({
      inputSchema: { type: "object" },
      outputSchema: { type: "string" },
    });
    const unknownFields = JSON.parse(
      '{"futureField":{"a":1},"__proto__":{"polluted":true},"constructor":"skip"}',
    );

    await writeAgentConfig(dir, config, unknownFields);

    const text = await readFile(join(dir, "agent.json"), "utf8");
    expect(text.endsWith("\n")).toBe(true);

    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed).toMatchObject({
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
      inputSchema: { type: "object" },
      outputSchema: { type: "string" },
      futureField: { a: 1 },
    });
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(
      false,
    );
    expect(Object.prototype.hasOwnProperty.call(parsed, "constructor")).toBe(
      false,
    );
    expect(({} as Record<string, unknown>).polluted).toBe(undefined);

    const leftovers = (await readdir(dir)).filter((name) =>
      name.startsWith(".agent.json.tmp-"),
    );
    expect(leftovers).toEqual([]);
  });

  it("写入 icon，未设置时不写入该字段", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "demo");
    await mkdir(dir);
    await writeAgentConfig(dir, makeConfig({ icon: "🦊" }));
    const parsed = JSON.parse(
      await readFile(join(dir, "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(parsed.icon).toBe("🦊");

    const noIconDir = join(temp.root, "no-icon");
    await mkdir(noIconDir);
    await writeAgentConfig(noIconDir, makeConfig());
    const noIconParsed = JSON.parse(
      await readFile(join(noIconDir, "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(noIconParsed, "icon")).toBe(
      false,
    );
  });

  it("未知字段不能覆盖已知字段", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "demo");
    await mkdir(dir);

    await writeAgentConfig(dir, makeConfig(), { id: "hacked" });

    const parsed = JSON.parse(
      await readFile(join(dir, "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(parsed.id).toBe("demo");
  });

  it("写入失败时删除临时文件", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "demo");
    await mkdir(join(dir, "agent.json"), { recursive: true });

    await expect(writeAgentConfig(dir, makeConfig())).rejects.toBeInstanceOf(
      LimeError,
    );

    const names = await readdir(dir);
    expect(names).toEqual(["agent.json"]);
  });
});
