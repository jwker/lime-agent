import type { Router } from "vue-router";

function hasInAppHistory(router: Router): boolean {
  const state = router.options.history.state as { back?: unknown } | null;
  return typeof state?.back === "string" && state.back.length > 0;
}

export function goBackOr(router: Router, fallback: string): void {
  if (hasInAppHistory(router)) {
    router.back();
    return;
  }
  void router.replace(fallback);
}
