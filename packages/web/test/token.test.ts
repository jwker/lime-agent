import { beforeEach, describe, expect, it } from "vitest";
import {
  clearToken,
  getToken,
  hasToken,
  setToken,
  TOKEN_STORAGE_KEY,
} from "../src/composables/useToken.js";

describe("useToken", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("使用 lime.token 作为存储键名", () => {
    expect(TOKEN_STORAGE_KEY).toBe("lime.token");

    setToken("abc");

    expect(window.localStorage.getItem("lime.token")).toBe("abc");
    expect(getToken()).toBe("abc");
    expect(hasToken()).toBe(true);
  });

  it("清除令牌后不再视为已登录", () => {
    setToken("abc");
    clearToken();

    expect(getToken()).toBeNull();
    expect(hasToken()).toBe(false);
  });

  it("空白令牌视为不存在", () => {
    window.localStorage.setItem("lime.token", "   ");

    expect(getToken()).toBeNull();
    expect(hasToken()).toBe(false);
  });
});
