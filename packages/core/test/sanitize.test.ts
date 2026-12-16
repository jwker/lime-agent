import { describe, expect, it } from "vitest";
import { LimeError, sanitizeChatError, sanitizeChatErrorMessage } from "../src/index.js";

describe("sanitizeChatErrorMessage", () => {
  it("隐藏显式路径和带空格的服务器路径，不留下路径片段", () => {
    const message = sanitizeChatErrorMessage(
      "失败 /Users/jiang/Library/Application Support/demo/secret",
      { paths: ["/Users/jiang/Library/Application Support/demo"] },
    );
    expect(message).toContain("[已隐藏路径]");
    expect(message).not.toContain("Support");
    expect(message).not.toContain("secret");
  });

  it("只有服务器路径时仍保留错误说明", () => {
    expect(
      sanitizeChatErrorMessage("/tmp/workspace", {
        paths: ["/tmp/workspace"],
      }),
    ).toBe("[已隐藏路径]");
  });

  it("隐藏单段绝对路径和普通绝对路径", () => {
    const message = sanitizeChatErrorMessage("读取 /root 与 /etc/secret 失败");
    expect(message).not.toContain("/root");
    expect(message).not.toContain("/etc/secret");
    expect(message).toContain("读取");
    expect(message).toContain("失败");
  });

  it("隐藏认证头、Cookie 和环境变量凭据", () => {
    const message = sanitizeChatErrorMessage(
      "Authorization: token abcdef123456\nSet-Cookie: session=abcdef123456; Path=/\nCookie: session=abcdef123456",
      { env: { OPENAI_API_KEY: "env-secret-123456" } },
    );
    expect(message).not.toContain("abcdef123456");
    expect(message).not.toContain("env-secret-123456");
    expect(message).not.toContain("Path=/");
  });

  it("隐藏 URL 内嵌凭据和赋值形式凭据", () => {
    const message = sanitizeChatErrorMessage(
      "https://user:password@example.com?token=secret-token-123&api_key=abc12345",
    );
    expect(message).not.toContain("password");
    expect(message).not.toContain("secret-token-123");
    expect(message).not.toContain("abc12345");
  });
});

describe("sanitizeChatError", () => {
  it("脱敏 LimeError 的消息和提示且不保留原始 cause", () => {
    const secret = "sk-secret-123456";
    const original = new LimeError(`失败 ${secret} /tmp/workspace/auth.json`, {
      code: "DEMO_FAILED",
      hint: `检查 ${secret}`,
      cause: new Error(`原始 ${secret}`),
    });
    const sanitized = sanitizeChatError(original, {
      paths: ["/tmp/workspace"],
      env: { API_KEY: secret },
    });
    expect(sanitized).toBeInstanceOf(LimeError);
    expect(sanitized.message).not.toContain(secret);
    expect(sanitized.message).not.toContain("/tmp/workspace");
    expect((sanitized as LimeError).hint).not.toContain(secret);
    expect((sanitized as Error).cause).toBeUndefined();
    expect((sanitized as LimeError).code).toBe("DEMO_FAILED");
  });
});
