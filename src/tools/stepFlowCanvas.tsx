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
      className={`bg-white border-2 rounded-none ${d.revealed ? 'border-[#18181B]' : 'border-[#D4D4D8]'} shadow-[2px_2px_0px_#18181B]`}
      style={{ width: STEP_NODE_WIDTH, minHeight: STEP_NODE_HEIGHT }}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#BE185D] !w-1.5 !h-1.5 !border-0" />
      <div className="px-2.5 py-1.5">
        <div className="font-mono-code text-[9px] font-bold text-[#BE185D] uppercase tracking-wider">
          Step {d.index + 1}{d.revealed ? '' : ' · hidden'}
        </div>
        <div className="text-[11px] font-semibold text-[#18181B] leading-snug">
          <MathText text={d.step.label} />
        </div>
        {d.revealed && d.step.latex && (
          <div className="text-[11px] text-[#BE185D] leading-snug mt-0.5">
            <MathText text={`$${d.step.latex.replace(/^\$+|\$+$/g, '')}$`} />
          </div>
        )}
        {d.revealed && d.step.detail && (
          <div className="text-[10px] text-[#52525B] leading-snug mt-0.5">{d.step.detail}</div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="!bg-[#BE185D] !w-1.5 !h-1.5 !border-0" />
    </div>
  );
};

const nodeTypes = { step: StepNode };

function buildGraph(spec: StepDiagramSpec, revealedCount: number): { nodes: Node[]; edges: Edge[] } {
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
      labelStyle: { fill: '#BE185D', fontWeight: 700, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
      labelBgStyle: { fill: '#FFFFFF', fillOpacity: 0.9 },
      style: { stroke: '#3F3F46', strokeWidth: 1.6 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#3F3F46' }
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
    <div className="h-[320px] sm:h-[380px] bg-white border border-[#D4D4D8]">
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
        className="bg-white"
      >
        <Background color="#E4E4E7" gap={18} size={1} />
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
