'use client';

import React, { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  HelpCircle,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { Modal } from '@/components/ui/Modal';
import { apiFetchJson } from '@/lib/api-client';
import type { EngineConfigJson } from '@/db/config-repo';
import type { ParentPortalOverviewPayload } from './ParentPortalClient';

interface ParentRightRailPanelProps {
  studentId: string;
  croName: string;
  preferredChannel: 'whatsapp' | 'sms' | 'email';
  quietStart: number | null;
  quietEnd: number | null;
  timezone: string;
  guardians: ParentPortalOverviewPayload['guardians'];
  resources: NonNullable<EngineConfigJson['resources']>;
  onOpenProfile: () => void;
  onOpenHelp: () => void;
  onDataUpdated: (next: ParentPortalOverviewPayload) => void;
}

/**
 * Parent portal right rail: Advisor quick summary, multi-guardian CRUD, and collapsible family resources.
 */
export function ParentRightRailPanel({
  studentId,
  croName,
  preferredChannel,
  quietStart,
  quietEnd,
  timezone,
  guardians,
  resources,
  onOpenProfile,
  onOpenHelp,
  onDataUpdated,
}: ParentRightRailPanelProps) {
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [addGuardianOpen, setAddGuardianOpen] = useState(false);

  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('+91');
  const [gEmail, setGEmail] = useState('');
  const [gRel, setGRel] = useState<'parent' | 'guardian'>('guardian');
  const [gBusy, setGBusy] = useState(false);

  const [menuGuardianId, setMenuGuardianId] = useState<string | null>(null);
  const [editingGuardian, setEditingGuardian] = useState<{
    id: string;
    name: string;
    phone: string;
    relationship: 'parent' | 'guardian';
  } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);

  async function handleAddGuardian(e: React.FormEvent) {
    e.preventDefault();
    if (gBusy) return;
    setGBusy(true);
    try {
      const res = await apiFetchJson<ParentPortalOverviewPayload>('/api/parent/guardians', {
        method: 'POST',
        body: {
          studentId,
          name: gName.trim(),
          phone: gPhone.trim(),
          email: gEmail.trim(),
          relationship: gRel,
        },
      });
      if (!res.ok || !res.data) throw new Error(res.errorMessage || 'Could not add guardian');
      onDataUpdated(res.data);
      setGName('');
      setGPhone('+91');
      setGEmail('');
      setAddGuardianOpen(false);
      toast.success('Guardian added to student profile.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add guardian');
    } finally {
      setGBusy(false);
    }
  }

  async function handleEditGuardianSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingGuardian || editBusy) return;
    setEditBusy(true);
    try {
      const res = await apiFetchJson<ParentPortalOverviewPayload>('/api/parent/guardians', {
        method: 'PATCH',
        body: {
          studentId,
          guardianLinkId: editingGuardian.id,
          name: editingGuardian.name.trim(),
          phone: editingGuardian.phone.trim(),
          relationship: editingGuardian.relationship,
        },
      });
      if (!res.ok || !res.data) {
        toast.error(res.errorMessage || 'Could not update guardian');
        return;
      }
      onDataUpdated(res.data);
      setEditingGuardian(null);
      toast.success('Guardian details updated.');
    } finally {
      setEditBusy(false);
    }
  }

  async function handleRemoveGuardianConfirmed() {
    if (!removeTarget) return;
    const res = await apiFetchJson<ParentPortalOverviewPayload>('/api/parent/guardians', {
      method: 'DELETE',
      body: { studentId, guardianLinkId: removeTarget.id },
    });
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Could not remove guardian');
    }
    onDataUpdated(res.data);
    toast.success(`Removed ${removeTarget.name}.`);
  }

  return (
    <div className="space-y-4 lg:col-span-4">
      <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0c0c0c]">Advisor &amp; Preferences</h2>
          <button
            type="button"
            onClick={onOpenProfile}
            className="cursor-pointer rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-semibold text-[#08261e] hover:bg-white"
          >
            Edit in Profile
          </button>
        </div>
        <div className="mt-3 space-y-2 rounded-xl bg-[#f7f7f3] p-3 text-xs">
          <p className="font-semibold text-[#0c0c0c]">Advisor: {croName}</p>
          <p className="text-[11px] text-[#555854]">
            Channel: <span className="font-mono uppercase">{preferredChannel}</span> · Quiet Hours:{' '}
            {quietStart !== null && quietEnd !== null ? `${quietStart}:00-${quietEnd}:00` : '8 PM - 8 AM'}{' '}
            ({timezone})
          </p>
          <button
            type="button"
            onClick={onOpenHelp}
            className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#08261e] hover:underline"
          >
            <HelpCircle className="h-3.5 w-3.5" /> Message Advisor / Support
          </button>
        </div>
      </section>

      <section id="guardians" className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#0c0c0c]">
            <Users className="h-4 w-4 text-[#08261e]" />
            Parents &amp; Guardians ({guardians.length}/5)
          </h2>
          {guardians.length < 5 && (
            <button
              type="button"
              onClick={() => setAddGuardianOpen((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-semibold text-[#08261e] hover:bg-white"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          )}
        </div>

        <ul className="mt-3 space-y-2">
          {guardians.map((g) => (
            <li
              key={g.id}
              className="relative flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold text-[#0c0c0c]">
                  {g.name}{' '}
                  <span className="font-normal text-[#555854]">
                    ({g.isPrimary ? 'Primary' : g.relationship})
                  </span>
                </p>
                <p className="truncate font-mono text-[11px] text-[#555854]">
                  {g.phone} · {g.email}
                </p>
              </div>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuGuardianId((cur) => (cur === g.id ? null : g.id))}
                  aria-label={`Guardian options for ${g.name}`}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[#555854] hover:bg-white hover:text-[#0c0c0c]"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
                {menuGuardianId === g.id && (
                  <div className="absolute right-0 z-20 mt-1 w-36 rounded-xl border border-black/15 bg-white p-1 shadow-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuGuardianId(null);
                        setEditingGuardian({
                          id: g.id,
                          name: g.name,
                          phone: g.phone,
                          relationship: g.relationship,
                        });
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[#f7f7f3]"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#08261e]" /> Edit
                    </button>
                    {!g.isPrimary && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuGuardianId(null);
                          setRemoveTarget({ id: g.id, name: g.name });
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>

        {addGuardianOpen && guardians.length < 5 && (
          <form
            onSubmit={handleAddGuardian}
            className="mt-4 space-y-2.5 border-t border-black/10 pt-3 text-xs"
          >
            <p className="flex items-center gap-1.5 font-semibold text-[#0c0c0c]">
              <UserPlus className="h-3.5 w-3.5 text-[#08261e]" />
              Add Parent or Guardian
            </p>
            <input
              type="text"
              required
              minLength={2}
              value={gName}
              onChange={(e) => setGName(e.target.value)}
              placeholder="Full Name *"
              className="w-full rounded-lg border border-black/15 px-3 py-1.5 text-xs outline-none focus:border-[#08261e]"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="tel"
                required
                value={gPhone}
                onChange={(e) => setGPhone(e.target.value)}
                placeholder="+9198... *"
                className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
              />
              <select
                value={gRel}
                onChange={(e) => setGRel(e.target.value as 'parent' | 'guardian')}
                className="rounded-lg border border-black/15 bg-white px-2 py-1.5 text-xs outline-none focus:border-[#08261e]"
              >
                <option value="parent">Parent</option>
                <option value="guardian">Guardian</option>
              </select>
            </div>
            <input
              type="email"
              required
              value={gEmail}
              onChange={(e) => setGEmail(e.target.value)}
              placeholder="Email Address *"
              className="w-full rounded-lg border border-black/15 px-3 py-1.5 text-xs outline-none focus:border-[#08261e]"
            />
            <button
              type="submit"
              disabled={gBusy}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#08261e]/25 bg-white py-1.5 font-semibold text-[#08261e] hover:bg-[#08261e]/5 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {gBusy ? 'Adding...' : 'Add Guardian'}
            </button>
          </form>
        )}
      </section>

      {resources.length > 0 && (
        <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setResourcesOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#0c0c0c]"
          >
            <span className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#08261e]" />
              Family Guides &amp; Open Resources ({resources.length})
            </span>
            {resourcesOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {resourcesOpen && (
            <div className="mt-3 space-y-2.5">
              {resources.map((card) => (
                <a
                  key={card.id}
                  href={card.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group block overflow-hidden rounded-xl border border-black/10 bg-[#f7f7f3] transition hover:border-[#08261e]/40 hover:bg-white"
                >
                  {card.imageUrl && (
                    <img
                      src={card.imageUrl}
                      alt={card.title}
                      loading="lazy"
                      decoding="async"
                      className="h-24 w-full object-cover"
                    />
                  )}
                  <div className="p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#08261e]">
                        {card.category}
                      </span>
                      <ExternalLink className="h-3 w-3 text-[#555854] group-hover:text-[#08261e]" />
                    </div>
                    <h3 className="mt-1 text-xs font-semibold text-[#0c0c0c] group-hover:text-[#08261e]">
                      {card.title}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#555854]">{card.description}</p>
                  </div>
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      <Modal
        open={editingGuardian !== null}
        onClose={() => setEditingGuardian(null)}
        title="Edit Guardian"
        subtitle="Update guardian contact details for companion notifications"
        maxWidthClass="max-w-sm"
      >
        {editingGuardian && (
          <form onSubmit={handleEditGuardianSubmit} className="space-y-3 text-xs">
            <input
              type="text"
              required
              value={editingGuardian.name}
              onChange={(e) => setEditingGuardian({ ...editingGuardian, name: e.target.value })}
              placeholder="Full name"
              className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="tel"
                required
                value={editingGuardian.phone}
                onChange={(e) => setEditingGuardian({ ...editingGuardian, phone: e.target.value })}
                placeholder="+91..."
                className="rounded-lg border border-black/15 bg-white px-3 py-2 font-mono text-xs"
              />
              <select
                value={editingGuardian.relationship}
                onChange={(e) =>
                  setEditingGuardian({
                    ...editingGuardian,
                    relationship: e.target.value as 'parent' | 'guardian',
                  })
                }
                className="rounded-lg border border-black/15 bg-white px-2.5 py-2 text-xs"
              >
                <option value="parent">Parent</option>
                <option value="guardian">Guardian</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingGuardian(null)}
                className="rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="rounded-lg bg-[#08261e] px-3.5 py-1.5 font-semibold text-[#eabf36] disabled:opacity-50"
              >
                {editBusy ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title={`Remove Guardian ${removeTarget?.name ?? ''}?`}
        blastRadiusSummary="Revokes companion portal access for this guardian on this student profile."
        confirmLabel="Remove Guardian"
        requireReason={false}
        onConfirm={handleRemoveGuardianConfirmed}
      />
    </div>
  );
}
