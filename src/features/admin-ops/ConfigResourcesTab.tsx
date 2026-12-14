'use client';

import React from 'react';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { PhysicalPlaque } from '@/components/ui/PhysicalPlaque';
import type { EngineConfigJson, PlaqueNoticeConfig, ResourceCardConfig } from '@/db/config-repo';

const BASE_NOTICE: PlaqueNoticeConfig = {
  enabled: true,
  tone: 'info',
  audience: 'both',
  displayMode: 'banner',
  title: 'Important Notice',
  message: '',
};

export function ConfigResourcesTab({
  draftConfig,
  setDraftConfig,
  previewRole,
  setPreviewRole,
}: {
  draftConfig: EngineConfigJson;
  setDraftConfig: React.Dispatch<React.SetStateAction<EngineConfigJson>>;
  previewRole: 'student' | 'parent';
  setPreviewRole: (role: 'student' | 'parent') => void;
}) {
  const patchNotice = (patch: Partial<PlaqueNoticeConfig>) =>
    setDraftConfig({
      ...draftConfig,
      plaqueNotice: { ...(draftConfig.plaqueNotice ?? BASE_NOTICE), ...patch },
    });

  const patchCard = (idx: number, patch: Partial<ResourceCardConfig>) => {
    const next = [...(draftConfig.resources ?? [])];
    next[idx] = { ...next[idx]!, ...patch };
    setDraftConfig({ ...draftConfig, resources: next });
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        <section className="space-y-4 rounded-xl border border-black/10 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0c0c0c]">Student &amp; Parent Notice</h2>
            <label className="flex items-center gap-2 text-xs font-medium text-[#0c0c0c]">
              <input
                type="checkbox"
                checked={draftConfig.plaqueNotice?.enabled ?? false}
                onChange={(e) => patchNotice({ enabled: e.target.checked, message: draftConfig.plaqueNotice?.message ?? 'Notice text...' })}
              />
              Show live notice
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block font-medium text-[#555854]">Notice Title</label>
              <input
                type="text"
                maxLength={80}
                value={draftConfig.plaqueNotice?.title ?? ''}
                onChange={(e) => patchNotice({ title: e.target.value })}
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-[#555854]">Audience</label>
              <select
                value={draftConfig.plaqueNotice?.audience ?? 'both'}
                onChange={(e) => patchNotice({ audience: e.target.value as 'both' | 'student' | 'parent' })}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="both">Both</option>
                <option value="student">Students Only</option>
                <option value="parent">Parents Only</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#555854]">Style</label>
              <select
                value={draftConfig.plaqueNotice?.displayMode ?? 'banner'}
                onChange={(e) => patchNotice({ displayMode: e.target.value as 'banner' | 'popup' })}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="banner">Top Plaque Banner</option>
                <option value="popup">Popup Dialog</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[#555854]">Tone</label>
              <select
                value={draftConfig.plaqueNotice?.tone ?? 'info'}
                onChange={(e) => patchNotice({ tone: e.target.value as 'info' | 'caution' })}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="info">Info (Emerald / Ivory)</option>
                <option value="caution">Caution (Warm Gold)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#555854]">Button Label (Optional)</label>
              <input
                type="text"
                maxLength={40}
                value={draftConfig.plaqueNotice?.ctaLabel ?? ''}
                placeholder="View Schedule"
                onChange={(e) => patchNotice({ ctaLabel: e.target.value || undefined })}
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block font-medium text-[#555854]">Button Link (/...)</label>
              <input
                type="text"
                maxLength={80}
                value={draftConfig.plaqueNotice?.ctaHref ?? ''}
                placeholder="/app#mentor-sessions"
                onChange={(e) => patchNotice({ ctaHref: e.target.value || undefined })}
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-[#555854]">Message (5 to 240 chars)</label>
            <textarea
              rows={2}
              maxLength={240}
              value={draftConfig.plaqueNotice?.message ?? ''}
              onChange={(e) => patchNotice({ message: e.target.value })}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
            />
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-black/10 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#0c0c0c]">
                Curated Resource Cards ({(draftConfig.resources ?? []).length}/12)
              </h2>
              <p className="text-xs text-[#555854]">
                Add GitHub repos, open-source blogs, or study guides with safe HTTPS links
              </p>
            </div>
            <button
              type="button"
              disabled={(draftConfig.resources ?? []).length >= 12}
              onClick={() =>
                setDraftConfig({
                  ...draftConfig,
                  resources: [
                    ...(draftConfig.resources ?? []),
                    {
                      id: `res_${Date.now().toString(36)}`,
                      title: 'New Learning Guide',
                      description: 'Short description for cohort learners and families.',
                      category: 'guide',
                      audience: 'both',
                      href: 'https://github.com/saijyothikumar',
                      imageUrl: '/images/guides/start-local-ai.png',
                      ctaLabel: 'Open',
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-black/15 bg-[#f7f7f3] px-3 py-1.5 text-xs font-medium text-[#08261e] hover:bg-white disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Add Resource
            </button>
          </div>

          <div className="space-y-3">
            {(draftConfig.resources ?? []).map((card, idx) => (
              <div key={card.id} className="space-y-2.5 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#08261e]">Card #{idx + 1}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...(draftConfig.resources ?? [])];
                      next.splice(idx, 1);
                      setDraftConfig({ ...draftConfig, resources: next });
                    }}
                    aria-label={`Remove resource ${card.title}`}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </button>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    maxLength={90}
                    value={card.title}
                    onChange={(e) => patchCard(idx, { title: e.target.value })}
                    placeholder="Card title"
                    className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 sm:col-span-2"
                  />
                  <select
                    value={card.audience}
                    onChange={(e) => patchCard(idx, { audience: e.target.value as ResourceCardConfig['audience'] })}
                    className="rounded-lg border border-black/15 bg-white px-2 py-1.5"
                  >
                    <option value="both">Both</option>
                    <option value="student">Student Only</option>
                    <option value="parent">Parent Only</option>
                  </select>
                </div>

                <input
                  type="text"
                  maxLength={220}
                  value={card.description}
                  onChange={(e) => patchCard(idx, { description: e.target.value })}
                  placeholder="Short summary..."
                  className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5"
                />

                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    value={card.category}
                    onChange={(e) => patchCard(idx, { category: e.target.value as ResourceCardConfig['category'] })}
                    className="rounded-lg border border-black/15 bg-white px-2 py-1.5"
                  >
                    <option value="github">GitHub Repo</option>
                    <option value="blog">Blog Article</option>
                    <option value="guide">Study Guide</option>
                    <option value="project">Project Idea</option>
                  </select>
                  <input
                    type="text"
                    maxLength={300}
                    value={card.href}
                    onChange={(e) => patchCard(idx, { href: e.target.value })}
                    placeholder="https://github.com/..."
                    className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono sm:col-span-2"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    value={card.imageUrl ?? ''}
                    onChange={(e) => patchCard(idx, { imageUrl: e.target.value || undefined })}
                    className="rounded-lg border border-black/15 bg-white px-2 py-1.5"
                  >
                    <option value="">No Cover</option>
                    <option value="/images/guides/ai-skills-harnesses.png">AI: Skills &amp; Harnesses</option>
                    <option value="/images/guides/local-vs-frontier.png">AI: Local vs Frontier</option>
                    <option value="/images/guides/start-local-ai.png">AI: Start Local AI</option>
                    <option value="/images/guides/family-focus.png">Guide: Family Focus</option>
                  </select>
                  <input
                    type="text"
                    maxLength={300}
                    value={card.imageUrl ?? ''}
                    onChange={(e) => patchCard(idx, { imageUrl: e.target.value || undefined })}
                    placeholder="Or paste safe HTTPS image URL"
                    className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <div className="sticky top-20 rounded-2xl border border-black/15 bg-[#f7f7f3] p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#08261e]">
                Live Portal Template Preview
              </p>
              <p className="text-xs text-[#555854]">Preview exact layout before publishing</p>
            </div>
            <div className="inline-flex rounded-lg border border-black/10 bg-white p-0.5 text-[11px]">
              {(['student', 'parent'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setPreviewRole(r)}
                  className={`rounded-md px-2.5 py-1 font-medium capitalize ${
                    previewRole === r ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-black/10 bg-white p-3.5">
            <div className="flex items-center justify-between border-b border-black/10 pb-2 text-[11px] font-semibold text-[#08261e]">
              <span>{previewRole === 'student' ? 'Student Workspace (/app)' : 'Parent Overview (/parent)'}</span>
              <span className="font-mono text-[10px] text-[#555854]">
                Mode: {draftConfig.plaqueNotice?.displayMode ?? 'banner'}
              </span>
            </div>

            {draftConfig.plaqueNotice?.enabled &&
            (draftConfig.plaqueNotice.audience === 'both' ||
              !draftConfig.plaqueNotice.audience ||
              draftConfig.plaqueNotice.audience === previewRole) ? (
              <PhysicalPlaque notice={draftConfig.plaqueNotice} viewerRole={previewRole} previewInline />
            ) : (
              <p className="rounded-lg border border-dashed border-black/15 p-3 text-center text-[11px] text-[#555854]">
                No notice visible to {previewRole}s under current filter.
              </p>
            )}

            <div className="space-y-2 pt-2">
              <p className="text-[11px] font-semibold text-[#0c0c0c]">
                Curated Resource Cards ({previewRole})
              </p>
              {(draftConfig.resources ?? [])
                .filter((r) => r.audience === 'both' || r.audience === previewRole)
                .map((r) => (
                  <div key={r.id} className="overflow-hidden rounded-xl border border-black/10 bg-[#f7f7f3]">
                    {r.imageUrl && (
                      <div className="h-16 w-full overflow-hidden border-b border-black/5 bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={r.imageUrl} alt={r.title} className="h-full w-full object-cover" />
                      </div>
                    )}
                    <div className="p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="rounded bg-[#08261e]/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#08261e]">
                          {r.category}
                        </span>
                        <ExternalLink className="h-3 w-3 text-[#555854]" />
                      </div>
                      <p className="mt-1 text-xs font-semibold text-[#0c0c0c]">{r.title}</p>
                      <p className="text-[11px] text-[#555854]">{r.description}</p>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
