import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { hasToken } from "./composables/useToken.js";
import HomeView from "./views/HomeView.vue";
import LoginView from "./views/LoginView.vue";

export const routes: RouteRecordRaw[] = [
  {
    path: "/login",
    name: "login",
    component: LoginView,
    meta: { public: true },
  },
  {
    path: "/",
    name: "home",
    component: HomeView,
  },
  {
    path: "/:pathMatch(.*)*",
    redirect: "/",
  },
];

export function createAppRouter() {
  const router = createRouter({
    history: createWebHistory(),
    routes,
  });

  router.beforeEach((to) => {
    if (to.meta.public === true || hasToken()) {
      return true;
    }
    return {
      path: "/login",
      query: to.fullPath === "/" ? {} : { redirect: to.fullPath },
    };
  });

  return router;
}

export function loginLocationAfterUnauthorized(fullPath: string) {
  return {
    path: "/login",
    query: fullPath !== "/" ? { redirect: fullPath } : {},
  };
}

export const router = createAppRouter();
