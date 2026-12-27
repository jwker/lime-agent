import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { hasToken } from "./composables/useToken.js";
import AgentCreateView from "./views/AgentCreateView.vue";
import AgentDetailView from "./views/AgentDetailView.vue";
import AgentEditView from "./views/AgentEditView.vue";
import AgentManagementEmptyView from "./views/AgentManagementEmptyView.vue";
import AgentManagementView from "./views/AgentManagementView.vue";
import ChatView from "./views/ChatView.vue";
import LoginView from "./views/LoginView.vue";
import SessionHomeView from "./views/SessionHomeView.vue";
import TrashView from "./views/TrashView.vue";
import WorkspaceFilesView from "./views/WorkspaceFilesView.vue";

export const routes: RouteRecordRaw[] = [
  {
    path: "/login",
    name: "login",
    component: LoginView,
    meta: { public: true },
  },
  {
    path: "/",
    name: "chat-home",
    component: SessionHomeView,
  },
  {
    path: "/trash",
    name: "trash",
    component: TrashView,
  },
  {
    path: "/agents/direct-model",
    redirect: "/agents/direct-model/chat",
  },
  {
    path: "/agents/direct-model/edit",
    redirect: "/agents/direct-model/chat",
  },
  {
    path: "/agents/direct-model/files",
    redirect: "/agents/direct-model/chat",
  },
  {
    path: "/agents/:id/chat",
    name: "agent-chat",
    component: ChatView,
  },
  {
    path: "/agents/:id/chat/:sessionId",
    name: "agent-chat-session",
    component: ChatView,
  },
  {
    path: "/agents/:id/files",
    name: "agent-files",
    component: WorkspaceFilesView,
  },
  {
    path: "/agents",
    component: AgentManagementView,
    children: [
      {
        path: "",
        name: "agents-empty",
        component: AgentManagementEmptyView,
      },
      {
        path: "new",
        name: "agent-create",
        component: AgentCreateView,
      },
      {
        path: ":id/edit",
        name: "agent-edit",
        component: AgentEditView,
      },
      {
        path: ":id",
        name: "agent-detail",
        component: AgentDetailView,
      },
    ],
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
