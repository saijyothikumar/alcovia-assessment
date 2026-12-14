'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Flame,
  Shield,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer';
import type {
  AssistantRole,
  AssistantUiCard,
  CopilotTurnResult,
  PendingActionProposal,
} from '@/features/assistant/service';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  toolExecuted?: string;
  uiCard?: AssistantUiCard;
  refused?: boolean;
  provider?: string;
  navigationPath?: string;
  navigationLabel?: string;
  proposal?: PendingActionProposal;
}

const STARTER_PROMPTS_BY_ROLE: Record<AssistantRole, string[]> = {
  ADMIN: [
    'Summarize pipeline & open Needs Attention items',
    'Open Rules, Notices & Question Tree',
    'What is this platform about?',
  ],
  CRO: [
    'Summarize my assigned student cohort',
    'What is this workspace for?',
  ],
  STUDENT: [
    'How is my streak & progress?',
    'How do I navigate to my 1:1 session?',
    'Tell me a quick study joke',
  ],
  PARENT: [
    'How are my children doing?',
    'How do I add another parent or guardian?',
    'What can I do in the family portal?',
  ],
};

function friendlyActionLabel(tool?: string): string {
  switch (tool) {
    case 'get_my_progress':
      return 'Progress Overview';
    case 'get_family_progress':
      return 'Family Overview';
    case 'navigate_app_section':
    case 'navigate_parent_section':
    case 'navigate_ops_route':
      return 'Quick Navigation';
    case 'extract_goal_tags':
      return 'Goal Focus';
    case 'query_pipeline_summary':
    case 'list_my_assigned_students':
      return 'Cohort Summary';
    case 'inspect_student_diagnostics':
    case 'inspect_assigned_student_history':
      return 'Student Diagnostics';
    case 'propose_grant_trial':
    case 'propose_pause_or_resume':
    case 'propose_manual_resend':
      return 'Action Ready';
    default:
      return 'Assistant';
  }
}

export function WorkspaceAssistantDrawer({
  open,
  onClose,
  role,
  onActionCompleted,
}: {
  open: boolean;
  onClose: () => void;
  role: AssistantRole;
  onActionCompleted?: () => void;
}) {
  const router = useRouter();
  const msgSeqRef = useRef(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingProposal, setPendingProposal] = useState<{
    messageId: string;
    proposal: PendingActionProposal;
  } | null>(null);
  const [executedMsgIds, setExecutedMsgIds] = useState<Set<string>>(() => new Set());

  function nextMsgId(suffix: string): string {
    msgSeqRef.current += 1;
    return `msg_${msgSeqRef.current}_${suffix}`;
  }

  async function sendPrompt(promptText: string) {
    const clean = promptText.trim();
    if (!clean || busy) return;
    setBusy(true);
    setInput('');

    setMessages((prev) => [...prev, { id: nextMsgId('u'), sender: 'user', text: clean }]);

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: clean }),
      });
      const data = (await res.json()) as CopilotTurnResult & { error?: string };
      if (!res.ok) {
        toast.error(data.error || 'Assistant request rejected');
        return;
      }

      const assistantId = nextMsgId('a');
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          sender: 'assistant',
          text: data.reply,
          toolExecuted: data.toolExecuted,
          uiCard: data.uiCard,
          refused: data.refused,
          provider: data.provider,
          navigationPath: data.navigationPath,
          navigationLabel: data.navigationLabel,
          proposal: data.proposal,
        },
      ]);

      if (data.proposal) {
        setPendingProposal({ messageId: assistantId, proposal: data.proposal });
      }
    } catch {
      toast.error('Network error contacting Workspace Assistant');
    } finally {
      setBusy(false);
    }
  }

  async function executeProposal(reason: string) {
    if (!pendingProposal) return;
    const { messageId, proposal } = pendingProposal;
    const res = await fetch(proposal.endpoint, {
      method: proposal.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...proposal.payload, reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to execute proposed action');
    }
    setExecutedMsgIds((prev) => {
      const next = new Set(prev);
      next.add(messageId);
      return next;
    });
    setPendingProposal(null);
    toast.success('Action completed and logged cleanly.');
    onActionCompleted?.();
  }

  return (
    <>
      <SlideOverDrawer
        open={open}
        onClose={onClose}
        title="Workspace Assistant"
        subtitle="Role-aware guidance, instant navigation, and live summaries"
        widthClass="max-w-lg"
      >
        <div className="flex h-full flex-col justify-between gap-4">
          <div className="space-y-3">
            {messages.length === 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-xs font-medium text-[#555854]">
                  Suggested questions for your workspace:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {STARTER_PROMPTS_BY_ROLE[role].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => void sendPrompt(sample)}
                      className="rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-1.5 text-left text-xs text-[#0c0c0c] transition hover:border-[#08261e]/40 hover:bg-white"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              {messages.map((m) => {
                const alreadyExecuted = executedMsgIds.has(m.id);
                return (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 text-xs leading-relaxed ${
                      m.sender === 'user'
                        ? 'ml-8 bg-[#08261e] text-[#f7f7f3]'
                        : m.refused
                          ? 'mr-4 border border-red-200 bg-red-50 text-red-900'
                          : 'mr-4 border border-black/10 bg-[#f7f7f3] text-[#0c0c0c]'
                    }`}
                  >
                    {m.sender === 'assistant' && (
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#555854]">
                        <span className="flex items-center gap-1.5">
                          {m.refused ? (
                            <ShieldAlert className="h-3.5 w-3.5 text-red-700" />
                          ) : (
                            <Bot className="h-3.5 w-3.5 text-[#08261e]" />
                          )}
                          <span>
                            {m.refused ? 'Access Restricted' : friendlyActionLabel(m.toolExecuted)}
                          </span>
                        </span>
                        {m.provider && m.provider !== 'system1' && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#08261e]">
                            {m.provider}
                          </span>
                        )}
                      </div>
                    )}

                    <p className="whitespace-pre-wrap">{m.text}</p>

                    {/* Structured Visual Mini Cards */}
                    {m.uiCard?.kind === 'student_progress' && (
                      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-black/10 bg-white p-2.5">
                        <div>
                          <span className="text-[10px] text-[#555854]">Streak</span>
                          <p className="flex items-center gap-1 font-mono text-xs font-semibold text-[#08261e]">
                            <Flame className="h-3.5 w-3.5 text-[#d4af37]" />
                            {m.uiCard.streakDays}d
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#555854]">Freezes</span>
                          <p className="flex items-center gap-1 font-mono text-xs font-semibold text-[#0c0c0c]">
                            <Shield className="h-3.5 w-3.5 text-[#08261e]" />
                            {m.uiCard.streakFreezes}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#555854]">Onboarding</span>
                          <p className="font-mono text-xs font-semibold text-[#08261e]">
                            {m.uiCard.onboardingCompleted ? 'Done' : 'Active'}
                          </p>
                        </div>
                      </div>
                    )}

                    {m.uiCard?.kind === 'parent_family' && m.uiCard.children.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {m.uiCard.children.map((c) => (
                          <div
                            key={c.publicCode}
                            className="flex items-center justify-between rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-semibold text-[#0c0c0c]">
                              {c.studentName} (#{c.publicCode})
                            </span>
                            <span className="font-mono text-[#08261e]">
                              {c.streakDays}d streak · {c.stageLabel}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {m.uiCard?.kind === 'cohort_summary' && (
                      <div className="mt-2.5 rounded-lg border border-black/10 bg-white p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
                          <span>Active Cohort: {m.uiCard.totalStudents}</span>
                          <span className="text-amber-800">
                            Open Alerts: {m.uiCard.openAlerts}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {m.uiCard.breakdown.slice(0, 4).map((b) => (
                            <div key={b.stageLabel} className="flex items-center justify-between text-[11px]">
                              <span className="text-[#555854]">{b.stageLabel}</span>
                              <span className="font-mono font-semibold text-[#08261e]">
                                {b.count}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {m.navigationPath && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          if (m.navigationPath!.includes('#')) {
                            const [pathPart, hashPart] = m.navigationPath!.split('#');
                            if (window.location.pathname === pathPart && hashPart) {
                              document.getElementById(hashPart)?.scrollIntoView({ behavior: 'smooth' });
                              return;
                            }
                          }
                          router.push(m.navigationPath!);
                        }}
                        className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-3 py-1.5 text-[11px] font-semibold text-[#002c45] transition hover:brightness-95"
                      >
                        <span>{m.navigationLabel ?? `Go to ${m.navigationPath}`}</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}

                    {m.proposal &&
                      (alreadyExecuted ? (
                        <span className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-[#08261e]/20 bg-[#08261e]/10 px-2.5 py-1 text-[11px] font-semibold text-[#08261e]">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Completed</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingProposal({ messageId: m.id, proposal: m.proposal! })
                          }
                          className="mt-2.5 inline-flex items-center gap-1 rounded-lg bg-[#eabf36] px-3 py-1.5 text-[11px] font-semibold text-[#002c45]"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Review &amp; Confirm</span>
                        </button>
                      ))}
                  </div>
                );
              })}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendPrompt(input);
            }}
            className="sticky bottom-0 border-t border-black/10 bg-white pt-3"
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                minLength={2}
                maxLength={600}
                placeholder="Ask anything or type where to go..."
                className="flex-1 rounded-xl border border-black/15 px-3 py-2 text-xs outline-none focus:border-[#08261e]"
              />
              <button
                type="submit"
                disabled={busy || input.trim().length < 2}
                className="rounded-xl bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
              >
                {busy ? '...' : 'Ask'}
              </button>
            </div>
          </form>
        </div>
      </SlideOverDrawer>

      <ConfirmModal
        open={pendingProposal !== null}
        onClose={() => setPendingProposal(null)}
        onConfirm={executeProposal}
        title={pendingProposal?.proposal.title ?? 'Confirm Proposed Action'}
        blastRadiusSummary={pendingProposal?.proposal.blastRadiusSummary ?? ''}
        confirmLabel="Confirm & Execute"
      />
    </>
  );
}
