import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertResourcePaths,
  validateAgentConfig,
} from "../src/core/config.js";
import { createTempRoot, makeConfig, makeDraft } from "./helpers.js";

describe("assertResourcePaths", () => {
  it("接受存在的扩展和技能路径", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "agent");
    await mkdir(join(agentPath, "extensions"), { recursive: true });
    await writeFile(join(agentPath, "extensions", "my-ext.ts"), "export {};");
    await mkdir(join(agentPath, "skills", "weekly-report"), { recursive: true });
    await writeFile(
      join(agentPath, "skills", "weekly-report", "SKILL.md"),
      "# Weekly",
    );

    const { config } = validateAgentConfig(
      makeDraft({
        extensions: ["extensions/my-ext.ts"],
        skills: ["skills/weekly-report"],
      }),
      { agentPath },
    );

    await expect(assertResourcePaths(agentPath, config)).resolves.toBe(
      undefined,
    );
  });

  it("空的资源列表不要求目录存在", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "empty-agent");
    await mkdir(agentPath);

    const config = makeConfig({}, agentPath);

    await expect(assertResourcePaths(agentPath, config)).resolves.toBe(
      undefined,
    );
  });

  it("扩展文件不存在时报错并指出路径", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "agent");
    await mkdir(join(agentPath, "extensions"), { recursive: true });

    const { config } = validateAgentConfig(
      makeDraft({ extensions: ["extensions/missing.ts"] }),
      { agentPath },
    );
    const missing = join(agentPath, "extensions", "missing.ts");

    await expect(assertResourcePaths(agentPath, config)).rejects.toThrow(
      new RegExp(`扩展路径不存在：${escapeRegExp(missing)}`),
    );
  });

  it("技能文件不存在时报错", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "agent");
    await mkdir(join(agentPath, "skills"), { recursive: true });

    const { config } = validateAgentConfig(
      makeDraft({ skills: ["skills/missing"] }),
      { agentPath },
    );

    await expect(assertResourcePaths(agentPath, config)).rejects.toThrow(
      /技能路径不存在/,
    );
  });

  it("拒绝通过符号链接逃出 extensions/ 的路径", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "agent");
    await mkdir(join(agentPath, "extensions"), { recursive: true });
    const outside = join(temp.root, "outside.ts");
    await writeFile(outside, "export {};");
    await symlink(outside, join(agentPath, "extensions", "evil.ts"));

    const { config } = validateAgentConfig(
      makeDraft({ extensions: ["extensions/evil.ts"] }),
      { agentPath },
    );

    await expect(assertResourcePaths(agentPath, config)).rejects.toThrow(
      /符号链接逃出了 extensions\//,
    );
  });

  it("Agent 目录本身是符号链接时可以正常检查", async () => {
    const temp = await createTempRoot();
    const realAgent = join(temp.root, "real-agent");
    await mkdir(join(realAgent, "extensions"), { recursive: true });
    await writeFile(join(realAgent, "extensions", "my-ext.ts"), "export {};");

    const linkedAgent = join(temp.root, "linked-agent");
    await symlink(realAgent, linkedAgent, "dir");

    const { config } = validateAgentConfig(
      makeDraft({ extensions: ["extensions/my-ext.ts"] }),
      { agentPath: linkedAgent },
    );

    await expect(assertResourcePaths(linkedAgent, config)).resolves.toBe(
      undefined,
    );
  });

  it("拒绝 extensions2 前缀碰撞路径", async () => {
    const temp = await createTempRoot();
    const agentPath = join(temp.root, "agent");
    await mkdir(join(agentPath, "extensions"), { recursive: true });
    await mkdir(join(agentPath, "extensions2"), { recursive: true });
    await writeFile(join(agentPath, "extensions2", "my-ext.ts"), "export {};");

    // 结构校验省略 agentPath 时只检查路径形态，故意放进错误目录。
    const { config } = validateAgentConfig(
      makeDraft({ extensions: ["extensions2/my-ext.ts"] }),
    );

    await expect(assertResourcePaths(agentPath, config)).rejects.toThrow(
      /不在 extensions\/ 目录内/,
    );
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
