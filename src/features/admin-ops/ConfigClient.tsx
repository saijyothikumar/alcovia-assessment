'use client';

import React, { useMemo, useState } from 'react';
import { History, Pencil, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { OpsShell, type ShellUser } from '@/components/layout/OpsShell';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer';
import { validateQuestionTree, type QuestionNode, type QuestionTree } from '@/core/dag-rules';
import { parsePublicStudentCodes } from '@/core/public-code';
import type { EngineConfigJson } from '@/db/config-repo';
import type { QuestionMetricGroup } from '@/features/admin-ops/service';
import { apiFetchJson } from '@/lib/api-client';
import { ConfigResourcesTab } from './ConfigResourcesTab';
import { ConfigSchedulerTab } from './ConfigSchedulerTab';
import { ConfigTreeTab } from './ConfigTreeTab';

interface ConfigVersionItem {
  id: string;
  version: number;
  isActive: boolean;
  config: EngineConfigJson;
  createdBy: string;
  reason: string;
  createdAt: string;
}

interface TreeVersionItem {
  id: string;
  version: number;
  isActive: boolean;
  tree: QuestionTree;
  createdBy: string;
  reason: string;
  createdAt: string;
  pinnedCount: number;
}

interface TargetableStudent {
  id: string;
  publicCode: string;
  studentName: string;
  currentStage: string;
}

export function ConfigClient({
  user,
  demoMode = false,
  virtualNowIso,
  isQuietHoursNow,
  needsAttentionCount,
  questionMetrics = [],
  targetableStudents = [],
  initialConfigVersions,
  initialTreeVersions,
}: {
  user: ShellUser & { role: 'ADMIN' };
  demoMode?: boolean;
  virtualNowIso: string;
  isQuietHoursNow: boolean;
  needsAttentionCount: number;
  questionMetrics?: QuestionMetricGroup[];
  targetableStudents?: TargetableStudent[];
  initialConfigVersions: ConfigVersionItem[];
  initialTreeVersions: TreeVersionItem[];
}) {
  const [tab, setTab] = useState<'scheduler' | 'resources' | 'templates' | 'tree'>('scheduler');
  const [treeView, setTreeView] = useState<'flowchart' | 'list' | 'analytics'>('flowchart');
  const [previewRole, setPreviewRole] = useState<'student' | 'parent'>('student');
  const [targetMode, setTargetMode] = useState<'all' | 'selected'>('all');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [pastedCodes, setPastedCodes] = useState('');
  const [configVersions, setConfigVersions] = useState(initialConfigVersions);
  const [treeVersions, setTreeVersions] = useState(initialTreeVersions);

  const activeConfigRow = configVersions.find((v) => v.isActive) ?? configVersions[0]!;
  const activeTreeRow = treeVersions.find((v) => v.isActive) ?? treeVersions[0]!;

  const [draftConfig, setDraftConfig] = useState<EngineConfigJson>(() => structuredClone(activeConfigRow.config));
  const [draftTree, setDraftTree] = useState<QuestionTree>(() => structuredClone(activeTreeRow.tree));

  const [editingTemplateKey, setEditingTemplateKey] = useState<keyof EngineConfigJson['templates'] | null>(null);
  const [templateDraftText, setTemplateDraftText] = useState('');
  const [editingNodeIndex, setEditingNodeIndex] = useState<number | null>(null);
  const [nodeDraft, setNodeDraft] = useState<QuestionNode | null>(null);
  const [ruleJsonText, setRuleJsonText] = useState('null');
  const [historyOpen, setHistoryOpen] = useState(false);

  const [confirmPublish, setConfirmPublish] = useState<
    | { kind: 'config' }
    | { kind: 'tree' }
    | { kind: 'rollback_config'; targetVersion: number }
    | { kind: 'rollback_tree'; targetVersion: number }
    | null
  >(null);

  const treeValidation = useMemo(() => validateQuestionTree(draftTree), [draftTree]);
  const parsedPastedCodes = useMemo(() => parsePublicStudentCodes(pastedCodes), [pastedCodes]);
  const filteredTargetStudents = useMemo(() => {
    if (parsedPastedCodes.length === 0) return targetableStudents;
    const set = new Set(parsedPastedCodes);
    return targetableStudents.filter((s) => set.has(s.publicCode));
  }, [targetableStudents, parsedPastedCodes]);

  const responseCountsByNode = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of questionMetrics) counts[m.nodeId] = m.totalResponses;
    return counts;
  }, [questionMetrics]);

  async function reloadVersions() {
    const [cRes, tRes] = await Promise.all([
      apiFetchJson<{ versions: ConfigVersionItem[]; active?: ConfigVersionItem }>('/api/admin/config'),
      apiFetchJson<{ versions: TreeVersionItem[]; active?: TreeVersionItem }>('/api/admin/question-tree'),
    ]);
    if (cRes.ok && cRes.data) {
      setConfigVersions(cRes.data.versions);
      if (cRes.data.active?.config) setDraftConfig(structuredClone(cRes.data.active.config));
    }
    if (tRes.ok && tRes.data) {
      setTreeVersions(tRes.data.versions);
      if (tRes.data.active?.tree) setDraftTree(structuredClone(tRes.data.active.tree));
    }
  }

  async function executePublish(reason: string) {
    if (!confirmPublish) return;
    const isConfig = confirmPublish.kind === 'config' || confirmPublish.kind === 'rollback_config';
    const endpoint = isConfig ? '/api/admin/config' : '/api/admin/question-tree';
    const isRollback = confirmPublish.kind === 'rollback_config' || confirmPublish.kind === 'rollback_tree';

    const body = isRollback
      ? {
          mode: 'rollback',
          expectedVersion: isConfig ? activeConfigRow.version : activeTreeRow.version,
          targetVersion: confirmPublish.targetVersion,
          reason,
        }
      : {
          mode: 'publish',
          expectedVersion: isConfig ? activeConfigRow.version : activeTreeRow.version,
          ...(isConfig ? { config: draftConfig } : { tree: draftTree }),
          reason,
          targetMode,
          ...(targetMode === 'selected' ? { targetStudentIds: selectedStudentIds, targetPublicCodes: pastedCodes } : {}),
        };

    const res = await apiFetchJson<{ version: { version: number } }>(endpoint, { method: 'POST', body });
    if (!res.ok) throw new Error(res.errorMessage || 'Publish failed');
    const ver = res.data?.version.version;
    toast.success(
      isConfig
        ? targetMode === 'selected' && confirmPublish.kind === 'config'
          ? `Pushed Config v${ver} to selected students`
          : `Published Config v${ver} (prior versions preserved)`
        : `Published Question Tree v${ver}`
    );
    setHistoryOpen(false);
    await reloadVersions();
  }

  return (
    <OpsShell user={user} demoMode={demoMode} virtualNowIso={virtualNowIso} isQuietHoursNow={isQuietHoursNow} needsAttentionCount={needsAttentionCount}>
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white px-5 py-4 shadow-xs">
          <div>
            <h1 className="text-base font-semibold text-[#0c0c0c]">Workflow, Notices &amp; Onboarding Questions</h1>
            <p className="mt-0.5 text-xs text-[#555854]">
              Configure follow-up cadence, live portal notices/resources, and branching student questions. Push live to everyone or specific students.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
            >
              <History className="h-3.5 w-3.5" />
              <span>Version History</span>
            </button>
            {tab !== 'tree' ? (
              <button
                type="button"
                onClick={() => setConfirmPublish({ kind: 'config' })}
                className="rounded-lg bg-[#eabf36] px-4 py-1.5 text-xs font-semibold text-[#002c45] hover:bg-[#d4af37]"
              >
                Publish Config v{activeConfigRow.version + 1}
              </button>
            ) : (
              <button
                type="button"
                disabled={!treeValidation.valid}
                onClick={() => setConfirmPublish({ kind: 'tree' })}
                className="rounded-lg bg-[#eabf36] px-4 py-1.5 text-xs font-semibold text-[#002c45] hover:bg-[#d4af37] disabled:opacity-45"
              >
                Publish Tree v{activeTreeRow.version + 1}
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-1 rounded-t-xl border-x border-t border-b border-black/10 bg-white px-4">
          {(
            [
              ['scheduler', 'Automation & Quiet Hours'],
              ['resources', 'Notices & Resources'],
              ['templates', 'Message Templates'],
              ['tree', 'Stage 5 Question Tree'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`border-b-2 px-4 py-3 text-xs font-medium transition ${
                tab === k ? 'border-[#08261e] text-[#08261e]' : 'border-transparent text-[#555854] hover:text-[#0c0c0c]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <section className="rounded-xl border border-black/10 bg-white px-4 py-3 text-xs shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="font-semibold text-[#0c0c0c]">Publish Rollout Scope:</span>{' '}
              <span className="text-[#555854]">Choose whether this update applies to everyone or only selected students.</span>
            </div>
            <div className="inline-flex rounded-lg border border-black/15 bg-[#f7f7f3] p-0.5">
              <button
                type="button"
                onClick={() => setTargetMode('all')}
                className={`cursor-pointer rounded-md px-3 py-1 font-medium ${targetMode === 'all' ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854]'}`}
              >
                Everyone
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('selected')}
                className={`cursor-pointer rounded-md px-3 py-1 font-medium ${targetMode === 'selected' ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854]'}`}
              >
                Select Students ({selectedStudentIds.length + parsedPastedCodes.length})
              </button>
            </div>
          </div>

          {targetMode === 'selected' && (
            <div className="mt-3 grid gap-3 border-t border-black/10 pt-3 md:grid-cols-2">
              <div>
                <label className="block font-medium text-[#555854]">Paste 6-digit Student IDs (comma, space, or newline separated)</label>
                <textarea
                  rows={2}
                  value={pastedCodes}
                  onChange={(e) => setPastedCodes(e.target.value)}
                  placeholder="e.g. 482913, 619042 or 482913 619042"
                  className="mt-1 w-full rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
                />
                {parsedPastedCodes.length > 0 && (
                  <p className="mt-1 text-[11px] text-[#08261e]">Matched {filteredTargetStudents.length} student(s) for pasted IDs.</p>
                )}
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-medium text-[#555854]">Student Checklist ({filteredTargetStudents.length})</span>
                  {selectedStudentIds.length > 0 && (
                    <button type="button" onClick={() => setSelectedStudentIds([])} className="text-[11px] text-[#08261e] hover:underline">
                      Clear checks
                    </button>
                  )}
                </div>
                <div className="max-h-28 space-y-1 overflow-y-auto rounded-lg border border-black/10 bg-[#f7f7f3] p-2">
                  {filteredTargetStudents.map((st) => (
                    <label key={st.id} className="flex cursor-pointer items-center gap-2 text-[11px]">
                      <input
                        type="checkbox"
                        checked={selectedStudentIds.includes(st.id)}
                        onChange={(e) =>
                          setSelectedStudentIds((prev) => (e.target.checked ? [...prev, st.id] : prev.filter((id) => id !== st.id)))
                        }
                        className="accent-[#08261e]"
                      />
                      <span className="font-mono text-[#08261e]">#{st.publicCode}</span>
                      <span className="font-medium text-[#0c0c0c]">{st.studentName}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {tab === 'scheduler' && <ConfigSchedulerTab draftConfig={draftConfig} setDraftConfig={setDraftConfig} />}
        {tab === 'resources' && (
          <ConfigResourcesTab draftConfig={draftConfig} setDraftConfig={setDraftConfig} previewRole={previewRole} setPreviewRole={setPreviewRole} />
        )}
        {tab === 'templates' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(Object.entries(draftConfig.templates) as Array<[keyof EngineConfigJson['templates'], string]>).map(([key, body]) => (
              <div key={key} className="rounded-xl border border-black/10 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[#08261e]">{key}</span>
                  <button
                    type="button"
                    aria-label={`Edit template ${key}`}
                    onClick={() => {
                      setEditingTemplateKey(key);
                      setTemplateDraftText(body);
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 text-[#0c0c0c] hover:bg-[#f7f7f3]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-2 rounded-lg bg-[#f7f7f3] p-3 font-mono text-xs text-[#0c0c0c]">{body}</p>
              </div>
            ))}
          </div>
        )}
        {tab === 'tree' && (
          <ConfigTreeTab
            draftTree={draftTree}
            treeValidation={treeValidation}
            treeView={treeView}
            setTreeView={setTreeView}
            questionMetrics={questionMetrics}
            responseCountsByNode={responseCountsByNode}
            onAddNode={() => {
              const newId = `q_custom_${draftTree.nodes.length + 1}`;
              const newNode: QuestionNode = {
                id: newId,
                prompt: 'New onboarding question',
                type: 'short_text',
                minLength: 10,
                maxLength: 200,
                allowSkip: true,
                visibilityRule: null,
                nextNodeId: null,
              };
              const updatedNodes = [...draftTree.nodes];
              const lastIdx = updatedNodes.length - 1;
              if (lastIdx >= 0 && updatedNodes[lastIdx]!.nextNodeId === null) {
                updatedNodes[lastIdx] = { ...updatedNodes[lastIdx]!, nextNodeId: newId };
              }
              updatedNodes.push(newNode);
              setDraftTree({ ...draftTree, nodes: updatedNodes });
              setEditingNodeIndex(updatedNodes.length - 1);
              setNodeDraft(newNode);
              setRuleJsonText('null');
            }}
            onSelectNode={(idx, node) => {
              setEditingNodeIndex(idx);
              setNodeDraft(structuredClone(node));
              setRuleJsonText(JSON.stringify(node.visibilityRule, null, 2));
            }}
          />
        )}
      </div>

      <SlideOverDrawer
        open={editingTemplateKey !== null}
        onClose={() => setEditingTemplateKey(null)}
        title={`Edit Template: ${editingTemplateKey ?? ''}`}
        subtitle="Supported tokens: {{student_name}}, {{parent_name}}, {{link}}, {{apk_link}}, {{attempt}}"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingTemplateKey(null)} className="rounded-lg border border-black/15 px-3.5 py-2 text-xs font-medium">Cancel</button>
            <button
              type="button"
              onClick={() => {
                if (!editingTemplateKey) return;
                setDraftConfig({ ...draftConfig, templates: { ...draftConfig.templates, [editingTemplateKey]: templateDraftText } });
                setEditingTemplateKey(null);
                toast.success('Updated template draft; click Publish Config to save');
              }}
              className="rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45]"
            >
              Apply to Draft
            </button>
          </div>
        }
      >
        <textarea
          rows={6}
          maxLength={1000}
          value={templateDraftText}
          onChange={(e) => setTemplateDraftText(e.target.value)}
          className="w-full rounded-lg border border-black/15 p-3 font-mono text-xs leading-relaxed outline-none focus:border-[#08261e]"
        />
      </SlideOverDrawer>

      <SlideOverDrawer
        open={nodeDraft !== null}
        onClose={() => { setEditingNodeIndex(null); setNodeDraft(null); }}
        title={`Edit Question Node: ${nodeDraft?.id ?? ''}`}
        subtitle="Live DAG validator verifies acyclic non-contradicting rules before publish"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setEditingNodeIndex(null); setNodeDraft(null); }} className="rounded-lg border border-black/15 px-3.5 py-2 text-xs font-medium">Cancel</button>
            <button
              type="button"
              onClick={() => {
                if (editingNodeIndex === null || !nodeDraft) return;
                let parsedRule = nodeDraft.visibilityRule;
                try {
                  parsedRule = ruleJsonText.trim() ? JSON.parse(ruleJsonText) : null;
                } catch {
                  toast.error('Invalid JSON in Visibility Rule: fix syntax before applying');
                  return;
                }
                const nextNodes = [...draftTree.nodes];
                nextNodes[editingNodeIndex] = { ...nodeDraft, visibilityRule: parsedRule };
                setDraftTree({ ...draftTree, nodes: nextNodes });
                setEditingNodeIndex(null);
                setNodeDraft(null);
                toast.success('Updated node draft; click Publish Tree to save new version');
              }}
              className="rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45]"
            >
              Apply Node Draft
            </button>
          </div>
        }
      >
        {nodeDraft && (
          <div className="space-y-4 text-xs">
            <div>
              <label className="block font-medium text-[#0c0c0c]">Prompt</label>
              <textarea rows={3} value={nodeDraft.prompt} onChange={(e) => setNodeDraft({ ...nodeDraft, prompt: e.target.value })} className="mt-1 w-full rounded-lg border border-black/15 p-2.5 text-sm" />
            </div>
            <div>
              <label className="block font-medium text-[#0c0c0c]">Next Node ID (blank = END)</label>
              <input
                type="text"
                value={nodeDraft.nextNodeId ?? ''}
                onChange={(e) => setNodeDraft({ ...nodeDraft, nextNodeId: e.target.value.trim() ? e.target.value.trim() : null })}
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex items-center gap-2 rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-2 font-medium text-[#0c0c0c]">
                <input type="checkbox" checked={nodeDraft.allowSkip ?? false} onChange={(e) => setNodeDraft({ ...nodeDraft, allowSkip: e.target.checked })} />
                Allow &quot;Ask me later / Skip&quot;
              </label>
              {nodeDraft.type === 'single_select' && (
                <label className="flex items-center gap-2 rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-2 font-medium text-[#0c0c0c]">
                  <input type="checkbox" checked={nodeDraft.allowOther ?? false} onChange={(e) => setNodeDraft({ ...nodeDraft, allowOther: e.target.checked })} />
                  Allow &quot;Other (custom)&quot;
                </label>
              )}
              {nodeDraft.type === 'short_text' && (
                <div>
                  <label className="block font-medium text-[#0c0c0c]">Minimum Length</label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={nodeDraft.minLength ?? 0}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, minLength: Math.max(0, Number(e.target.value) || 0) })}
                    className="mt-1 w-full rounded-lg border border-black/15 px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              )}
            </div>
            <div>
              <label className="block font-medium text-[#0c0c0c]">Visibility Rule JSON (null = always show)</label>
              <textarea rows={4} value={ruleJsonText} onChange={(e) => setRuleJsonText(e.target.value)} className="mt-1 w-full rounded-lg border border-black/15 p-2.5 font-mono text-xs" />
            </div>
          </div>
        )}
      </SlideOverDrawer>

      <SlideOverDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Version History & Rollback"
        subtitle="Immutable snapshots keep prior versions and active student progress intact"
        widthClass="max-w-2xl"
      >
        <div className="space-y-6">
          <section>
            <h3 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[#555854]">Config Versions ({configVersions.length})</h3>
            <div className="space-y-2">
              {configVersions.map((cv) => (
                <div key={cv.id} className="flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-white p-3 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#08261e]">v{cv.version}</span>
                      {cv.isActive && <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#08261e]">ACTIVE</span>}
                      <span className="text-[#555854]">{cv.createdBy}</span>
                    </div>
                    <p className="mt-0.5 text-[#0c0c0c]">{cv.reason}</p>
                  </div>
                  {!cv.isActive && (
                    <button
                      type="button"
                      onClick={() => setConfirmPublish({ kind: 'rollback_config', targetVersion: cv.version })}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-xs font-medium hover:bg-white"
                    >
                      <RotateCcw className="h-3 w-3" /> Rollback
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[#555854]">Question Tree Versions ({treeVersions.length})</h3>
            <div className="space-y-2">
              {treeVersions.map((tv) => (
                <div key={tv.id} className="flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-white p-3 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#08261e]">v{tv.version}</span>
                      {tv.isActive && <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#08261e]">ACTIVE</span>}
                      <span className="font-mono text-[10px] text-[#555854]">{tv.pinnedCount} pinned students · {tv.tree.nodes.length} nodes</span>
                    </div>
                    <p className="mt-0.5 text-[#0c0c0c]">{tv.reason}</p>
                  </div>
                  {!tv.isActive && (
                    <button
                      type="button"
                      onClick={() => setConfirmPublish({ kind: 'rollback_tree', targetVersion: tv.version })}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-xs font-medium hover:bg-white"
                    >
                      <RotateCcw className="h-3 w-3" /> Rollback
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </SlideOverDrawer>

      <ConfirmModal
        open={confirmPublish !== null}
        onClose={() => setConfirmPublish(null)}
        onConfirm={executePublish}
        title={confirmPublish?.kind.startsWith('rollback') ? 'Confirm Non-Destructive Rollback' : 'Publish Immutable Version Snapshot'}
        blastRadiusSummary={
          confirmPublish?.kind === 'config'
            ? `Creates Config v${activeConfigRow.version + 1} immediately. Prior Config v${activeConfigRow.version} remains preserved for audit and rollback.`
            : confirmPublish?.kind === 'tree'
            ? `Creates Question Tree v${activeTreeRow.version + 1}. Existing in-flight students remain pinned to their started version so zero answers break.`
            : 'Creates a new active snapshot copying historical target version without deleting any history.'
        }
        typeToConfirmSlug={confirmPublish?.kind.startsWith('rollback') ? 'ROLLBACK' : 'PUBLISH'}
        confirmLabel={confirmPublish?.kind.startsWith('rollback') ? 'Create Rollback Version' : 'Publish Version'}
      />
    </OpsShell>
  );
}
