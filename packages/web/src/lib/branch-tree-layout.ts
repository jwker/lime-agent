import type { ChatTreeNode } from "../api/chat-types.js";

export interface BranchTreeLineSegment {
  column: number;
  active: boolean;
}

export interface BranchTreeElbow {
  fromColumn: number;
  toColumn: number;
  active: boolean;
}

export interface BranchTreeDisplayRow {
  id: string;
  entryId: string;
  node: ChatTreeNode;
  depth: number;
  isBranchHead: boolean;
  isCollapsed: boolean;
  hiddenCount: number;
  topLines: BranchTreeLineSegment[];
  bottomLines: BranchTreeLineSegment[];
  elbow?: BranchTreeElbow;
}

export interface BranchTreeTextContent {
  title: string;
  preview: string | null;
}

type ParentLink =
  | { kind: "root" }
  | { kind: "chain" }
  | {
      kind: "branch";
      parentDepth: number;
      nextSiblingActive?: boolean;
    };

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

export function buildBranchTreeRows(
  roots: readonly ChatTreeNode[],
  collapsed: ReadonlySet<string>,
): BranchTreeDisplayRow[] {
  const collapsible = collectCollapsibleEntryIds(roots);
  const rows: BranchTreeDisplayRow[] = [];

  const visitNode = (
    node: ChatTreeNode,
    depth: number,
    link: ParentLink,
    inheritedFullLines: readonly BranchTreeLineSegment[],
  ): void => {
    const isBranchHead = collapsible.has(node.entryId);
    const isCollapsed = isBranchHead && collapsed.has(node.entryId);
    const topLines = inheritedFullLines.map((line) => ({ ...line }));
    const bottomLines = inheritedFullLines.map((line) => ({ ...line }));
    let elbow: BranchTreeElbow | undefined;

    if (link.kind === "chain") {
      topLines.push({ column: depth, active: node.isActive });
    } else if (link.kind === "branch") {
      topLines.push({ column: link.parentDepth, active: node.isActive });
      if (link.nextSiblingActive !== undefined) {
        bottomLines.push({
          column: link.parentDepth,
          active: link.nextSiblingActive,
        });
      }
      elbow = {
        fromColumn: link.parentDepth,
        toColumn: depth,
        active: node.isActive,
      };
    }

    const visibleChildren = isCollapsed ? [] : node.children;
    if (visibleChildren.length > 0) {
      bottomLines.push({
        column: depth,
        active: visibleChildren[0]!.isActive,
      });
    }

    rows.push({
      id: node.entryId,
      entryId: node.entryId,
      node,
      depth,
      isBranchHead,
      isCollapsed,
      hiddenCount: isCollapsed ? countDescendants(node) : 0,
      topLines,
      bottomLines,
      ...(elbow === undefined ? {} : { elbow }),
    });

    const descendantInherited =
      link.kind === "branch" && link.nextSiblingActive !== undefined
        ? [
            ...inheritedFullLines,
            { column: link.parentDepth, active: link.nextSiblingActive },
          ]
        : inheritedFullLines;
    if (visibleChildren.length === 1) {
      visitNode(visibleChildren[0]!, depth, { kind: "chain" }, descendantInherited);
      return;
    }
    if (visibleChildren.length > 1) {
      visibleChildren.forEach((child, index) => {
        const next = visibleChildren[index + 1];
        visitNode(
          child,
          depth + 1,
          {
            kind: "branch",
            parentDepth: depth,
            ...(next === undefined
              ? {}
              : { nextSiblingActive: next.isActive }),
          },
          descendantInherited,
        );
      });
    }
  };

  if (roots.length === 1) {
    visitNode(roots[0]!, 0, { kind: "root" }, []);
  } else {
    roots.forEach((root, index) => {
      const next = roots[index + 1];
      visitNode(
        root,
        0,
        {
          kind: "branch",
          parentDepth: -1,
          ...(next === undefined ? {} : { nextSiblingActive: next.isActive }),
        },
        [],
      );
    });
  }

  return rows;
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
