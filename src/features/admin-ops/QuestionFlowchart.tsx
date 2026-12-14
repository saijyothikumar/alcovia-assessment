'use client';

import React, { useMemo } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { QuestionTree } from '@/core/dag-rules';

interface QuestionFlowchartProps {
  tree: QuestionTree;
  responseCounts?: Record<string, number>;
  onSelectNode?: (nodeId: string) => void;
}

/**
 * Interactive @xyflow/react flowchart visualizing question flow, conditional branches,
 * skip/other flags, and student response volume without requiring manual coordinate editing.
 */
export function QuestionFlowchart({
  tree,
  responseCounts = {},
  onSelectNode,
}: QuestionFlowchartProps) {
  const { nodes, edges } = useMemo(() => {
    const map = new Map(tree.nodes.map((n) => [n.id, n]));
    const levels = new Map<string, number>();
    const queue: Array<{ id: string; level: number }> = [{ id: tree.startNodeId, level: 0 }];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const existingLevel = levels.get(cur.id);
      if (existingLevel !== undefined && existingLevel >= cur.level) continue;
      levels.set(cur.id, cur.level);
      const n = map.get(cur.id);
      if (!n) continue;
      if (n.nextNodeId) queue.push({ id: n.nextNodeId, level: cur.level + 1 });
      if (n.options) {
        for (const opt of n.options) {
          if (opt.nextNodeId) queue.push({ id: opt.nextNodeId, level: cur.level + 1 });
        }
      }
    }

    // Assign any unreached nodes at bottom
    let maxLvl = Math.max(0, ...levels.values());
    for (const n of tree.nodes) {
      if (!levels.has(n.id)) {
        maxLvl += 1;
        levels.set(n.id, maxLvl);
      }
    }

    const rowCountsAtLevel = new Map<number, number>();
    const rfNodes: Node[] = [];
    const rfEdges: Edge[] = [];

    for (const n of tree.nodes) {
      const lvl = levels.get(n.id) ?? 0;
      const lane = rowCountsAtLevel.get(lvl) ?? 0;
      rowCountsAtLevel.set(lvl, lane + 1);
      const isConditional = Boolean(n.visibilityRule);
      const ansCount = responseCounts[n.id] ?? 0;

      rfNodes.push({
        id: n.id,
        position: { x: 40 + lane * 300, y: 24 + lvl * 160 },
        data: {
          label: (
            <div className="w-60 text-left">
              <div className="flex items-center justify-between gap-1.5">
                <span className="rounded bg-[#08261e]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#08261e]">
                  {n.id === tree.startNodeId ? 'START' : n.type.replace('_', ' ')}
                </span>
                <div className="flex items-center gap-1">
                  {isConditional && (
                    <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900">
                      Branch
                    </span>
                  )}
                  <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-900">
                    {ansCount} ans
                  </span>
                </div>
              </div>
              <p className="mt-1.5 line-clamp-2 text-xs font-semibold text-[#0c0c0c]">
                {n.prompt}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1 text-[10px] text-[#555854]">
                {n.allowSkip && <span>Skippable</span>}
                {n.allowOther && <span>· Other input</span>}
                {n.minLength && <span>· Min {n.minLength} chars</span>}
              </div>
            </div>
          ),
        },
        style: {
          borderRadius: '14px',
          border: isConditional ? '1.5px solid #d97706' : '1.5px solid rgba(8, 38, 30, 0.28)',
          background: '#ffffff',
          padding: '10px',
          boxShadow: '0 4px 14px rgba(8, 38, 30, 0.08)',
          cursor: onSelectNode ? 'pointer' : 'default',
          width: 264,
        },
      });

      const hasDistinctOptionEdges =
        (n.options?.filter((opt) => opt.nextNodeId && map.has(opt.nextNodeId)).length ?? 0) > 0;

      if (n.nextNodeId && map.has(n.nextNodeId) && !hasDistinctOptionEdges) {
        const targetNode = map.get(n.nextNodeId)!;
        rfEdges.push({
          id: `e_${n.id}_${n.nextNodeId}`,
          source: n.id,
          target: n.nextNodeId,
          label: targetNode.visibilityRule ? 'If rule matches' : 'Next',
          labelStyle: { fontSize: 10, fill: '#555854', fontWeight: 600 },
          markerEnd: { type: MarkerType.ArrowClosed, color: '#08261e' },
          style: {
            stroke: targetNode.visibilityRule ? '#d97706' : '#08261e',
            strokeWidth: 1.75,
            strokeDasharray: targetNode.visibilityRule ? '5 4' : undefined,
          },
        });
      }

      if (n.options) {
        for (const opt of n.options) {
          const targetId = opt.nextNodeId ?? n.nextNodeId;
          if (targetId && map.has(targetId) && hasDistinctOptionEdges) {
            rfEdges.push({
              id: `e_${n.id}_${String(opt.value)}_${targetId}`,
              source: n.id,
              target: targetId,
              label: opt.label.slice(0, 24),
              labelStyle: { fontSize: 10, fill: '#08261e', fontWeight: 600 },
              markerEnd: { type: MarkerType.ArrowClosed, color: '#08261e' },
              style: { stroke: '#08261e', strokeWidth: 1.75 },
            });
          }
        }
      }
    }

    return { nodes: rfNodes, edges: rfEdges };
  }, [tree, responseCounts, onSelectNode]);

  return (
    <div className="h-[460px] w-full overflow-hidden rounded-xl border border-black/10 bg-[#f7f7f3]">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        fitViewOptions={{ padding: 0.22 }}
        onNodeClick={(_evt, node) => onSelectNode?.(node.id)}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={18} color="rgba(8, 38, 30, 0.08)" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
