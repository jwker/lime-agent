import { stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createContext } from "../src/core/context.js";
import { LimeError } from "../src/core/errors.js";
import { ensureRoot } from "../src/core/paths.js";
import { createTempRoot } from "./helpers.js";

describe("createContext", () => {
  it("使用 LIME_ROOT 并解析为绝对路径", () => {
    const ctx = createContext({ LIME_ROOT: "relative/lime-root" });

    expect(ctx.root).toBe(resolve("relative/lime-root"));
    expect(ctx.ownerId).toBe("local");
  });

  it("LIME_ROOT 为空或只有空白时回退默认目录", () => {
    const expected = resolve(join(homedir(), ".lime-agent"));

    expect(createContext({}).root).toBe(expected);
    expect(createContext({ LIME_ROOT: "" }).root).toBe(expected);
    expect(createContext({ LIME_ROOT: "   " }).root).toBe(expected);
  });

  it("不展开 ~", () => {
    const ctx = createContext({ LIME_ROOT: "~/lime-root" });

    expect(ctx.root).toBe(resolve("~/lime-root"));
    expect(ctx.root).not.toBe(join(homedir(), "lime-root"));
  });

  it("只解析路径，不创建目录", async () => {
    const temp = await createTempRoot();
    const root = join(temp.root, "missing-root");

    const ctx = createContext({ LIME_ROOT: root });

    expect(ctx.root).toBe(root);
    await expect(stat(root)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("根路径是普通文件时 ensureRoot 报 LimeError", async () => {
    const temp = await createTempRoot();
    const root = join(temp.root, "file-root");
    await writeFile(root, "not a directory");

    const ctx = createContext({ LIME_ROOT: root });

    const error = await ensureRoot(ctx).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LimeError);
    expect((error as LimeError).hint).toContain("LIME_ROOT");
  });
});
