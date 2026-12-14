'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, Lock } from 'lucide-react';

interface ReflectionLogEntry {
  id: string;
  log_type: string;
  log_date: string;
  status: string;
  payload: unknown;
}

export function StudentPrivateReflectionsCard({
  logs,
}: {
  logs: ReflectionLogEntry[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const reflections = useMemo(() => {
    return logs
      .filter((l) => l.log_type === 'study_health' && l.status === 'submitted')
      .map((l) => {
        const p = (l.payload ?? {}) as {
          reflectionNote?: string;
          studyMinutes?: number;
          subjects?: string;
        };
        return {
          id: l.id,
          logDate: l.log_date,
          studyMinutes: Number(p.studyMinutes ?? 0),
          subjects: p.subjects ?? '',
          note: (p.reflectionNote ?? '').trim(),
        };
      })
      .filter((r) => r.note.length > 0);
  }, [logs]);

  return (
    <div className="rounded-xl border border-black/10 bg-[#f7f7f3] px-3 py-2.5 text-xs">
      <button
        type="button"
        onClick={() => {
          setExpanded((v) => {
            if (v) setRevealed(false);
            return !v;
          });
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#08261e]">
          <Lock className="h-3.5 w-3.5" />
          Private Reflections Archive ({reflections.length})
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#555854]">
          {expanded ? 'Hide' : 'Locked'}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 border-t border-black/10 pt-2.5">
          {!revealed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-black/15 bg-white px-3 py-2">
              <span className="text-[11px] text-[#555854]">
                Hidden by default for privacy (never shared with Parents or Advisors).
              </span>
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#08261e] px-2.5 py-1 text-[11px] font-semibold text-[#eabf36]"
              >
                <Eye className="h-3 w-3" /> Show Reflections
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium text-[#555854]">
                  Visible only to you on this screen
                </span>
                <button
                  type="button"
                  onClick={() => setRevealed(false)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[#08261e] underline"
                >
                  <EyeOff className="h-3 w-3" /> Lock Again
                </button>
              </div>
              {reflections.length === 0 ? (
                <p className="rounded-lg bg-white px-3 py-2 text-[11px] text-[#555854]">
                  No reflection notes saved yet. Add a quick note in your daily check-in.
                </p>
              ) : (
                <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1">
                  {reflections.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-black/10 bg-white px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-[#555854]">
                        <span className="font-mono font-semibold text-[#08261e]">{r.logDate}</span>
                        <span>
                          {r.studyMinutes}m{r.subjects ? ` · ${r.subjects}` : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#0c0c0c]">{r.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
