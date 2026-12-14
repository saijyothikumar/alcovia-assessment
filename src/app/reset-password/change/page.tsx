'use client';

import React, { useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import { ORG_NAME } from '@/lib/brand';

export default function ChangeTempPasswordPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not update password');
        return;
      }
      const target =
        data.role === 'STUDENT' ? '/app' : data.role === 'PARENT' ? '/parent' : '/';
      window.location.assign(target);
    } catch {
      setError('Network error saving new password.');
    } finally {
      setBusy(false);
    }
  }

  async function skipForNow() {
    const res = await fetch('/api/auth/session', { cache: 'no-store' });
    const data = await res.json();
    const role = data.user?.role;
    const target = role === 'STUDENT' ? '/app' : role === 'PARENT' ? '/parent' : '/';
    window.location.assign(target);
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7f7f3] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <OrgMark className="h-9 w-9" />
          <div>
            <h1 className="text-lg font-semibold text-[#0c0c0c]">
              Update Temporary Password
            </h1>
            <p className="text-xs text-[#555854]">
              Replace the emailed temporary password with your own
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            You signed in with an emailed temporary password for {ORG_NAME}. Setting a personal
            password keeps your portal secure.
          </span>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Current Temporary Password <span className="text-red-600">*</span>
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              New Password <span className="text-red-600">*</span>
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Confirm New Password <span className="text-red-600">*</span>
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            />
          </div>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#eabf36] px-4 py-2.5 text-sm font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" />
            {busy ? 'Saving...' : 'Update Password & Continue'}
          </button>

          <button
            type="button"
            onClick={() => void skipForNow()}
            className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-black/10 py-2 text-xs font-medium text-[#555854] hover:bg-[#f7f7f3]"
          >
            <span>Remind me later</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </main>
  );
}
