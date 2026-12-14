'use client';

import React from 'react';
import { Hour12Selector } from '@/components/ui/TimePicker12h';
import type { NotificationChannel } from '@/core/escalation';
import type { EngineConfigJson } from '@/db/config-repo';
import { COMMON_TIMEZONES } from '@/lib/brand';

export function ConfigSchedulerTab({
  draftConfig,
  setDraftConfig,
}: {
  draftConfig: EngineConfigJson;
  setDraftConfig: React.Dispatch<React.SetStateAction<EngineConfigJson>>;
}) {
  function updateFallbackOrder(index: number, channel: NotificationChannel) {
    const next = [...draftConfig.channelFallbackChain];
    const existingIdx = next.indexOf(channel);
    if (existingIdx !== -1 && existingIdx !== index) {
      next[existingIdx] = next[index]!;
    }
    next[index] = channel;
    setDraftConfig({ ...draftConfig, channelFallbackChain: next });
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="space-y-4 rounded-xl border border-black/10 bg-white p-5">
        <h2 className="text-sm font-semibold text-[#0c0c0c]">Follow-up &amp; Quiet Hours</h2>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium text-[#555854]">Reminder Interval (hrs)</label>
            <input
              type="number"
              step="0.5"
              min="0.25"
              max="72"
              value={draftConfig.reminderIntervalHours}
              onChange={(e) => setDraftConfig({ ...draftConfig, reminderIntervalHours: Number(e.target.value) })}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-[#555854]">Max Reminders Before Escalate</label>
            <input
              type="number"
              min="0"
              max="20"
              value={draftConfig.maxReminders}
              onChange={(e) => setDraftConfig({ ...draftConfig, maxReminders: Number(e.target.value) })}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-[#555854]">Quiet Hours Start</label>
            <Hour12Selector
              value={draftConfig.quietHours.startHour}
              onChange={(h) => {
                if (h === null) return;
                setDraftConfig({ ...draftConfig, quietHours: { ...draftConfig.quietHours, startHour: h } });
              }}
              ariaLabel="Global quiet start hour"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-[#555854]">Quiet Hours End / Open</label>
            <Hour12Selector
              value={draftConfig.quietHours.endHour}
              onChange={(h) => {
                if (h === null) return;
                setDraftConfig({ ...draftConfig, quietHours: { ...draftConfig.quietHours, endHour: h } });
              }}
              ariaLabel="Global quiet end hour"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#555854]">Default Family Timezone</label>
          <select
            value={draftConfig.quietHours.timezone}
            onChange={(e) =>
              setDraftConfig({ ...draftConfig, quietHours: { ...draftConfig.quietHours, timezone: e.target.value } })
            }
            className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
          >
            {!COMMON_TIMEZONES.some((tz) => tz.value === draftConfig.quietHours.timezone) && (
              <option value={draftConfig.quietHours.timezone}>{draftConfig.quietHours.timezone}</option>
            )}
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#555854]">Channel Fallback Chain Order</label>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {[0, 1, 2].map((idx) => (
              <select
                key={idx}
                value={draftConfig.channelFallbackChain[idx] ?? 'email'}
                onChange={(e) => updateFallbackOrder(idx, e.target.value as NotificationChannel)}
                className="rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-2 font-mono text-xs"
              >
                <option value="whatsapp">whatsapp</option>
                <option value="sms">sms</option>
                <option value="email">email</option>
              </select>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-black/10 bg-white p-5">
        <h2 className="text-sm font-semibold text-[#0c0c0c]">Routing &amp; Announcement Summary</h2>
        <p className="text-xs text-[#555854]">
          Escalations move unresponsive threads to Needs Attention or fallback channels. Use{' '}
          <strong>Notices &amp; Resources</strong> to configure Student/Parent plaque notices and curated content cards with live template previews.
        </p>
        <div className="space-y-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-xs">
          <div className="flex justify-between">
            <span className="text-[#555854]">Escalation Action</span>
            <span className="font-mono font-semibold text-[#08261e]">{draftConfig.escalationAction}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#555854]">Active Notice</span>
            <span className="font-semibold text-[#0c0c0c]">
              {draftConfig.plaqueNotice?.enabled
                ? `${draftConfig.plaqueNotice.audience ?? 'both'} · ${draftConfig.plaqueNotice.displayMode ?? 'banner'}`
                : 'Disabled'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#555854]">Published Resource Cards</span>
            <span className="font-mono font-semibold text-[#08261e]">{(draftConfig.resources ?? []).length}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
