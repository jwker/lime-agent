import { createApp } from "vue";
import App from "./App.vue";
import { UNAUTHORIZED_EVENT } from "./api/client.js";
import { loginLocationAfterUnauthorized, router } from "./router.js";
import "./styles.css";
import "./styles-agent-icon.css";

window.addEventListener(UNAUTHORIZED_EVENT, () => {
  const current = router.currentRoute.value;
  if (current.path === "/login") return;
  void router.replace(loginLocationAfterUnauthorized(current.fullPath));
});

createApp(App).use(router).mount("#app");
