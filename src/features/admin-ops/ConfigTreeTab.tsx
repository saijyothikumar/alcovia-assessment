'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { AlertCircle, BarChart3, CheckCircle2, GitBranch, List, Pencil, Plus } from 'lucide-react';
import type { QuestionNode, QuestionTree } from '@/core/dag-rules';
import type { QuestionMetricGroup } from '@/features/admin-ops/service';

const LazyQuestionFlowchart = dynamic(
  () => import('./QuestionFlowchart').then((m) => m.QuestionFlowchart),
  { loading: () => <div className="h-80 animate-pulse rounded-xl border border-black/10 bg-white" /> }
);

const LazyQuestionAnalyticsChart = dynamic(
  () => import('./QuestionAnalyticsChart').then((m) => m.QuestionAnalyticsChart),
  { loading: () => <div className="h-72 animate-pulse rounded-xl border border-black/10 bg-white" /> }
);

export function ConfigTreeTab({
  draftTree,
  treeValidation,
  treeView,
  setTreeView,
  questionMetrics,
  responseCountsByNode,
  onAddNode,
  onSelectNode,
}: {
  draftTree: QuestionTree;
  treeValidation: { valid: boolean; errors: string[] };
  treeView: 'flowchart' | 'list' | 'analytics';
  setTreeView: (v: 'flowchart' | 'list' | 'analytics') => void;
  questionMetrics: QuestionMetricGroup[];
  responseCountsByNode: Record<string, number>;
  onAddNode: () => void;
  onSelectNode: (idx: number, node: QuestionNode) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-4 py-3">
        <div className="flex items-center gap-2 text-xs">
          {treeValidation.valid ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-[#08261e]" />
              <span className="font-medium text-[#08261e]">
                DAG Validated: Zero cycles, forward references, or duplicate options
              </span>
            </>
          ) : (
            <>
              <AlertCircle className="h-4 w-4 text-red-700" />
              <span className="font-medium text-red-700">{treeValidation.errors.join(' | ')}</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-black/10 bg-[#f7f7f3] p-0.5 text-xs">
            {(
              [
                ['flowchart', 'Flowchart', GitBranch],
                ['list', `Nodes (${draftTree.nodes.length})`, List],
                ['analytics', 'Answer Analytics', BarChart3],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTreeView(k)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  treeView === k ? 'bg-white text-[#08261e] shadow-xs' : 'text-[#555854] hover:text-[#0c0c0c]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onAddNode}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-[#f7f7f3] px-3 py-1.5 text-xs font-medium text-[#08261e] hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Question Node</span>
          </button>
        </div>
      </div>

      {treeView === 'flowchart' && (
        <LazyQuestionFlowchart
          tree={draftTree}
          responseCounts={responseCountsByNode}
          onSelectNode={(nodeId) => {
            const idx = draftTree.nodes.findIndex((n) => n.id === nodeId);
            if (idx >= 0) onSelectNode(idx, draftTree.nodes[idx]!);
          }}
        />
      )}

      {treeView === 'analytics' && <LazyQuestionAnalyticsChart metrics={questionMetrics} />}

      {treeView === 'list' && (
        <div className="space-y-2">
          {draftTree.nodes.map((node, idx) => (
            <div key={node.id} className="flex items-start justify-between gap-3 rounded-xl border border-black/10 bg-white p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-[#08261e]" />
                  <span className="font-mono text-xs font-semibold text-[#08261e]">{node.id}</span>
                  <span className="rounded bg-[#f7f7f3] px-1.5 py-0.5 font-mono text-[10px] text-[#555854]">{node.type}</span>
                  {node.allowSkip && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-[#555854]">skippable</span>}
                  {node.allowOther && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-[#555854]">+Other</span>}
                  {node.visibilityRule && (
                    <span className="rounded bg-amber-50 px-2 py-0.5 font-mono text-[10px] text-amber-900">
                      Rule: {JSON.stringify(node.visibilityRule)}
                    </span>
                  )}
                </div>
                <p className="text-sm font-medium text-[#0c0c0c]">{node.prompt}</p>
                <p className="font-mono text-[11px] text-[#555854]">next -&gt; {node.nextNodeId ?? '[END]'}</p>
              </div>
              <button
                type="button"
                aria-label={`Edit node ${node.id}`}
                onClick={() => onSelectNode(idx, node)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/10 text-[#0c0c0c] hover:bg-[#f7f7f3]"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
