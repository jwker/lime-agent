import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli/args.js";
import { LimeError } from "@lime/core";

describe("parseArgs", () => {
  it("无参数、--help 和 --version", () => {
    expect(parseArgs([])).toEqual({ kind: "help" });
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["-h"])).toEqual({ kind: "help" });
    expect(parseArgs(["--version"])).toEqual({ kind: "version" });
    expect(parseArgs(["-v"])).toEqual({ kind: "version" });
  });

  it("解析 new 的选项", () => {
    expect(
      parseArgs([
        "new",
        "demo",
        "--name",
        "Demo",
        "--description",
        "说明",
        "--model",
        "anthropic/claude-sonnet-5",
        "--thinking",
        "high",
        "--tools",
        "read, bash",
        "--prompt",
        "你好",
        "--prompt-file",
        "prompt.md",
        "--config",
        "agent.json",
      ]),
    ).toEqual({
      kind: "new",
      id: "demo",
      options: {
        name: "Demo",
        description: "说明",
        model: "anthropic/claude-sonnet-5",
        thinking: "high",
        tools: ["read", "bash"],
        prompt: "你好",
        promptFile: "prompt.md",
        config: "agent.json",
      },
    });
  });

  it("new 允许 id 放在选项之后", () => {
    expect(
      parseArgs(["new", "--model", "p/m", "demo", "--prompt", "hi"]),
    ).toMatchObject({ kind: "new", id: "demo" });
  });

  it("new 的 --tools 空串表示空数组", () => {
    expect(parseArgs(["new", "demo", "--tools", ""])).toMatchObject({
      kind: "new",
      options: { tools: [] },
    });
  });

  it.each([
    [["new"], /需要且只能提供一个 Agent id/],
    [["new", "a", "b"], /需要且只能提供一个 Agent id/],
    [["new", "demo", "--unknown"], /new 不支持选项/],
    [["new", "demo", "--name"], /选项 --name 需要一个值/],
  ])("new 参数错误 %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(LimeError);
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it("解析 copy", () => {
    expect(parseArgs(["copy", "old", "new", "--name", "新名称"])).toEqual({
      kind: "copy",
      sourceId: "old",
      targetId: "new",
      name: "新名称",
    });
    expect(parseArgs(["copy", "old", "new"])).toEqual({
      kind: "copy",
      sourceId: "old",
      targetId: "new",
    });
  });

  it.each([
    [["copy"], /需要源 Agent id 和目标 Agent id/],
    [["copy", "old"], /需要源 Agent id 和目标 Agent id/],
    [["copy", "a", "b", "c"], /需要源 Agent id 和目标 Agent id/],
    [["copy", "a", "b", "--bad"], /copy 不支持选项/],
    [["copy", "a", "b", "--name"], /选项 --name 需要一个值/],
  ])("copy 参数错误 %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it("解析 agents 与单 id 子命令", () => {
    expect(parseArgs(["agents"])).toEqual({ kind: "agents" });
    expect(parseArgs(["show", "demo"])).toEqual({ kind: "show", id: "demo" });
    expect(parseArgs(["edit", "demo"])).toEqual({ kind: "edit", id: "demo" });
    expect(parseArgs(["sync", "demo"])).toEqual({ kind: "sync", id: "demo" });
    expect(parseArgs(["remove", "demo"])).toEqual({
      kind: "remove",
      id: "demo",
    });
  });

  it.each([
    [["agents", "x"], /agents 不接受参数/],
    [["show"], /show 需要且只能提供一个 Agent id/],
    [["show", "a", "b"], /show 需要且只能提供一个 Agent id/],
    [["edit", "demo", "--bad"], /edit 不接受选项/],
  ])("单 id 子命令参数错误 %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it("解析运行参数", () => {
    expect(parseArgs(["demo"])).toEqual({
      kind: "run",
      id: "demo",
      mode: "open",
      newSession: false,
      list: false,
      json: false,
      here: false,
    });

    expect(parseArgs(["demo", "--new"])).toMatchObject({
      kind: "run",
      newSession: true,
    });

    expect(parseArgs(["demo", "--list", "--json"])).toMatchObject({
      kind: "run",
      list: true,
      json: true,
    });

    expect(parseArgs(["demo", "--session", "s1"])).toMatchObject({
      kind: "run",
      sessionId: "s1",
    });
  });

  it("解析 --here 并允许与运行模式组合", () => {
    expect(parseArgs(["demo", "--here"])).toMatchObject({
      kind: "run",
      here: true,
    });
    expect(parseArgs(["demo", "--here", "--new"])).toMatchObject({
      kind: "run",
      here: true,
      newSession: true,
    });
    expect(parseArgs(["demo", "--here", "--list"])).toMatchObject({
      kind: "run",
      here: true,
      list: true,
    });
    expect(parseArgs(["demo", "--here", "-p", "hi"])).toMatchObject({
      kind: "run",
      here: true,
      mode: "invoke",
      task: "hi",
    });
    expect(
      parseArgs(["demo", "--here", "--session", "s1"]),
    ).toMatchObject({
      kind: "run",
      here: true,
      sessionId: "s1",
    });
  });

  it("组合任务文本和 --", () => {
    expect(parseArgs(["demo", "-p", "hello", "world"])).toMatchObject({
      kind: "run",
      mode: "invoke",
      task: "hello world",
    });

    expect(parseArgs(["demo", "-p", "--", "- 开头", "--x"])).toMatchObject({
      kind: "run",
      mode: "invoke",
      task: "- 开头 --x",
    });
  });

  it.each([
    [["demo", "--new", "--list"], /--new 与 --list/],
    [["demo", "--new", "-p"], /--new 与 --list/],
    [["demo", "--new", "--session", "s"], /--new 与 --list/],
    [["demo", "--list", "-p"], /--list 与 -p/],
    [["demo", "--json"], /--json 只能和 --list/],
    [["demo", "--unknown"], /未知选项/],
  ])("运行参数冲突或未知选项 %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it("第一个参数是选项时直接报错", () => {
    expect(() => parseArgs(["--unknown"])).toThrow(/未知选项/);
  });

  it("serve 使用默认监听参数", () => {
    expect(parseArgs(["serve"])).toEqual({
      kind: "serve",
      host: "0.0.0.0",
      port: 8787,
    });
  });

  it("serve 解析显式参数", () => {
    expect(
      parseArgs([
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        "9000",
        "--token",
        "secret",
      ]),
    ).toEqual({
      kind: "serve",
      host: "127.0.0.1",
      port: 9000,
      token: "secret",
    });
  });

  it.each([
    [["serve", "extra"], /serve 不接受位置参数/],
    [["serve", "--unknown"], /serve 不支持选项/],
    [["serve", "--port"], /选项 --port 需要一个值/],
    [["serve", "--port", "0"], /1 到 65535/],
    [["serve", "--port", "65536"], /1 到 65535/],
    [["serve", "--port", "abc"], /1 到 65535/],
    [["serve", "--port", "80.5"], /1 到 65535/],
    [["serve", "--host", "  "], /--host 不能为空/],
    [["serve", "--token", "  "], /--token 不能为空/],
  ])("serve 参数错误 %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(LimeError);
    expect(() => parseArgs(argv)).toThrow(message);
  });
});
