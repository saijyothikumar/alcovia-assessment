'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  KeyRound,
  Loader2,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer';
import { apiFetchJson } from '@/lib/api-client';

interface AccessibilityPrefs {
  highContrast: boolean;
  largeText: boolean;
  reducedMotion: boolean;
}

interface ProfileData {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  mustChangePassword: boolean;
  accessibility: AccessibilityPrefs;
  studentDetails: {
    studentId: string;
    publicCode: string;
    grade: string | null;
    parentName: string;
    parentCode: string | null;
    parentPhone: string;
    parentEmail: string;
    croName: string;
    croCode: string | null;
    pendingParentChange: {
      id: string;
      proposedParentName: string;
      proposedParentPhone: string;
      proposedParentEmail: string;
      status: string;
      createdAt: string;
    } | null;
  } | null;
}

export function applyAccessibilityClasses(prefs: AccessibilityPrefs) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('a11y-high-contrast', Boolean(prefs.highContrast));
  root.classList.toggle('a11y-large-text', Boolean(prefs.largeText));
  root.classList.toggle('a11y-reduced-motion', Boolean(prefs.reducedMotion));
}

export function ProfileSettingsDrawer({
  open,
  onClose,
  initialTab = 'profile',
  extraSection,
}: {
  open: boolean;
  onClose: () => void;
  initialTab?: 'profile' | 'security' | 'accessibility';
  extraSection?: React.ReactNode;
}) {
  const [tab, setTab] = useState<'profile' | 'security' | 'accessibility'>(initialTab);
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [a11y, setA11y] = useState<AccessibilityPrefs>({
    highContrast: false,
    largeText: false,
    reducedMotion: false,
  });
  const [savingProfile, setSavingProfile] = useState(false);

  // Change Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  // Student Parent Change Request
  const [parentReqOpen, setParentReqOpen] = useState(false);
  const [newParentName, setNewParentName] = useState('');
  const [newParentPhone, setNewParentPhone] = useState('+91');
  const [newParentEmail, setNewParentEmail] = useState('');
  const [parentRel, setParentRel] = useState<'parent' | 'guardian'>('parent');
  const [parentReason, setParentReason] = useState('');
  const [submittingParentReq, setSubmittingParentReq] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    apiFetchJson<{ profile?: ProfileData }>('/api/profile', { cache: 'no-store' })
      .then((res) => {
        if (!active || !res.ok || !res.data?.profile) return;
        const p = res.data.profile;
        setProfile(p);
        setName(p.name);
        setPhone(p.phone || '');
        setA11y(p.accessibility);
        applyAccessibilityClasses(p.accessibility);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  async function saveProfile(e?: React.FormEvent, nextA11y?: AccessibilityPrefs) {
    if (e) e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    const targetA11y = nextA11y ?? a11y;
    try {
      const res = await apiFetchJson('/api/profile', {
        method: 'PATCH',
        body: {
          name: name.trim() || undefined,
          phone: phone.trim(),
          accessibility: targetA11y,
        },
      });
      if (!res.ok) {
        toast.error(res.errorMessage || 'Could not update profile');
        return;
      }
      applyAccessibilityClasses(targetA11y);
      toast.success('Profile & preferences saved');
    } catch {
      toast.error('Network error saving profile');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (savingPw) return;
    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }
    setSavingPw(true);
    try {
      const res = await apiFetchJson('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      if (!res.ok) {
        toast.error(res.errorMessage || 'Could not update password');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated successfully');
    } catch {
      toast.error('Network error updating password');
    } finally {
      setSavingPw(false);
    }
  }

  async function handleParentChangeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingParentReq) return;
    setSubmittingParentReq(true);
    try {
      const res = await apiFetchJson('/api/profile', {
        method: 'POST',
        body: {
          proposedParentName: newParentName.trim(),
          proposedParentPhone: newParentPhone.trim(),
          proposedParentEmail: newParentEmail.trim(),
          relationship: parentRel,
          reason: parentReason.trim(),
        },
      });
      if (!res.ok) {
        toast.error(res.errorMessage || 'Could not submit parent change request');
        return;
      }
      toast.success('Parent change request sent to your advisor for approval');
      setParentReqOpen(false);
      setParentReason('');
      const refreshed = await apiFetchJson<{ profile?: ProfileData }>('/api/profile', {
        cache: 'no-store',
      });
      if (refreshed.ok && refreshed.data?.profile) {
        setProfile(refreshed.data.profile);
      }
    } catch {
      toast.error('Network error submitting request');
    } finally {
      setSubmittingParentReq(false);
    }
  }

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="Profile & Settings"
      subtitle="Account details, linked family, password security, and accessibility"
    >
      <div className="mb-4 flex gap-1.5 rounded-xl border border-black/10 bg-[#f7f7f3] p-1">
        {[
          { id: 'profile' as const, label: 'Profile', icon: User },
          { id: 'security' as const, label: 'Password', icon: KeyRound },
          { id: 'accessibility' as const, label: 'Accessibility', icon: Eye },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
                active ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854] hover:text-[#0c0c0c]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading && !profile ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#555854]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading profile...
        </div>
      ) : (
        <div className="space-y-5 text-xs">
          {tab === 'profile' && profile && (
            <>
              <form onSubmit={(e) => void saveProfile(e)} className="space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0c0c0c]">Personal Details</span>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#08261e]">
                    {profile.role}
                    {profile.studentDetails?.publicCode ? ` · #${profile.studentDetails.publicCode}` : ''}
                  </span>
                </div>

                <div>
                  <label className="block font-medium text-[#555854]">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#555854]">Email</label>
                  <input
                    type="email"
                    disabled
                    value={profile.email}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-white/60 px-3 py-2 text-xs text-[#555854]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#555854]">Phone (Optional E.164)</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#eabf36] px-4 py-2 font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
                >
                  {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Save Profile</span>
                </button>
              </form>

              {profile.studentDetails && (
                <div className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-semibold text-[#0c0c0c]">
                      <Users className="h-4 w-4 text-[#08261e]" /> Linked Parent &amp; Advisor
                    </span>
                    {profile.studentDetails.grade && (
                      <span className="rounded bg-[#f7f7f3] px-2 py-0.5 text-[10px] font-medium text-[#555854]">
                        {profile.studentDetails.grade}
                      </span>
                    )}
                  </div>

                  <div className="rounded-lg bg-[#f7f7f3] p-3">
                    <p className="font-semibold text-[#0c0c0c]">
                      {profile.studentDetails.parentName}{' '}
                      {profile.studentDetails.parentCode && (
                        <span className="font-mono text-[10px] text-[#555854]">
                          ({profile.studentDetails.parentCode})
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#555854]">
                      {profile.studentDetails.parentPhone} · {profile.studentDetails.parentEmail}
                    </p>
                    <p className="mt-1.5 text-[11px] text-[#08261e]">
                      Assigned Advisor: <span className="font-semibold">{profile.studentDetails.croName}</span>{' '}
                      {profile.studentDetails.croCode ? `(${profile.studentDetails.croCode})` : ''}
                    </p>
                  </div>

                  {profile.studentDetails.pendingParentChange ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950">
                      <p className="font-semibold">Pending Advisor Approval</p>
                      <p className="mt-0.5">
                        Requested change to {profile.studentDetails.pendingParentChange.proposedParentName} (
                        {profile.studentDetails.pendingParentChange.proposedParentEmail}).
                      </p>
                    </div>
                  ) : !parentReqOpen ? (
                    <button
                      type="button"
                      onClick={() => setParentReqOpen(true)}
                      className="cursor-pointer rounded-lg border border-black/15 px-3 py-1.5 font-medium text-[#08261e] hover:bg-[#f7f7f3]"
                    >
                      Request Parent / Guardian Change
                    </button>
                  ) : (
                    <form onSubmit={handleParentChangeSubmit} className="space-y-2.5 rounded-lg border border-black/10 bg-[#f7f7f3] p-3">
                      <p className="font-semibold text-[#0c0c0c]">
                        Request Parent Change (Sent to Advisor for Approval)
                      </p>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={newParentName}
                        onChange={(e) => setNewParentName(e.target.value)}
                        placeholder="New parent or guardian name"
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="tel"
                          required
                          value={newParentPhone}
                          onChange={(e) => setNewParentPhone(e.target.value)}
                          placeholder="+919876543210"
                          className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono text-xs"
                        />
                        <select
                          value={parentRel}
                          onChange={(e) => setParentRel(e.target.value as 'parent' | 'guardian')}
                          className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="parent">Parent</option>
                          <option value="guardian">Guardian</option>
                        </select>
                      </div>
                      <input
                        type="email"
                        required
                        value={newParentEmail}
                        onChange={(e) => setNewParentEmail(e.target.value)}
                        placeholder="parent@example.com"
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        required
                        minLength={5}
                        value={parentReason}
                        onChange={(e) => setParentReason(e.target.value)}
                        placeholder="Why are you updating your parent contact?"
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setParentReqOpen(false)}
                          className="rounded-lg border border-black/15 bg-white px-3 py-1 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={submittingParentReq}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#08261e] px-3 py-1 font-semibold text-[#eabf36]"
                        >
                          {submittingParentReq && <Loader2 className="h-3 w-3 animate-spin" />}
                          Submit for Approval
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {extraSection}
            </>
          )}

          {tab === 'security' && (
            <form onSubmit={handleChangePassword} className="space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-4">
              <div className="flex items-center gap-2 font-semibold text-[#0c0c0c]">
                <ShieldCheck className="h-4 w-4 text-[#08261e]" />
                <span>Update Password</span>
              </div>
              {profile?.mustChangePassword && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                  You signed in with a temporary password or magic link. Set your personal password below.
                </p>
              )}
              <div>
                <label className="block font-medium text-[#555854]">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-[#555854]">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-[#555854]">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={savingPw}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#eabf36] px-4 py-2 font-semibold text-[#002c45] disabled:opacity-50"
              >
                {savingPw ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>Update Password</span>
              </button>
            </form>
          )}

          {tab === 'accessibility' && (
            <div className="space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-4">
              <div>
                <h3 className="font-semibold text-[#0c0c0c]">Accessibility Preferences</h3>
                <p className="mt-0.5 text-[11px] text-[#555854]">
                  Customize readability, contrast, and motion across your workspace.
                </p>
              </div>
              {(
                [
                  {
                    key: 'highContrast' as const,
                    label: 'High Contrast Borders & Text',
                    desc: 'Sharpens card borders, inputs, and secondary labels for maximum legibility.',
                  },
                  {
                    key: 'largeText' as const,
                    label: 'Larger Reading Text',
                    desc: 'Scales base typography comfortably across cards, logs, and schedules.',
                  },
                  {
                    key: 'reducedMotion' as const,
                    label: 'Reduce Motion',
                    desc: 'Minimizes transitions, animations, and slide effects.',
                  },
                ] as const
              ).map((opt) => {
                const enabled = a11y[opt.key];
                return (
                  <label
                    key={opt.key}
                    className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-black/10 bg-white p-3"
                  >
                    <div>
                      <p className="font-semibold text-[#0c0c0c]">{opt.label}</p>
                      <p className="mt-0.5 text-[11px] text-[#555854]">{opt.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        const next = { ...a11y, [opt.key]: e.target.checked };
                        setA11y(next);
                        applyAccessibilityClasses(next);
                        void saveProfile(undefined, next);
                      }}
                      className="mt-0.5 h-4 w-4 accent-[#08261e]"
                    />
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </SlideOverDrawer>
  );
}
