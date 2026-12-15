import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { describe, expect, it } from "vitest";
import { resolveServerToken } from "../src/token.js";

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "lime-token-test-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

describe("resolveServerToken", () => {
  it("命令行参数优先于环境变量和令牌文件", async () => {
    const root = await tempRoot();
    const filePath = join(root, "server-token");
    await writeFile(filePath, "file-token\n", "utf8");

    const result = await resolveServerToken(root, {
      token: "option-token",
      env: { LIME_TOKEN: "env-token" },
    });

    expect(result).toEqual({
      token: "option-token",
      source: "option",
      created: false,
      filePath,
    });
    expect(await readFile(filePath, "utf8")).toBe("file-token\n");
  });

  it("环境变量优先于令牌文件", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "server-token"), "file-token\n", "utf8");

    const result = await resolveServerToken(root, {
      env: { LIME_TOKEN: "env-token" },
    });

    expect(result).toMatchObject({
      token: "env-token",
      source: "env",
      created: false,
    });
  });

  it("没有配置令牌时生成新令牌、保存到文件并仅允许当前用户读写", async () => {
    const root = await tempRoot();
    const result = await resolveServerToken(root, { env: {} });

    expect(result.source).toBe("file");
    expect(result.created).toBe(true);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const filePath = join(root, "server-token");
    expect(result.filePath).toBe(filePath);
    expect(await readFile(filePath, "utf8")).toBe(`${result.token}\n`);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
  });

  it("令牌文件为空时重新生成并设置权限", async () => {
    const root = await tempRoot();
    const filePath = join(root, "server-token");
    await writeFile(filePath, "  \n", { encoding: "utf8", mode: 0o644 });

    const result = await resolveServerToken(root, { env: {} });

    expect(result.created).toBe(true);
    expect(await readFile(filePath, "utf8")).toBe(`${result.token}\n`);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
  });

  it("令牌文件已存在时去除空白并复用", async () => {
    const root = await tempRoot();
    const filePath = join(root, "server-token");
    await writeFile(filePath, "  existing-token  \n", "utf8");

    const result = await resolveServerToken(root, { env: {} });

    expect(result).toEqual({
      token: "existing-token",
      source: "file",
      created: false,
      filePath,
    });
  });

  it("复用已有令牌文件时收紧文件权限", async () => {
    const root = await tempRoot();
    const filePath = join(root, "server-token");
    await writeFile(filePath, "existing-token\n", {
      encoding: "utf8",
      mode: 0o644,
    });

    await resolveServerToken(root, { env: {} });

    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
  });
});
