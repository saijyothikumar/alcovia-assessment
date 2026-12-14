'use client';

import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface QuestionMetricGroup {
  nodeId: string;
  prompt: string;
  totalResponses: number;
  breakdown: Array<{ label: string; count: number }>;
}

const COLORS = ['#08261e', '#d4af37', '#2c6e58', '#6b7280', '#d97706'];

export function QuestionAnalyticsChart({ metrics }: { metrics: QuestionMetricGroup[] }) {
  if (metrics.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-black/10 bg-[#f7f7f3] p-6 text-center text-xs text-[#555854]">
        No onboarding responses collected across active students yet.
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {metrics.map((q) => (
        <section key={q.nodeId} className="rounded-xl border border-black/10 bg-white p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#0c0c0c]">{q.prompt}</h3>
            <span className="shrink-0 rounded bg-[#f7f7f3] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#08261e]">
              {q.totalResponses} responses
            </span>
          </div>

          {q.breakdown.length === 0 ? (
            <p className="mt-4 text-xs text-[#555854]">Open-ended response field.</p>
          ) : (
            <div className="mt-3 h-40 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={q.breakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(12,12,12,0.06)" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#555854' }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={130}
                    tick={{ fontSize: 10, fill: '#0c0c0c' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: 'rgba(12,12,12,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" radius={[0, 6, 6, 0]} maxBarSize={22}>
                    {q.breakdown.map((_, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
