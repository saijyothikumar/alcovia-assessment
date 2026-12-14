'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { CheckCircle2, KeyRound } from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import { ORG_NAME } from '@/lib/brand';

export default function ResetPasswordTokenPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: params.token, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not reset password');
        return;
      }
      setDone(true);
      setTimeout(() => {
        router.push('/login');
      }, 1600);
    } catch {
      setError('Network error resetting password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7f7f3] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <OrgMark className="h-9 w-9" />
          <div>
            <h1 className="text-lg font-semibold text-[#0c0c0c]">{ORG_NAME} Set New Password</h1>
            <p className="text-xs text-[#555854]">Minimum 8 characters</p>
          </div>
        </div>

        {done ? (
          <div className="mt-6 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4" />
              Password Updated
            </div>
            <p>Redirecting you to Sign In...</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                New Password <span className="text-red-600">*</span>
              </label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Confirm Password <span className="text-red-600">*</span>
              </label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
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
              {busy ? 'Updating...' : 'Save Password'}
            </button>

            <div className="text-center">
              <Link href="/login" className="text-xs text-[#555854] hover:text-[#0c0c0c]">
                Back to Sign In
              </Link>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
