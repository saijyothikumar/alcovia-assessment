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

export interface ConsistencyPoint {
  logDate: string;
  status: string;
  studyMinutes: number;
}

export function EngagementConsistencyChart({ data }: { data: ConsistencyPoint[] }) {
  const chartData = [...data]
    .reverse()
    .slice(-10)
    .map((d) => ({
      date: d.logDate.slice(5),
      minutes: d.status === 'submitted' ? d.studyMinutes : d.status === 'streak_frozen' ? 15 : 0,
      status: d.status,
    }));

  if (chartData.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-black/10 bg-[#f7f7f3] text-xs text-[#555854]">
        No daily check-in activity logged yet.
      </div>
    );
  }

  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(12,12,12,0.08)" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#555854' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#555854' }} axisLine={false} tickLine={false} unit="m" />
          <Tooltip
            contentStyle={{
              backgroundColor: '#ffffff',
              borderColor: 'rgba(12,12,12,0.12)',
              borderRadius: '10px',
              fontSize: '12px',
            }}
            formatter={(value: unknown, _name: unknown, item: { payload?: { status?: string } }) => {
              const st = item?.payload?.status;
              if (st === 'streak_frozen') return ['Streak Freeze Used', 'Status'];
              if (st === 'missed') return ['Missed Check-In', 'Status'];
              return [`${String(value)} mins`, 'Deep Study'];
            }}
          />
          <Bar dataKey="minutes" radius={[6, 6, 0, 0]} maxBarSize={36}>
            {chartData.map((entry, idx) => (
              <Cell
                key={idx}
                fill={
                  entry.status === 'submitted'
                    ? '#08261e'
                    : entry.status === 'streak_frozen'
                      ? '#eabf36'
                      : '#dc2626'
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
