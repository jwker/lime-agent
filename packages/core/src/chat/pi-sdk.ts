import type * as PiSdkTypes from "@earendil-works/pi-coding-agent";

export type PiSdkModule = typeof PiSdkTypes;

let sdkPromise: Promise<PiSdkModule> | undefined;

/**
 * 动态加载 pi SDK。CLI 启动路径不调用该函数，因此不会加载整套 SDK。
 */
export function loadPiSdk(): Promise<PiSdkModule> {
  if (sdkPromise === undefined) {
    sdkPromise = import("@earendil-works/pi-coding-agent").catch((error: unknown) => {
      sdkPromise = undefined;
      throw error;
    });
  }
  return sdkPromise;
}
