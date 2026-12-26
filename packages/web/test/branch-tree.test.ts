import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { ChatTreeNode } from "../src/api/chat-types.js";
import ChatBranchTree from "../src/components/ChatBranchTree.vue";

function user(
  entryId: string,
  text: string,
  flags: Partial<ChatTreeNode> = {},
  children: ChatTreeNode[] = [],
): ChatTreeNode {
  return {
    entryId,
    kind: "user_message",
    text,
    createdAt: "2026-12-15T09:30:00.000Z",
    isActive: false,
    isCurrent: false,
    children,
    ...flags,
  };
}

function assistant(
  entryId: string,
  text: string,
  flags: Partial<ChatTreeNode> = {},
  children: ChatTreeNode[] = [],
): ChatTreeNode {
  return {
    entryId,
    kind: "assistant_message",
    text,
    createdAt: "2026-12-15T09:30:01.000Z",
    isActive: false,
    isCurrent: false,
    children,
    ...flags,
  };
}

function roots(): ChatTreeNode[] {
  return [
    user("u1", "第一个问题", { isActive: true }, [
      assistant("a1", "第一段回答", { isActive: true }, [
        user("u2", "第二个问题", {}, [
          assistant("a2a", "第二条分支回答", {}),
        ]),
        user("u3", "换个问法", { isActive: true }, [
          assistant("a3", "第三条分支回答", { isActive: true, isCurrent: true }),
        ]),
      ]),
    ]),
  ];
}

function mountTree(showProcess = false) {
  return mount(ChatBranchTree, {
    props: {
      roots: roots(),
      status: "ready" as const,
      error: null,
      showProcess,
      busy: false,
      running: false,
    },
    attachTo: document.body,
  });
}

describe("ChatBranchTree", () => {
  it("按紧凑树形渲染节点、角色标签、当前节点和切出新会话按钮", () => {
    const wrapper = mountTree();
    const rows = wrapper.findAll("[data-branch-node]");
    expect(rows.map((row) => row.attributes("data-branch-node"))).toEqual([
      "u1",
      "a1",
      "u2",
      "a2a",
      "u3",
      "a3",
    ]);
    expect(rows.map((row) => row.attributes("data-branch-level"))).toEqual([
      "0",
      "0",
      "1",
      "1",
      "1",
      "1",
    ]);

    const current = wrapper.find('[data-branch-node="a3"]');
    expect(current.attributes("data-branch-current")).toBe("true");
    expect(current.classes()).toContain("is-current");
    expect(current.find(".chat-branch-current").text()).toBe("当前");
    expect(wrapper.find('[data-branch-node="u1"] .chat-branch-role').text()).toBe(
      "用户",
    );
    expect(wrapper.find('[data-branch-node="a1"] .chat-branch-role').text()).toBe(
      "助手",
    );
    expect(wrapper.findAll("[data-branch-fork]")).toHaveLength(3);
    expect(
      wrapper.find('[data-branch-node="u2"] [data-branch-fork]').attributes(
        "data-branch-fork-entry",
      ),
    ).toBe("u2");
    expect(
      wrapper.find('[data-branch-node="a1"] [data-branch-fork]').exists(),
    ).toBe(false);
    expect(wrapper.find("[data-branch-legend]").exists()).toBe(true);
  });

  it("折叠分支头后隐藏后代并显示隐藏数量，再次点击恢复", async () => {
    const wrapper = mountTree();
    const u2 = wrapper.find('[data-branch-node="u2"]');
    const collapse = u2.find("[data-branch-collapse]");
    expect(collapse.attributes("aria-expanded")).toBe("true");

    await collapse.trigger("click");
    expect(wrapper.find('[data-branch-node="a2a"]').exists()).toBe(false);
    expect(wrapper.find('[data-branch-node="u3"]').exists()).toBe(true);
    const collapsed = wrapper.find('[data-branch-node="u2"]');
    expect(collapsed.attributes("data-branch-collapsed")).toBe("true");
    expect(collapsed.attributes("data-branch-hidden-count")).toBe("1");
    expect(collapsed.find(".chat-branch-count").text()).toBe("· 1");
    expect(
      collapsed.find("[data-branch-collapse]").attributes("aria-expanded"),
    ).toBe("false");
    expect(collapsed.find(".chat-branch-preview").exists()).toBe(false);

    await collapsed.find("[data-branch-collapse]").trigger("click");
    expect(wrapper.find('[data-branch-node="a2a"]').exists()).toBe(true);
    expect(
      wrapper.find('[data-branch-node="u2"]').attributes("data-branch-collapsed"),
    ).toBe("false");
  });

  it("切出新会话、切换节点与过程项开关触发对应事件", async () => {
    const wrapper = mountTree();
    await wrapper
      .find('[data-branch-node="u1"] [data-branch-fork]')
      .trigger("click");
    expect(wrapper.emitted("fork")).toEqual([["u1"]]);

    await wrapper.find('[data-branch-node="u2"] .chat-branch-row-button').trigger("click");
    expect(wrapper.emitted("select")).toEqual([["u2", true]]);

    await wrapper.find('[data-branch-node="a2a"]').trigger("click");
    expect(wrapper.emitted("select")?.at(-1)).toEqual(["a2a", false]);

    await wrapper.find("[data-branch-process-toggle]").setValue(true);
    expect(wrapper.emitted("toggleProcess")).toEqual([[true]]);
  });

  it("保留加载、错误与空树状态", () => {
    const loading = mount(ChatBranchTree, {
      props: {
        roots: [],
        status: "loading" as const,
        error: null,
        showProcess: false,
      },
    });
    expect(loading.text()).toContain("正在加载分支树");

    const empty = mount(ChatBranchTree, {
      props: {
        roots: [],
        status: "ready" as const,
        error: null,
        showProcess: false,
      },
    });
    expect(empty.find("[data-branch-tree-empty]").exists()).toBe(true);

    const failed = mount(ChatBranchTree, {
      props: {
        roots: [],
        status: "error" as const,
        error: { message: "读取失败", hint: "稍后重试" },
        showProcess: false,
      },
    });
    expect(failed.text()).toContain("读取失败");
    expect(failed.find("[data-branch-tree-retry]").exists()).toBe(true);
  });
});
