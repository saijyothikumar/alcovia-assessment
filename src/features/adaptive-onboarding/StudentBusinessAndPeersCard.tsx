'use client';

import React, { useMemo, useState } from 'react';
import {
  Archive,
  Award,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  MessageSquare,
  Plus,
  Rocket,
  RotateCcw,
  Send,
  Sparkles,
  Square,
} from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { apiFetchJson } from '@/lib/api-client';

export interface StudentBusinessInitiative {
  id: string;
  title: string;
  summary: string;
  currentPhase: 'discovery' | 'prototype' | 'launch' | 'growth';
  status: 'active' | 'completed' | 'stopped';
  stoppedReason?: string | null;
  completedAt?: string | null;
  mentorFeedback: string | null;
  achievements: string[];
  tasks: Array<{
    id: string;
    phase: string;
    title: string;
    status: string;
    dueLabel: string | null;
  }>;
  comments: Array<{
    id: string;
    authorName: string;
    authorRole: string;
    body: string;
    createdAt: string;
  }>;
}

const PHASES: Array<{ key: 'discovery' | 'prototype' | 'launch' | 'growth'; label: string }> = [
  { key: 'discovery', label: 'Discovery' },
  { key: 'prototype', label: 'Prototype' },
  { key: 'launch', label: 'Launch' },
  { key: 'growth', label: 'Growth' },
];

export const PEER_PROJECTS = [
  {
    id: 'peer-1',
    builder: 'Ananya S. · Cohort 04',
    title: 'Campus Zero-Waste Canteen Tracker',
    phase: 'Launch',
    summary: 'QR tray check-in cutting daily hostel food waste by 28% across 3 blocks.',
  },
  {
    id: 'peer-2',
    builder: 'Kabir M. · Cohort 05',
    title: 'Local AI Flashcard Tutor',
    phase: 'Prototype',
    summary: 'Offline Gemma physics drill deck running locally on a student laptop.',
  },
  {
    id: 'peer-3',
    builder: 'Meera R. · Cohort 04',
    title: 'Neighborhood Solar Audit',
    phase: 'Growth',
    summary: 'Weekend rooftop savings calculator used by 14 apartment blocks.',
  },
  {
    id: 'peer-4',
    builder: 'Zoya K. · Cohort 06',
    title: 'Elder UPI Safety Buddy',
    phase: 'Discovery',
    summary: 'Step-by-step banking safety cards tested with 9 senior citizens.',
  },
];

interface StudentBusinessAndPeersCardProps {
  studentId: string;
  isAdminPreview: boolean;
  initiatives: StudentBusinessInitiative[];
  onInitiativesUpdated: (next: StudentBusinessInitiative[]) => void;
}

export function StudentBusinessAndPeersCard({
  studentId,
  isAdminPreview,
  initiatives,
  onInitiativesUpdated,
}: StudentBusinessAndPeersCardProps) {
  const activeProjects = useMemo(
    () => initiatives.filter((i) => i.status === 'active'),
    [initiatives]
  );
  const archivedProjects = useMemo(
    () => initiatives.filter((i) => i.status !== 'active'),
    [initiatives]
  );

  const [selectedId, setSelectedId] = useState<string>(activeProjects[0]?.id ?? '');
  const selected =
    activeProjects.find((i) => i.id === selectedId) ?? activeProjects[0] ?? null;

  const [createOpen, setCreateOpen] = useState(activeProjects.length === 0);
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newPhase, setNewPhase] = useState<'discovery' | 'prototype' | 'launch' | 'growth'>('discovery');

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editPhase, setEditPhase] = useState<'discovery' | 'prototype' | 'launch' | 'growth'>('discovery');
  const [achievement, setAchievement] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [commentBody, setCommentBody] = useState('');

  // Complete / Stop confirmation modal state
  const [statusModal, setStatusModal] = useState<{
    id: string;
    title: string;
    targetStatus: 'completed' | 'stopped';
  } | null>(null);
  const [stopReason, setStopReason] = useState('');

  // History filter
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'completed' | 'stopped'>('all');
  const [busy, setBusy] = useState(false);

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return archivedProjects;
    return archivedProjects.filter((p) => p.status === historyFilter);
  }, [archivedProjects, historyFilter]);

  async function callBusinessApi(body: Record<string, unknown>, successMsg?: string) {
    if (busy) return false;
    setBusy(true);
    const res = await apiFetchJson<{ initiatives?: StudentBusinessInitiative[] }>('/api/app/business', {
      body: { studentId: isAdminPreview ? studentId : undefined, ...body },
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      toast.error(res.errorMessage || 'Could not update project');
      return false;
    }
    onInitiativesUpdated((res.data.initiatives ?? []) as StudentBusinessInitiative[]);
    if (successMsg) toast.success(successMsg);
    return true;
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (newTitle.trim().length < 2) {
      toast.error('Enter a project title (at least 2 characters)');
      return;
    }
    const ok = await callBusinessApi(
      {
        mode: 'create_initiative',
        title: newTitle.trim(),
        summary: newSummary.trim(),
        currentPhase: newPhase,
      },
      'New live venture project started!'
    );
    if (ok) {
      setNewTitle('');
      setNewSummary('');
      setCreateOpen(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const ok = await callBusinessApi(
      {
        mode: 'update_initiative',
        initiativeId: selected.id,
        title: editTitle.trim(),
        summary: editSummary.trim(),
        currentPhase: editPhase,
        achievement: achievement.trim() || undefined,
      },
      'Venture details updated.'
    );
    if (ok) {
      setAchievement('');
      setEditing(false);
    }
  }

  async function handleConfirmStatusChange() {
    if (!statusModal) return;
    if (statusModal.targetStatus === 'stopped' && stopReason.trim().length < 3) {
      toast.error('Please share a brief reason (min 3 chars) for stopping this project');
      return;
    }
    const ok = await callBusinessApi(
      {
        mode: 'set_status',
        initiativeId: statusModal.id,
        status: statusModal.targetStatus,
        stoppedReason: statusModal.targetStatus === 'stopped' ? stopReason.trim() : undefined,
      },
      statusModal.targetStatus === 'completed'
        ? 'Project marked Completed! Parent and Advisor have been notified.'
        : 'Project stopped & archived. Parent and Advisor have been notified.'
    );
    if (ok) {
      setStatusModal(null);
      setStopReason('');
      setHistoryOpen(true);
    }
  }

  return (
    <div className="space-y-4">
      {/* Live Ventures Portfolio (Max 5) */}
      <section
        id="business-venture"
        className="rounded-2xl border border-black/10 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#08261e]/8 text-[#08261e]">
              <Briefcase className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0c0c0c]">
                Real-World Ventures ({activeProjects.length}/5 Live)
              </h2>
              <p className="text-[11px] text-[#555854]">
                Track up to 5 live builds · Completing or stopping notifies your Parent &amp; Advisor
              </p>
            </div>
          </div>

          <SafeTooltip
            content={
              activeProjects.length >= 5
                ? 'Limit of 5 active projects reached — complete or stop one first'
                : 'Start a new tracked project'
            }
          >
            <button
              type="button"
              disabled={activeProjects.length >= 5}
              onClick={() => setCreateOpen((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#08261e] px-3 py-1.5 text-xs font-semibold text-[#eabf36] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              {createOpen ? 'Cancel' : 'New Venture'}
            </button>
          </SafeTooltip>
        </div>

        {/* Create New Venture Form */}
        {createOpen && activeProjects.length < 5 && (
          <form
            onSubmit={handleCreateProject}
            className="mt-3 space-y-2.5 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5 text-xs"
          >
            <p className="font-semibold text-[#08261e]">Launch a Tracked Venture Project</p>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                required
                maxLength={120}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Project title..."
                className="sm:col-span-2 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#08261e]"
              />
              <select
                value={newPhase}
                onChange={(e) =>
                  setNewPhase(e.target.value as 'discovery' | 'prototype' | 'launch' | 'growth')
                }
                className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
              >
                {PHASES.map((p) => (
                  <option key={p.key} value={p.key}>
                    Phase: {p.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              maxLength={400}
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              placeholder="What problem are you testing or building?"
              className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#08261e]"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#eabf36] px-4 py-1.5 text-xs font-semibold text-[#002c45] disabled:opacity-50"
            >
              {busy ? 'Creating...' : 'Create Live Project'}
            </button>
          </form>
        )}

        {/* Active Live Ventures Selector Pills */}
        {activeProjects.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-4 text-xs text-amber-950">
            <p className="font-semibold">No active venture started yet</p>
            <p className="mt-0.5 text-[11px]">
              Use &ldquo;New Venture&rdquo; above to launch your first real-world project and track tasks, achievements, and comments.
            </p>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {activeProjects.map((proj) => {
                const isCurr = selected?.id === proj.id;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(proj.id);
                      setEditing(false);
                    }}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      isCurr
                        ? 'border-[#08261e] bg-[#08261e] text-[#eabf36]'
                        : 'border-black/10 bg-[#f7f7f3] text-[#0c0c0c] hover:bg-white'
                    }`}
                  >
                    {proj.title}
                  </button>
                );
              })}
            </div>

            {selected && (
              <div className="space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5 text-xs">
                {/* Header & Controls */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#0c0c0c]">{selected.title}</h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#08261e]">
                        <Rocket className="h-3 w-3" />
                        {selected.currentPhase}
                      </span>
                    </div>
                    {selected.summary && (
                      <p className="mt-1 text-[#555854]">{selected.summary}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (!editing) {
                          setEditTitle(selected.title);
                          setEditSummary(selected.summary);
                          setEditPhase(selected.currentPhase);
                        }
                        setEditing((v) => !v);
                      }}
                      className="rounded-lg border border-black/15 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#08261e]"
                    >
                      {editing ? 'Close' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStatusModal({
                          id: selected.id,
                          title: selected.title,
                          targetStatus: 'completed',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Complete
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStatusModal({
                          id: selected.id,
                          title: selected.title,
                          targetStatus: 'stopped',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700"
                    >
                      <Square className="h-3 w-3" /> Stop
                    </button>
                  </div>
                </div>

                {/* Phase Progress Pills */}
                <div className="grid grid-cols-4 gap-1.5">
                  {PHASES.map((p, idx) => {
                    const activeIdx = PHASES.findIndex((x) => x.key === selected.currentPhase);
                    const reached = idx <= (activeIdx === -1 ? 0 : activeIdx);
                    const current = p.key === selected.currentPhase;
                    return (
                      <div
                        key={p.key}
                        className={`rounded-lg border px-2 py-1 text-center text-[10px] font-semibold ${
                          current
                            ? 'border-[#08261e] bg-[#08261e] text-[#eabf36]'
                            : reached
                              ? 'border-[#08261e]/25 bg-white text-[#08261e]'
                              : 'border-black/10 bg-white/50 text-[#555854]'
                        }`}
                      >
                        {p.label}
                      </div>
                    );
                  })}
                </div>

                {editing && (
                  <form
                    onSubmit={handleSaveEdit}
                    className="space-y-2 rounded-xl border border-black/10 bg-white p-3"
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="rounded-lg border border-black/15 px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={editPhase}
                        onChange={(e) =>
                          setEditPhase(e.target.value as 'discovery' | 'prototype' | 'launch' | 'growth')
                        }
                        className="rounded-lg border border-black/15 px-2.5 py-1.5 text-xs"
                      >
                        {PHASES.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      maxLength={400}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      placeholder="Summary..."
                      className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={140}
                        value={achievement}
                        onChange={(e) => setAchievement(e.target.value)}
                        placeholder="Add achievement badge (optional)..."
                        className="flex-1 rounded-lg border border-black/15 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-[#eabf36] px-3.5 py-1.5 font-semibold text-[#002c45]"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                {selected.mentorFeedback && (
                  <div className="rounded-lg border border-[#08261e]/15 bg-white px-3 py-2 text-[11px] text-[#08261e]">
                    <strong>Mentor Feedback:</strong> {selected.mentorFeedback}
                  </div>
                )}

                {selected.achievements.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selected.achievements.map((ach, i) => (
                      <span
                        key={`${ach}-${i}`}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-900"
                      >
                        <Award className="h-3 w-3" /> {ach}
                      </span>
                    ))}
                  </div>
                )}

                {/* Action Items + Comments side-by-side */}
                <div className="grid gap-3 md:grid-cols-2">
                  {/* Tasks */}
                  <div className="rounded-xl border border-black/10 bg-white p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#555854]">
                      Tasks ({selected.tasks.filter((t) => t.status === 'done').length}/
                      {selected.tasks.length})
                    </p>
                    <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto pr-1">
                      {selected.tasks.map((task) => {
                        const done = task.status === 'done';
                        return (
                          <button
                            key={task.id}
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void callBusinessApi({
                                mode: 'toggle_task',
                                initiativeId: selected.id,
                                taskId: task.id,
                                status: done ? 'todo' : 'done',
                              })
                            }
                            className="flex w-full items-center gap-2 rounded-lg border border-black/8 bg-[#f7f7f3] px-2.5 py-1.5 text-left text-[11px] hover:bg-white"
                          >
                            {done ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                            ) : (
                              <Circle className="h-3.5 w-3.5 shrink-0 text-[#555854]" />
                            )}
                            <span className={done ? 'line-through opacity-70' : 'font-medium'}>
                              {task.title}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (newTaskTitle.trim().length < 2) return;
                        const ok = await callBusinessApi(
                          {
                            mode: 'add_task',
                            initiativeId: selected.id,
                            phase: selected.currentPhase,
                            title: newTaskTitle.trim(),
                            dueLabel: 'This week',
                          },
                          'Task added'
                        );
                        if (ok) setNewTaskTitle('');
                      }}
                      className="mt-2 flex gap-1.5"
                    >
                      <input
                        type="text"
                        maxLength={140}
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        placeholder="Add task..."
                        className="flex-1 rounded-lg border border-black/15 px-2.5 py-1 text-[11px]"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-[#08261e] px-2.5 py-1 text-[11px] font-semibold text-[#eabf36]"
                      >
                        Add
                      </button>
                    </form>
                  </div>

                  {/* Comments */}
                  <div className="rounded-xl border border-black/10 bg-white p-3">
                    <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#555854]">
                      <MessageSquare className="h-3 w-3" /> Project Notes &amp; Comments (
                      {selected.comments.length})
                    </p>
                    <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto pr-1">
                      {selected.comments.length === 0 ? (
                        <p className="text-[11px] text-[#555854]">
                          Add progress updates, mentor notes, or blockers here.
                        </p>
                      ) : (
                        selected.comments.map((c) => (
                          <div
                            key={c.id}
                            className="rounded-lg border border-black/8 bg-[#f7f7f3] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-semibold text-[#08261e]">{c.authorName}:</span>{' '}
                            <span className="text-[#0c0c0c]">{c.body}</span>
                          </div>
                        ))
                      )}
                    </div>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (commentBody.trim().length < 2) return;
                        const ok = await callBusinessApi(
                          {
                            mode: 'add_comment',
                            initiativeId: selected.id,
                            body: commentBody.trim(),
                          },
                          'Comment added'
                        );
                        if (ok) setCommentBody('');
                      }}
                      className="mt-2 flex gap-1.5"
                    >
                      <input
                        type="text"
                        maxLength={300}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        placeholder="Add progress comment..."
                        className="flex-1 rounded-lg border border-black/15 px-2.5 py-1 text-[11px]"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#08261e] px-2.5 py-1 text-[11px] font-semibold text-[#eabf36]"
                      >
                        <Send className="h-3 w-3" />
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Collapsed Portfolio History (Completed & Stopped with Filters) */}
        <div className="mt-3 border-t border-black/10 pt-3">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#555854] hover:text-[#0c0c0c]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Archive className="h-3.5 w-3.5" />
              Completed &amp; Stopped Projects ({archivedProjects.length})
            </span>
            {historyOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {historyOpen && (
            <div className="mt-2.5 space-y-2 text-xs">
              <div className="flex gap-1.5">
                {(['all', 'completed', 'stopped'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setHistoryFilter(f)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize ${
                      historyFilter === f
                        ? 'bg-[#08261e] text-[#eabf36]'
                        : 'border border-black/10 bg-[#f7f7f3] text-[#555854]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {filteredHistory.length === 0 ? (
                <p className="text-[11px] text-[#555854]">No archived projects in this filter.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {filteredHistory.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-3"
                    >
                      <div>
                        <p className="font-semibold text-[#0c0c0c]">{item.title}</p>
                        <p className="mt-0.5 text-[11px] capitalize text-[#555854]">
                          {item.status} · {item.currentPhase}
                          {item.stoppedReason ? ` · ${item.stoppedReason}` : ''}
                        </p>
                      </div>
                      {activeProjects.length < 5 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void callBusinessApi(
                              {
                                mode: 'set_status',
                                initiativeId: item.id,
                                status: 'active',
                              },
                              'Project restored to live list'
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-black/15 bg-white px-2 py-1 text-[10px] font-semibold text-[#08261e]"
                        >
                          <RotateCcw className="h-3 w-3" /> Resume
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <Modal
        open={statusModal !== null}
        onClose={() => {
          setStatusModal(null);
          setStopReason('');
        }}
        title={
          statusModal?.targetStatus === 'completed'
            ? `Mark "${statusModal.title}" Completed?`
            : `Stop "${statusModal?.title ?? ''}"?`
        }
        subtitle="An update notification will be sent automatically to your linked Parent and Advisor (CRO)."
        maxWidthClass="max-w-md"
        footer={
          statusModal && (
            <>
              <button
                type="button"
                onClick={() => {
                  setStatusModal(null);
                  setStopReason('');
                }}
                className="rounded-lg border border-black/15 px-3 py-1.5 text-xs font-medium text-[#555854]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmStatusChange()}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold text-white ${
                  statusModal.targetStatus === 'completed' ? 'bg-emerald-700' : 'bg-red-700'
                }`}
              >
                {busy ? 'Saving...' : 'Confirm & Notify'}
              </button>
            </>
          )
        }
      >
        {statusModal?.targetStatus === 'stopped' && (
          <textarea
            rows={2}
            maxLength={240}
            value={stopReason}
            onChange={(e) => setStopReason(e.target.value)}
            placeholder="Reason for stopping or pivoting (shared with Parent & Advisor)..."
            className="w-full rounded-lg border border-black/15 p-2.5 text-xs outline-none focus:border-[#08261e]"
          />
        )}
      </Modal>
    </div>
  );
}

export function PeerShowcaseShelf() {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-[#555854]">Peer builds in active cohorts</p>
        <SafeTooltip content="Publishing your own showcase card opens in the next cohort release">
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-black/10 bg-[#f7f7f3] px-2 py-1 text-[10px] font-semibold text-[#555854] opacity-70"
          >
            <Sparkles className="h-3 w-3" /> Publish (Soon)
          </button>
        </SafeTooltip>
      </div>
      <div className="space-y-2">
        {PEER_PROJECTS.map((proj) => (
          <div
            key={proj.id}
            className="rounded-xl border border-black/10 bg-[#f7f7f3] p-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-[#555854]">{proj.builder}</span>
              <span className="rounded bg-[#08261e]/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#08261e]">
                {proj.phase}
              </span>
            </div>
            <p className="mt-1 font-semibold text-[#0c0c0c]">{proj.title}</p>
            <p className="mt-0.5 text-[11px] text-[#555854]">{proj.summary}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
