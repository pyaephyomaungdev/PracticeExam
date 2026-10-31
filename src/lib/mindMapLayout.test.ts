import { describe, expect, it } from 'vitest';
import { buildTree, formatMindMapLabel, layoutMindMap, wrapLabel } from './mindMapLayout';

const tree = (count: number) => {
  const nodes = [{ id: 'root', label: 'Root topic', level: 0 }];
  const edges: Array<{ from: string; to: string }> = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ id: `b${i}`, label: `Branch number ${i} with a fairly long label`, level: 1 });
    edges.push({ from: 'root', to: `b${i}` });
    nodes.push({ id: `l${i}`, label: `Leaf ${i} explanation text`, level: 2 });
    edges.push({ from: `b${i}`, to: `l${i}` });
  }
  return { nodes, edges };
};

/** True when two axis-aligned boxes overlap. */
const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
) =>
  Math.abs(a.x - b.x) * 2 < a.width + b.width &&
  Math.abs(a.y - b.y) * 2 < a.height + b.height;

describe('wrapLabel', () => {
  it('keeps short labels on one line', () => {
    expect(wrapLabel('Domain', 20)).toEqual(['Domain']);
  });

  it('wraps on word boundaries', () => {
    const lines = wrapLabel('Domain and range of a function', 12);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(13);
  });

  it('caps the number of lines and marks truncation', () => {
    const lines = wrapLabel('a '.repeat(60), 10, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith('…')).toBe(true);
  });

  it('hard-splits a single very long word', () => {
    const lines = wrapLabel('Supercalifragilisticexpialidocious', 10, 4);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(11);
  });

  it('handles empty and whitespace labels', () => {
    expect(wrapLabel('', 10)).toEqual(['']);
    expect(wrapLabel('   ', 10)).toEqual(['']);
  });

  it('collapses internal whitespace and newlines', () => {
    expect(wrapLabel('a\n\n  b   c', 20)).toEqual(['a b c']);
  });
});

describe('buildTree', () => {
  it('links parents from edges', () => {
    const { children, rootId } = buildTree(
      [
        { id: 'r', label: 'R', level: 0 },
        { id: 'a', label: 'A', level: 1 }
      ],
      [{ from: 'r', to: 'a' }]
    );
    expect(rootId).toBe('r');
    expect(children.get('r')).toEqual(['a']);
  });

  it('ignores edges pointing at unknown nodes', () => {
    const { children } = buildTree(
      [
        { id: 'r', label: 'R', level: 0 },
        { id: 'a', label: 'A', level: 1 }
      ],
      [{ from: 'r', to: 'ghost' }]
    );
    // a becomes an orphan and is reattached to the root, ghost is dropped entirely.
    expect(children.get('r')).toContain('a');
    expect([...children.values()].flat()).not.toContain('ghost');
  });

  it('prevents cycles', () => {
    const { children } = buildTree(
      [
        { id: 'r', label: 'R', level: 0 },
        { id: 'a', label: 'A', level: 1 }
      ],
      [
        { from: 'r', to: 'a' },
        { from: 'a', to: 'r' }
      ]
    );
    expect(children.get('a') ?? []).not.toContain('r');
  });

  it('keeps only the first parent for a node', () => {
    const { children } = buildTree(
      [
        { id: 'r', label: 'R', level: 0 },
        { id: 'a', label: 'A', level: 1 },
        { id: 'b', label: 'B', level: 1 },
        { id: 'c', label: 'C', level: 2 }
      ],
      [
        { from: 'r', to: 'a' },
        { from: 'r', to: 'b' },
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' }
      ]
    );
    const parentsOfC = [...children.entries()].filter(([, kids]) => kids.includes('c'));
    expect(parentsOfC).toHaveLength(1);
    expect(parentsOfC[0][0]).toBe('a');
  });

  it('reattaches orphans so no node disappears', () => {
    const result = buildTree(
      [
        { id: 'r', label: 'R', level: 0 },
        { id: 'orphan', label: 'Orphan', level: 2 }
      ],
      []
    );
    expect(result.children.get('r')).toContain('orphan');
  });

  it('handles an empty node list', () => {
    expect(() => buildTree([], [])).not.toThrow();
  });
});

describe('layoutMindMap', () => {
  it('places every node exactly once', () => {
    const input = tree(6);
    const layout = layoutMindMap(input.nodes, input.edges);
    expect(layout.nodes).toHaveLength(input.nodes.length);
    expect(new Set(layout.nodes.map((n) => n.id)).size).toBe(input.nodes.length);
  });

  it('never overlaps two boxes (the reported bug)', () => {
    for (const count of [3, 8, 16]) {
      const input = tree(count);
      const layout = layoutMindMap(input.nodes, input.edges);
      for (let i = 0; i < layout.nodes.length; i++) {
        for (let j = i + 1; j < layout.nodes.length; j++) {
          const a = layout.nodes[i];
          const b = layout.nodes[j];
          expect(
            overlaps(a, b),
            `"${a.label}" overlaps "${b.label}" (count=${count})`
          ).toBe(false);
        }
      }
    }
  });

  it('puts each depth in its own column so reading order is left-to-right', () => {
    const layout = layoutMindMap(tree(4).nodes, tree(4).edges);
    const roots = layout.nodes.filter((n) => n.level === 0);
    const branches = layout.nodes.filter((n) => n.level === 1);
    const leaves = layout.nodes.filter((n) => n.level === 2);
    expect(Math.max(...roots.map((n) => n.x))).toBeLessThan(Math.min(...branches.map((n) => n.x)));
    expect(Math.max(...branches.map((n) => n.x))).toBeLessThan(Math.min(...leaves.map((n) => n.x)));
  });

  it('fits the canvas to the content instead of clipping it', () => {
    const layout = layoutMindMap(tree(20).nodes, tree(20).edges);
    for (const node of layout.nodes) {
      expect(node.x + node.width / 2).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height / 2).toBeLessThanOrEqual(layout.height);
      expect(node.x - node.width / 2).toBeGreaterThanOrEqual(0);
      expect(node.y - node.height / 2).toBeGreaterThanOrEqual(0);
    }
  });

  it('wraps long labels instead of truncating them to one ellipsised line', () => {
    const layout = layoutMindMap(
      [
        { id: 'r', label: 'Root', level: 0 },
        {
          id: 'b',
          label: 'Exponential and Logarithmic Functions: Growth, Decay and Solving',
          level: 1
        }
      ],
      [{ from: 'r', to: 'b' }]
    );
    const branch = layout.nodes.find((n) => n.id === 'b')!;
    expect(branch.lines.length).toBeGreaterThan(1);
    expect(branch.lines.join(' ')).toContain('Logarithmic');
  });

  it('centres a parent between its first and last child', () => {
    const layout = layoutMindMap(
      [
        { id: 'r', label: 'Root', level: 0 },
        { id: 'a', label: 'A', level: 1 },
        { id: 'b', label: 'B', level: 1 }
      ],
      [
        { from: 'r', to: 'a' },
        { from: 'r', to: 'b' }
      ]
    );
    const root = layout.nodes.find((n) => n.id === 'r')!;
    const a = layout.nodes.find((n) => n.id === 'a')!;
    const b = layout.nodes.find((n) => n.id === 'b')!;
    expect(root.y).toBeCloseTo((a.y + b.y) / 2, 5);
  });

  it('produces one edge per parent/child link with a curved path', () => {
    const input = tree(3);
    const layout = layoutMindMap(input.nodes, input.edges);
    expect(layout.edges).toHaveLength(input.edges.length);
    for (const e of layout.edges) expect(e.path).toMatch(/^M .* C /);
  });

  it('grows the canvas as nodes are added', () => {
    const small = layoutMindMap(tree(2).nodes, tree(2).edges);
    const large = layoutMindMap(tree(14).nodes, tree(14).edges);
    expect(large.height).toBeGreaterThan(small.height);
  });

  it('handles a single node', () => {
    const layout = layoutMindMap([{ id: 'only', label: 'Only', level: 0 }], []);
    expect(layout.nodes).toHaveLength(1);
    expect(layout.edges).toHaveLength(0);
    expect(layout.width).toBeGreaterThan(0);
  });

  it('handles an empty map without throwing', () => {
    expect(() => layoutMindMap([], [])).not.toThrow();
    expect(layoutMindMap([], []).nodes).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/* LaTeX in labels                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The reported bug: mind-map nodes showed raw `$\frac{\sqrt{A}}{B}$` because an SVG <text>
 * element cannot render KaTeX. Labels are now transliterated to Unicode before layout.
 */
describe('formatMindMapLabel', () => {
  it('converts an inline fraction, including a nested square root', () => {
    expect(formatMindMapLabel('Rational-Radical: $\\frac{\\sqrt{A}}{B}$')).toBe(
      'Rational-Radical: (√(A))/(B)'
    );
  });

  it('converts a not-equal symbol', () => {
    expect(formatMindMapLabel('Rational Functions $\\ne 0$')).toContain('≠');
    expect(formatMindMapLabel('Rational Functions $\\ne 0$')).not.toContain('$');
  });

  it('converts function composition', () => {
    const out = formatMindMapLabel('Domain of Composite Functions $(f \\circ g)(x)$');
    expect(out).toContain('∘');
    expect(out).not.toContain('\\circ');
  });

  it('converts the average rate of change formula', () => {
    const out = formatMindMapLabel('$\\frac{f(x_2) - f(x_1)}{x_2 - x_1}$');
    expect(out).toContain('/');
    expect(out).toContain('x');
    expect(out).not.toContain('\\frac');
  });

  it('converts set notation', () => {
    expect(formatMindMapLabel('Domain $\\mathbb{R} \\setminus \\{9\\}$')).toContain('∖');
  });

  it('leaves plain prose untouched', () => {
    expect(formatMindMapLabel('Sequences and Series')).toBe('Sequences and Series');
  });

  it('keeps dollars out of the output for every construct', () => {
    const samples = [
      '$\\sqrt{x}$',
      '$x^2$',
      '$\\frac{a}{b}$',
      '$\\le 5$',
      '$\\infty$',
      '$\\alpha \\beta \\theta$',
      '$$x = 1$$'
    ];
    for (const s of samples) {
      expect(formatMindMapLabel(s), s).not.toContain('$');
    }
  });

  it('never throws on malformed math', () => {
    expect(() => formatMindMapLabel('$unclosed')).not.toThrow();
    expect(() => formatMindMapLabel('$\\frac{}{}$')).not.toThrow();
  });
});

describe('layout uses the transliterated label', () => {
  it('measures the converted text, not the raw LaTeX', () => {
    const layout = layoutMindMap(
      [
        { id: 'r', label: 'Root', level: 0 },
        { id: 'a', label: '$\\frac{\\sqrt{A}}{B}$', level: 1 }
      ],
      [{ from: 'r', to: 'a' }]
    );
    const node = layout.nodes.find((n) => n.id === 'a')!;
    expect(node.lines.join(' ')).toContain('√');
    expect(node.lines.join(' ')).not.toContain('$');
    expect(node.lines.join(' ')).not.toContain('\\frac');
  });
});
