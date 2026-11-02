/**
 * Pure layout math for step-by-step diagrams.
 *
 * `sequential` mode is a single vertical column (a derivation read top to bottom). `graph`
 * mode assigns each node a column by its longest-path depth from the roots, so the canvas
 * reads left-to-right like a dependency graph. The AI supplies no coordinates — this is what
 * turns a flat steps+edges list into positions.
 */

import type { StepDiagramSpec } from '../db/database';

export const STEP_NODE_WIDTH = 220;
export const STEP_NODE_HEIGHT = 72;
const GAP_X = 100;
const GAP_Y = 36;

export interface StepLayoutPosition {
  x: number;
  y: number;
  level: number;
}

/**
 * Longest-path layering via Kahn's algorithm. Nodes on a cycle (or otherwise unreachable
 * from a root) keep their initial level of 0 — a broken edge list must never hide a step
 * the student needs; worst case two steps share a column.
 */
export function computeStepLevels(
  stepIds: ReadonlyArray<string>,
  edges: ReadonlyArray<{ from: string; to: string }>
): Map<string, number> {
  const levels = new Map<string, number>();
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const id of stepIds) {
    levels.set(id, 0);
    indegree.set(id, 0);
    outgoing.set(id, []);
  }
  for (const edge of edges) {
    if (!levels.has(edge.from) || !levels.has(edge.to) || edge.from === edge.to) continue;
    outgoing.get(edge.from)!.push(edge.to);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }

  let frontier = stepIds.filter((id) => (indegree.get(id) ?? 0) === 0);
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of outgoing.get(id) ?? []) {
        levels.set(to, Math.max(levels.get(to) ?? 0, (levels.get(id) ?? 0) + 1));
        const remaining = (indegree.get(to) ?? 0) - 1;
        indegree.set(to, remaining);
        if (remaining === 0) next.push(to);
      }
    }
    frontier = next;
  }

  return levels;
}

/**
 * Positions for every step. Sequential mode: one column, input order. Graph mode: column
 * per level (input order within a level), rows stacked top-down.
 */
export function computeStepLayout(spec: StepDiagramSpec): Map<string, StepLayoutPosition> {
  const positions = new Map<string, StepLayoutPosition>();

  if (spec.mode === 'sequential') {
    spec.steps.forEach((step, i) => {
      positions.set(step.id, {
        x: 0,
        y: i * (STEP_NODE_HEIGHT + GAP_Y),
        level: i
      });
    });
    return positions;
  }

  const levels = computeStepLevels(
    spec.steps.map((s) => s.id),
    spec.edges ?? []
  );

  const byLevel = new Map<number, string[]>();
  for (const step of spec.steps) {
    const level = levels.get(step.id) ?? 0;
    if (!byLevel.has(level)) byLevel.set(level, []);
    byLevel.get(level)!.push(step.id);
  }

  for (const level of Array.from(byLevel.keys()).sort((a, b) => a - b)) {
    byLevel.get(level)!.forEach((id, row) => {
      positions.set(id, {
        x: level * (STEP_NODE_WIDTH + GAP_X),
        y: row * (STEP_NODE_HEIGHT + GAP_Y),
        level
      });
    });
  }

  return positions;
}
