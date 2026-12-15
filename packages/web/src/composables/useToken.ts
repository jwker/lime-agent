export const TOKEN_STORAGE_KEY = "lime.token";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  try {
    const raw = storage()?.getItem(TOKEN_STORAGE_KEY) ?? null;
    if (raw === null) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    storage()?.setItem(TOKEN_STORAGE_KEY, token.trim());
  } catch {
    // 浏览器禁用本地存储时由调用方通过 getToken 校验并提示。
  }
}

export function clearToken(): void {
  try {
    storage()?.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // 无法访问本地存储时视为没有可清理的令牌。
  }
}

export function hasToken(): boolean {
  return getToken() !== null;
}
