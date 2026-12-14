'use client';

import React from 'react';
import { CheckCircle2, RotateCcw, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { OTHER_ANSWER_PREFIX, SKIP_ANSWER_SENTINEL, type QuestionNode } from '@/core/dag-rules';

export function StudentOnboardingCard({
  visibleNodes,
  activeNode,
  activeQuestionIndex,
  progressPercent,
  answers,
  nextNode,
  draftText,
  setDraftText,
  otherOpen,
  setOtherOpen,
  otherDraft,
  setOtherDraft,
  optimisticValue,
  saving,
  onSelectNode,
  onSubmitAnswer,
  onBackToDailyHub,
}: {
  visibleNodes: QuestionNode[];
  activeNode: QuestionNode | null;
  activeQuestionIndex: number;
  progressPercent: number;
  answers: Record<string, unknown>;
  nextNode: QuestionNode | null;
  draftText: string;
  setDraftText: (v: string) => void;
  otherOpen: boolean;
  setOtherOpen: React.Dispatch<React.SetStateAction<boolean>>;
  otherDraft: string;
  setOtherDraft: (v: string) => void;
  optimisticValue: unknown;
  saving: boolean;
  onSelectNode: (node: QuestionNode) => void;
  onSubmitAnswer: (node: QuestionNode, value: string | boolean | number) => Promise<void>;
  onBackToDailyHub: () => void;
}) {
  return (
    <section id="onboarding" className="mx-auto max-w-3xl rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#08261e]">
            Personalize Your Workspace
          </p>
          <h2 className="text-base font-semibold text-[#0c0c0c]">
            Answer a few adaptive questions so we can tailor your path
          </h2>
        </div>
        <span className="rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 font-mono text-xs font-medium tabular-nums text-[#08261e]">
          {progressPercent}%
        </span>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-black/5">
        <div className="h-full rounded-full bg-[#08261e] transition-all duration-300" style={{ width: `${progressPercent}%` }} />
      </div>

      {visibleNodes.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {visibleNodes.map((node, idx) => {
            const ans = answers[node.id];
            const answered = Object.prototype.hasOwnProperty.call(answers, node.id);
            const skipped = ans === SKIP_ANSWER_SENTINEL;
            const isActive = activeNode?.id === node.id;
            if (!answered && !isActive) return null;
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => onSelectNode(node)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  isActive
                    ? 'border-[#08261e] bg-[#08261e] text-white'
                    : skipped
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-[#08261e]/25 bg-[#08261e]/5 text-[#08261e]'
                }`}
              >
                <span>{answered ? `Topic ${idx + 1}` : 'Current'}</span>
                {answered && <CheckCircle2 className="h-3 w-3" />}
              </button>
            );
          })}
        </div>
      )}

      {activeNode ? (
        <div className="mt-4 space-y-4 border-t border-black/10 pt-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-[#555854]">
                Question {activeQuestionIndex + 1} of {visibleNodes.length}
              </p>
              <h3 className="mt-0.5 text-base font-medium text-[#0c0c0c]">{activeNode.prompt}</h3>
            </div>
            {nextNode && activeNode.id !== nextNode.id && (
              <button
                type="button"
                onClick={() => onSelectNode(nextNode)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-black/10 px-2 py-1 text-[11px] font-medium text-[#555854] hover:bg-[#f7f7f3]"
              >
                <RotateCcw className="h-3 w-3" /> Current Question
              </button>
            )}
          </div>

          {activeNode.type === 'single_select' && activeNode.options && (
            <div className="space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                {activeNode.options.map((opt) => {
                  const effectiveAnswer = optimisticValue !== undefined ? optimisticValue : answers[activeNode.id];
                  const selected = effectiveAnswer === opt.value;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      disabled={saving}
                      onClick={() => void onSubmitAnswer(activeNode, opt.value)}
                      className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition ${
                        selected
                          ? 'border-[#08261e] bg-[#08261e]/8 font-semibold text-[#08261e] ring-1 ring-[#08261e]'
                          : 'border-black/12 bg-white text-[#0c0c0c] hover:border-[#08261e]/50 hover:bg-[#f7f7f3]/60'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#08261e]" />}
                    </button>
                  );
                })}
                {activeNode.allowOther && (
                  <button
                    type="button"
                    onClick={() => setOtherOpen((v) => !v)}
                    className="flex w-full items-center justify-between rounded-xl border border-dashed border-black/20 bg-white px-4 py-3 text-left text-sm text-[#555854] hover:border-[#08261e]/50"
                  >
                    <span>Other / Custom Goal</span>
                  </button>
                )}
              </div>

              {otherOpen && activeNode.allowOther && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (otherDraft.trim().length < 2) {
                      toast.error('Please enter at least 2 characters');
                      return;
                    }
                    void onSubmitAnswer(activeNode, `${OTHER_ANSWER_PREFIX}${otherDraft.trim()}`);
                  }}
                  className="flex gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-3"
                >
                  <input
                    type="text"
                    maxLength={120}
                    value={otherDraft}
                    onChange={(e) => setOtherDraft(e.target.value)}
                    placeholder="Share your custom goal..."
                    className="flex-1 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm outline-none focus:border-[#08261e]"
                  />
                  <button type="submit" disabled={saving} className="rounded-lg bg-[#08261e] px-3 py-1.5 text-xs font-semibold text-[#eabf36]">
                    Save
                  </button>
                </form>
              )}
            </div>
          )}

          {activeNode.type === 'boolean' && (
            <div className="grid grid-cols-2 gap-3">
              {(activeNode.options && activeNode.options.length > 0
                ? activeNode.options
                : [{ value: true, label: 'Yes' }, { value: false, label: 'No' }]
              ).map((opt) => {
                const effectiveAnswer = optimisticValue !== undefined ? optimisticValue : answers[activeNode.id];
                const selected = effectiveAnswer === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    disabled={saving}
                    onClick={() => void onSubmitAnswer(activeNode, opt.value)}
                    className={`flex w-full items-center justify-center rounded-xl border px-4 py-3 text-sm font-medium transition ${
                      selected ? 'border-[#08261e] bg-[#08261e] text-white' : 'border-black/12 bg-white text-[#0c0c0c] hover:border-[#08261e]/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          {activeNode.type === 'short_text' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onSubmitAnswer(activeNode, draftText.trim());
              }}
              className="space-y-2.5"
            >
              <textarea
                rows={3}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                maxLength={activeNode.maxLength ?? 240}
                placeholder="Share your thoughts or goal in your own words..."
                className="w-full rounded-xl border border-black/15 bg-white p-3 text-sm outline-none focus:border-[#08261e]"
              />
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-[#555854]">
                  {draftText.trim().length} / {activeNode.maxLength ?? 240}
                </span>
                <button type="submit" disabled={saving} className="rounded-xl bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45]">
                  {saving ? 'Saving...' : 'Save & Continue'}
                </button>
              </div>
            </form>
          )}

          {activeNode.allowSkip && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void onSubmitAnswer(activeNode, SKIP_ANSWER_SENTINEL)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#555854] hover:text-[#08261e]"
              >
                <SkipForward className="h-3.5 w-3.5" /> Skip for now
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#08261e]/20 bg-[#08261e]/5 p-4 text-xs">
          <div>
            <p className="font-semibold text-[#08261e]">All tailored questions answered</p>
            <p className="mt-0.5 text-[#333633]">Click any topic badge above to change an answer, or return to Daily Hub.</p>
          </div>
          <button type="button" onClick={onBackToDailyHub} className="rounded-lg bg-[#08261e] px-3 py-1.5 font-semibold text-[#eabf36]">
            Back to Daily Hub
          </button>
        </div>
      )}
    </section>
  );
}
