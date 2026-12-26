import type { ChatTreeNode } from "../api/chat-types.js";

export interface BranchTreeEdge {
  id: string;
  fromRowId: string;
  toRowId: string;
  fromLane: number;
  toLane: number;
  active: boolean;
}

export interface BranchTreeDisplayRow {
  id: string;
  entryId: string;
  node: ChatTreeNode;
  lane: number;
  isBranchHead: boolean;
  isCollapsed: boolean;
  hiddenCount: number;
}

export interface BranchTreeGraph {
  rows: BranchTreeDisplayRow[];
  edges: BranchTreeEdge[];
  maxLane: number;
}

export interface BranchTreeTextContent {
  title: string;
  preview: string | null;
}

export function collectCollapsibleEntryIds(
  roots: readonly ChatTreeNode[],
): Set<string> {
  const ids = new Set<string>();
  const visitSiblings = (nodes: readonly ChatTreeNode[]): void => {
    if (nodes.length > 1) {
      for (const node of nodes) {
        if (node.children.length > 0) ids.add(node.entryId);
      }
    }
    for (const node of nodes) {
      if (node.children.length > 0) {
        visitSiblings(node.children);
      }
    }
  };
  visitSiblings(roots);
  return ids;
}

export function pruneCollapsedEntryIds(
  roots: readonly ChatTreeNode[],
  collapsed: ReadonlySet<string>,
): Set<string> {
  const collapsible = collectCollapsibleEntryIds(roots);
  const next = new Set<string>();
  for (const id of collapsed) {
    if (collapsible.has(id)) next.add(id);
  }
  return next;
}

export function countDescendants(node: ChatTreeNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendants(child);
  }
  return count;
}

export function buildBranchTreeGraph(
  roots: readonly ChatTreeNode[],
  collapsed: ReadonlySet<string>,
): BranchTreeGraph {
  const collapsible = collectCollapsibleEntryIds(roots);
  const rows: BranchTreeDisplayRow[] = [];
  const edges: BranchTreeEdge[] = [];
  const occupied = new Set<number>();
  let maxLane = 0;

  const noteLane = (lane: number): void => {
    if (lane > maxLane) maxLane = lane;
  };

  const allocateLane = (parentLane: number): number => {
    let lane = parentLane + 1;
    while (occupied.has(lane)) lane += 1;
    occupied.add(lane);
    noteLane(lane);
    return lane;
  };

  const visit = (node: ChatTreeNode, lane: number): void => {
    noteLane(lane);
    const isBranchHead = collapsible.has(node.entryId);
    const isCollapsed = isBranchHead && collapsed.has(node.entryId);
    rows.push({
      id: node.entryId,
      entryId: node.entryId,
      node,
      lane,
      isBranchHead,
      isCollapsed,
      hiddenCount: isCollapsed ? countDescendants(node) : 0,
    });

    const children = isCollapsed ? [] : node.children;
    if (children.length === 0) return;

    const childLanes: number[] = [lane];
    const reserved: number[] = [];
    for (let index = 1; index < children.length; index += 1) {
      const childLane = allocateLane(lane);
      childLanes.push(childLane);
      reserved.push(childLane);
    }

    children.forEach((child, index) => {
      const childLane = childLanes[index]!;
      edges.push({
        id: `${node.entryId}->${child.entryId}`,
        fromRowId: node.entryId,
        toRowId: child.entryId,
        fromLane: lane,
        toLane: childLane,
        active: child.isActive,
      });
    });

    children.forEach((child, index) => {
      visit(child, childLanes[index]!);
    });

    for (const laneToRelease of reserved) {
      occupied.delete(laneToRelease);
    }
  };

  if (roots.length > 0) {
    if (roots.length === 1) {
      visit(roots[0]!, 0);
    } else {
      const rootLanes: number[] = [0];
      const reserved: number[] = [];
      for (let index = 1; index < roots.length; index += 1) {
        const rootLane = allocateLane(0);
        rootLanes.push(rootLane);
        reserved.push(rootLane);
      }
      roots.forEach((root, index) => visit(root, rootLanes[index]!));
      for (const laneToRelease of reserved) {
        occupied.delete(laneToRelease);
      }
    }
  }

  return { rows, edges, maxLane };
}

export function splitBranchNodeText(node: ChatTreeNode): BranchTreeTextContent {
  if (node.title !== undefined && node.title.length > 0) {
    const text = node.text.trim();
    return {
      title: node.title,
      preview: text.length > 0 ? text : null,
    };
  }
  const text = node.text.trim();
  if (text.length === 0) {
    return { title: "（无内容）", preview: null };
  }
  const lines = text.split(/\r?\n/);
  const firstLine = lines[0]?.trim() ?? "";
  const restLines = lines.slice(1).join("\n").trim();
  if (firstLine.length > 0 && restLines.length > 0) {
    return { title: firstLine, preview: restLines };
  }
  const sentenceMatch = text.match(/^(.{1,60}?[。！？!?])([\s\S]+)$/);
  if (
    sentenceMatch !== null &&
    sentenceMatch[2] !== undefined &&
    sentenceMatch[2].trim().length > 0
  ) {
    return {
      title: sentenceMatch[1]!.trim(),
      preview: sentenceMatch[2].trim(),
    };
  }
  return { title: text, preview: null };
}
