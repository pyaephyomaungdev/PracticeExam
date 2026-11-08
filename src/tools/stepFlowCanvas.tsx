import React, { useEffect, useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { StepDiagramSpec, StepDiagramStep } from '../db/database';
import { MathText } from '../components/MathText';
import { scriptAttrs } from '../lib/lang';
import { computeStepLayout, STEP_NODE_HEIGHT, STEP_NODE_WIDTH } from '../lib/stepLayout';
import { formatMathForSvg } from './diagramGenerator';

/**
 * The actual React Flow canvas for a step diagram.
 *
 * Lives in its own module so `@xyflow/react` (and its stylesheet) stays out of the main
 * bundle: `StepDiagramCard` lazy-loads this file, exactly like the pdfjs parser.
 */

interface StepNodeData extends Record<string, unknown> {
  step: StepDiagramStep;
  index: number;
  total: number;
  revealed: boolean;
}

const StepNode: React.FC<NodeProps> = ({ data }) => {
  const d = data as StepNodeData;
  return (
    <div
      className={`bg-sheet border-2 rounded-none ${d.revealed ? 'border-ink' : 'border-hairline'} shadow-tack`}
      style={{ width: STEP_NODE_WIDTH, minHeight: STEP_NODE_HEIGHT }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!bg-magenta !w-1.5 !h-1.5 !border-0"
      />
      {/* 12px minimum (labels were 10–11px inside the fixed-width node) and the default
          line height, so Myanmar labels are not clipped; the node grows to fit. */}
      <div className="px-2.5 py-1.5">
        <div className="text-xs font-semibold text-ink break-words">
          <MathText text={d.step.label} />
        </div>
        {d.revealed && d.step.latex && (
          <div className="text-xs text-magenta mt-0.5 overflow-x-auto">
            <MathText text={`$${d.step.latex.replace(/^\$+|\$+$/g, '')}$`} />
          </div>
        )}
        {d.revealed && d.step.detail && (
          <div {...scriptAttrs(d.step.detail)} className="text-xs text-muted mt-0.5 break-words">
            {d.step.detail}
          </div>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-magenta !w-1.5 !h-1.5 !border-0"
      />
    </div>
  );
};

const nodeTypes = { step: StepNode };

function buildGraph(
  spec: StepDiagramSpec,
  revealedCount: number
): { nodes: Node[]; edges: Edge[] } {
  const positions = computeStepLayout(spec);
  const chainEdges: Array<{ from: string; to: string; label?: string }> = [];
  if (spec.mode === 'sequential' && (!spec.edges || spec.edges.length === 0)) {
    for (let i = 0; i < spec.steps.length - 1; i++) {
      chainEdges.push({ from: spec.steps[i].id, to: spec.steps[i + 1].id });
    }
  }
  const edges = spec.mode === 'graph' ? (spec.edges ?? []) : chainEdges;

  const nodes: Node[] = spec.steps.map((step, i) => {
    const pos = positions.get(step.id) ?? { x: 0, y: i * 108, level: i };
    const revealed = spec.mode === 'graph' || i < revealedCount;
    return {
      id: step.id,
      type: 'step',
      position: { x: pos.x, y: pos.y },
      hidden: !revealed,
      draggable: false,
      selectable: false,
      data: { step, index: i, total: spec.steps.length, revealed }
    };
  });

  const flowEdges: Edge[] = edges.map((edge, i) => {
    const fromIndex = spec.steps.findIndex((s) => s.id === edge.from);
    const toIndex = spec.steps.findIndex((s) => s.id === edge.to);
    const hidden =
      spec.mode === 'sequential' && (fromIndex >= revealedCount - 1 || toIndex >= revealedCount);
    return {
      id: `e${i}-${edge.from}-${edge.to}`,
      source: edge.from,
      target: edge.to,
      hidden,
      label: edge.label ? formatMathForSvg(edge.label) : undefined,
      labelStyle: {
        fill: 'var(--omr-magenta)',
        fontWeight: 700,
        fontSize: 12,
        fontFamily: 'JetBrains Mono, monospace'
      },
      labelBgStyle: { fill: 'var(--surface-sheet)', fillOpacity: 0.9 },
      style: { stroke: 'var(--ink-secondary)', strokeWidth: 1.6 },
      // Token, not a raw hex: same pencil ink as the edge stroke.
      markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--ink-secondary)' }
    };
  });

  return { nodes, edges: flowEdges };
}

interface CanvasProps {
  spec: StepDiagramSpec;
  revealedCount: number;
}

const FlowInner: React.FC<CanvasProps> = ({ spec, revealedCount }) => {
  const { nodes, edges } = useMemo(() => buildGraph(spec, revealedCount), [spec, revealedCount]);
  const { fitView } = useReactFlow();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.15, duration: 250 });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [fitView, nodes]);

  return (
    <div className="h-[320px] sm:h-[380px] bg-sheet border border-hairline">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.3}
        maxZoom={1.6}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesDraggable={false}
        proOptions={{ hideAttribution: true }}
        className="bg-sheet"
      >
        <Background color="var(--surface-panel)" gap={18} size={1} />
        <Controls showInteractive={false} className="!shadow-none" />
      </ReactFlow>
    </div>
  );
};

/** Default-exported canvas; loaded via React.lazy from StepDiagramCard. */
const StepFlowCanvas: React.FC<CanvasProps> = (props) => (
  <ReactFlowProvider>
    <FlowInner {...props} />
  </ReactFlowProvider>
);

export default StepFlowCanvas;
