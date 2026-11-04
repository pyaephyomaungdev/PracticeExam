/**
 * Mind map layout.
 *
 * The previous implementation drew a fixed-size radial graph on a fixed 720×460 canvas and
 * truncated every label at 28 characters. With the 40+ nodes a real bank produces, boxes landed on
 * top of each other and the map was unreadable.
 *
 * This is a tidy horizontal tree (same idea as Reingold–Tilford, simplified): each depth gets its
 * own column, every subtree reserves exactly the vertical space it needs, and parents are centred
 * on their children. Overlap is impossible by construction, and the canvas grows to fit the content
 * instead of clipping it.
 */

import { formatMathForSvg } from '../tools/diagramGenerator';

/**
 * Transliterates any LaTeX in a label to Unicode so an SVG <text> element can display it.
 *
 * Kept local to the layout module so it can be unit-tested without pulling in React.
 */
export function formatMindMapLabel(raw: string): string {
  const text = String(raw ?? '');
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, math) => ` ${formatMathForSvg(math)} `)
    .replace(/\$([^$\n]+?)\$/g, (_, math) => ` ${formatMathForSvg(math)} `)
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LayoutNodeInput {
  id: string;
  label: string;
  level: number;
}

export interface LayoutEdgeInput {
  from: string;
  to: string;
}

export interface LaidOutNode {
  id: string;
  label: string;
  /** Wrapped label lines, already fitted to the box width. */
  lines: string[];
  level: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaidOutEdge {
  from: string;
  to: string;
  /** Cubic bezier path from the parent's right edge to the child's left edge. */
  path: string;
}

export interface MindMapLayout {
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  width: number;
  height: number;
}

export const LAYOUT_CONSTANTS = {
  /** Horizontal gap between depth columns. */
  columnGap: 56,
  /** Vertical gap between sibling subtrees. */
  rowGap: 16,
  padding: 24,
  rootFontSize: 15,
  branchFontSize: 14,
  leafFontSize: 13,
  lineHeight: 1.4,
  /** Characters per line, tuned per depth so labels wrap instead of stretching the column. */
  charsPerLine: { root: 22, branch: 24, leaf: 26 },
  maxLines: 4,
  minWidth: 120,
  maxWidth: 270
} as const;

/** Rough advance width for Atkinson Hyperlegible at a given size — good enough for layout. */
function estimateTextWidth(text: string, fontSize: number): number {
  // Average glyph advance is ~0.52em for this face; wide characters are rare in these labels.
  return text.length * fontSize * 0.52;
}

/** Wraps a label to fit `maxChars` per line, never exceeding `maxLines` (last line gets an ellipsis). */
export function wrapLabel(
  label: string,
  maxChars: number,
  maxLines: number = LAYOUT_CONSTANTS.maxLines
): string[] {
  const text = String(label ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [''];

  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    // A single word longer than the line: hard-split it rather than overflowing the box.
    if (word.length > maxChars) {
      let rest = word;
      while (rest.length > maxChars) {
        lines.push(rest.slice(0, maxChars - 1) + '…');
        rest = rest.slice(maxChars - 1);
      }
      current = rest;
    } else {
      current = word;
    }
    if (lines.length >= maxLines) break;
  }

  if (current && lines.length < maxLines) lines.push(current);

  if (lines.length > maxLines) lines.length = maxLines;
  // Signal truncation only when content was actually dropped.
  const rendered = lines.join(' ');
  if (rendered.length < text.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] =
      last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
  }

  return lines;
}

function fontSizeFor(level: number): number {
  if (level === 0) return LAYOUT_CONSTANTS.rootFontSize;
  if (level === 1) return LAYOUT_CONSTANTS.branchFontSize;
  return LAYOUT_CONSTANTS.leafFontSize;
}

function charsFor(level: number): number {
  if (level === 0) return LAYOUT_CONSTANTS.charsPerLine.root;
  if (level === 1) return LAYOUT_CONSTANTS.charsPerLine.branch;
  return LAYOUT_CONSTANTS.charsPerLine.leaf;
}

/**
 * Builds a parent/child tree from arbitrary node and edge lists.
 *
 * Models occasionally emit cycles, duplicate parents, or orphan nodes; all of those are handled by
 * keeping the first parent and then attaching anything unreachable to the root.
 */
export function buildTree(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[]
): { rootId: string; children: Map<string, string[]> } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, string[]>();
  const parentOf = new Map<string, string>();

  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    if (edge.from === edge.to) continue;
    if (parentOf.has(edge.to)) continue; // first parent wins; prevents diamonds
    // Reject an edge that would create a cycle (to is already an ancestor of from).
    let cursor: string | undefined = edge.from;
    let guard = 0;
    let cycles = false;
    while (cursor && guard++ < nodes.length + 1) {
      if (cursor === edge.to) {
        cycles = true;
        break;
      }
      cursor = parentOf.get(cursor);
    }
    if (cycles) continue;

    parentOf.set(edge.to, edge.from);
    const list = children.get(edge.from) ?? [];
    list.push(edge.to);
    children.set(edge.from, list);
  }

  // Root: the declared level-0 node, else any parentless node, else the first node.
  const root =
    nodes.find((n) => n.level === 0 && !parentOf.has(n.id)) ??
    nodes.find((n) => !parentOf.has(n.id)) ??
    nodes[0];

  const rootId = root?.id ?? '';

  // Attach anything unreachable to the root so no node silently disappears.
  if (rootId) {
    const reachable = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length) {
      const current = queue.shift()!;
      for (const child of children.get(current) ?? []) {
        if (reachable.has(child)) continue;
        reachable.add(child);
        queue.push(child);
      }
    }
    for (const node of nodes) {
      if (reachable.has(node.id)) continue;
      parentOf.set(node.id, rootId);
      const list = children.get(rootId) ?? [];
      list.push(node.id);
      children.set(rootId, list);
    }
  }

  return { rootId, children };
}

export function layoutMindMap(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): MindMapLayout {
  if (nodes.length === 0) {
    return { nodes: [], edges: [], width: 320, height: 200 };
  }

  const { rootId, children } = buildTree(nodes, edges);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // Depth from the root drives the column, not the model's `level` (which is often wrong).
  const depth = new Map<string, number>();
  const assignDepth = (id: string, d: number) => {
    if (depth.has(id)) return;
    depth.set(id, d);
    for (const child of children.get(id) ?? []) assignDepth(child, d + 1);
  };
  assignDepth(rootId, 0);

  // 1. Size every box from its wrapped text.
  const boxes = new Map<
    string,
    { lines: string[]; width: number; height: number; depth: number }
  >();
  for (const node of nodes) {
    const d = depth.get(node.id) ?? 0;
    // LaTeX is transliterated to Unicode first: an SVG <text> element cannot render KaTeX, and
    // measuring the raw `$\\frac{...}{...}$` string would also over-size the box.
    const plain = formatMindMapLabel(node.label);
    const lines = wrapLabel(plain, charsFor(d));
    const fontSize = fontSizeFor(d);
    const textWidth = Math.max(...lines.map((l) => estimateTextWidth(l, fontSize)), 40);
    const width = Math.min(
      LAYOUT_CONSTANTS.maxWidth,
      Math.max(LAYOUT_CONSTANTS.minWidth, Math.ceil(textWidth + 20))
    );
    const height = Math.ceil(
      lines.length * fontSize * LAYOUT_CONSTANTS.lineHeight + (d === 0 ? 16 : 12)
    );
    boxes.set(node.id, { lines, width, height, depth: d });
  }

  // 2. Column x for each depth, based on the widest box in that column.
  const columnWidth = new Map<number, number>();
  for (const box of boxes.values()) {
    columnWidth.set(box.depth, Math.max(columnWidth.get(box.depth) ?? 0, box.width));
  }
  const columnX = new Map<number, number>();
  let cursorX = LAYOUT_CONSTANTS.padding;
  const maxDepth = Math.max(...[...columnWidth.keys()], 0);
  for (let d = 0; d <= maxDepth; d++) {
    columnX.set(d, cursorX);
    cursorX += (columnWidth.get(d) ?? 0) + LAYOUT_CONSTANTS.columnGap;
  }

  // 3. Reserve vertical space bottom-up: a subtree is as tall as its children summed.
  const subtreeHeight = new Map<string, number>();
  const measure = (id: string): number => {
    const box = boxes.get(id)!;
    const kids = children.get(id) ?? [];
    if (kids.length === 0) {
      subtreeHeight.set(id, box.height);
      return box.height;
    }
    const total =
      kids.reduce((sum, kid) => sum + measure(kid), 0) +
      LAYOUT_CONSTANTS.rowGap * (kids.length - 1);
    const height = Math.max(box.height, total);
    subtreeHeight.set(id, height);
    return height;
  };
  measure(rootId);

  // 4. Place parents centred on their children.
  const placed = new Map<string, LaidOutNode>();
  const place = (id: string, top: number) => {
    const box = boxes.get(id)!;
    const subtreeH = subtreeHeight.get(id) ?? box.height;
    const kids = children.get(id) ?? [];
    const x = columnX.get(box.depth) ?? LAYOUT_CONSTANTS.padding;

    let y: number;
    if (kids.length === 0) {
      y = top + subtreeH / 2;
    } else {
      let childTop = top;
      for (const kid of kids) {
        place(kid, childTop);
        childTop += (subtreeHeight.get(kid) ?? 0) + LAYOUT_CONSTANTS.rowGap;
      }
      const first = placed.get(kids[0])!;
      const last = placed.get(kids[kids.length - 1])!;
      y = (first.y + last.y) / 2;
    }

    placed.set(id, {
      id,
      label: byId.get(id)?.label ?? id,
      lines: box.lines,
      level: box.depth,
      x: x + box.width / 2,
      y,
      width: box.width,
      height: box.height
    });
  };
  place(rootId, LAYOUT_CONSTANTS.padding);

  const laidOutNodes = [...placed.values()];

  // 5. Curved connectors from the parent's right edge to the child's left edge.
  const laidOutEdges: LaidOutEdge[] = [];
  for (const [parentId, kids] of children) {
    const parent = placed.get(parentId);
    if (!parent) continue;
    for (const kid of kids) {
      const child = placed.get(kid);
      if (!child) continue;
      const x1 = parent.x + parent.width / 2;
      const y1 = parent.y;
      const x2 = child.x - child.width / 2;
      const y2 = child.y;
      const midX = (x1 + x2) / 2;
      laidOutEdges.push({
        from: parentId,
        to: kid,
        path: `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
      });
    }
  }

  const width =
    Math.max(...laidOutNodes.map((n) => n.x + n.width / 2), 0) + LAYOUT_CONSTANTS.padding;
  const height =
    Math.max(...laidOutNodes.map((n) => n.y + n.height / 2), 0) + LAYOUT_CONSTANTS.padding;

  return { nodes: laidOutNodes, edges: laidOutEdges, width, height };
}
