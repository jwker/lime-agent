import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { createTempRoot } from "./helpers.js";

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const cliDir = fileURLToPath(new URL("../../cli", import.meta.url));

async function writeBlocker(root: string): Promise<string> {
  const path = join(root, "block-pi-sdk.mjs");
  await writeFile(
    path,
    `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "@earendil-works/pi-coding-agent" ||
      specifier.startsWith("@earendil-works/pi-coding-agent/")
    ) {
      throw new Error("unexpected SDK load: " + specifier);
    }
    return nextResolve(specifier, context);
  },
});
`,
    "utf8",
  );
  return path;
}

describe("pi SDK 动态加载", () => {
  it("命令行启动和核心入口不会加载 pi SDK", async () => {
    const temp = await createTempRoot();
    const blocker = await writeBlocker(temp.root);

    const coreIndex = pathToFileURL(
      fileURLToPath(new URL("../src/index.ts", import.meta.url)),
    ).href;
    const launchConfig = pathToFileURL(
      fileURLToPath(new URL("../src/runtime/pi-launch.ts", import.meta.url)),
    ).href;
    const coreResult = await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        blocker,
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(coreIndex)}); await import(${JSON.stringify(launchConfig)}); console.log("ok");`,
      ],
      { cwd: repoRoot },
    );
    expect(coreResult.stdout.trim()).toBe("ok");

    const cliResult = await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        blocker,
        "src/cli.ts",
        "--version",
      ],
      {
        cwd: cliDir,
        env: { ...process.env, LIME_ROOT: join(temp.root, "lime-root") },
      },
    );
    expect(cliResult.stdout).toMatch(/^lime \d/);
  });

  it("loadPiSdk 通过动态 import 加载 SDK", async () => {
    const temp = await createTempRoot();
    const blocker = await writeBlocker(temp.root);
    const piSdk = pathToFileURL(
      fileURLToPath(new URL("../src/chat/pi-sdk.ts", import.meta.url)),
    ).href;

    const result = await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        blocker,
        "--input-type=module",
        "-e",
        `const sdk = await import(${JSON.stringify(piSdk)}); try { await sdk.loadPiSdk(); console.log("loaded"); } catch (error) { console.log(String(error)); }`,
      ],
      { cwd: repoRoot },
    );
    expect(result.stdout).toContain(
      "unexpected SDK load: @earendil-works/pi-coding-agent",
    );
  });
});
